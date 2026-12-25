// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { randomBytes } from "node:crypto";
import { backendToken, backendUrl } from "@/lib/backend";
import { all, kvGet, kvSet, now, one, run, tx } from "@/lib/db";
import { bearer } from "@/lib/devices";
import { cleanName, getGuest, listGuests, type Guest } from "@/lib/guests";
import { getOwner, sha } from "@/lib/owner";
import { instanceName } from "@/lib/public-url";

/**
 * What each guest may use (docs/guests.md; no groups or rooms since 2026-12-24): the agents (projects) granted to
 * them, whose threads they talk in, with rules, permissions, history and their AI's tokens. This database is the
 * source of truth: on every change the guest's snapshot is pushed to the orchestrator (PUT /app/v1/guests/<id>, the
 * shape of its groups.validate), which keeps a copy for its envelopes, views, pings and the guest-policy hook.
 */

export const PROJECT_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

/* ---------------------------------------------------------------- grants */

export interface Grant { project: string; rules: string; full_history: boolean }

export const grantRows = (guestId: number): Grant[] =>
  all<{ project: string; rules: string; full_history: number }>("SELECT project, rules, full_history FROM guest_agents WHERE guest_id = ? ORDER BY project", guestId)
    .map((r) => ({ project: r.project, rules: r.rules, full_history: !!r.full_history }));

/** The agents granted to a guest (whatever their status; callers check it). */
export const guestAgents = (guestId: number): string[] => grantRows(guestId).map((g) => g.project);

export const isGranted = (guestId: number, project: string) => !!one("SELECT 1 AS x FROM guest_agents WHERE guest_id = ? AND project = ?", guestId, project);

/**
 * Replaces a guest's agents. New ones start without full history (the guest sees their own exchanges); a removed
 * agent's rules and permission rows go with it, and their tokens lose it.
 */
export function setGuestAgents(guestId: number, projects: string[]): { added: string[]; removed: string[] } {
  const want = [...new Set(projects.map((p) => p.trim()).filter((p) => PROJECT_KEY.test(p)))].slice(0, 100);
  const have = guestAgents(guestId);
  const added = want.filter((p) => !have.includes(p));
  const removed = have.filter((p) => !want.includes(p));
  tx(() => {
    for (const p of added) run("INSERT INTO guest_agents (guest_id, project, created_at) VALUES (?, ?, ?)", guestId, p, now());
    for (const p of removed) {
      run("DELETE FROM guest_agents WHERE guest_id = ? AND project = ?", guestId, p);
      run("DELETE FROM guest_permissions WHERE guest_id = ? AND subject = ?", guestId, `agent:${p}`);
    }
    if (removed.length) {
      for (const t of all<{ id: number; agents: string | null }>("SELECT id, agents FROM guest_tokens WHERE guest_id = ? AND agents IS NOT NULL", guestId)) {
        run("UPDATE guest_tokens SET agents = ? WHERE id = ?", JSON.stringify(parseAgents(t.agents)!.filter((p) => !removed.includes(p))), t.id);
      }
    }
  });
  return { added, removed };
}

export function setAgentRules(guestId: number, project: string, rules: string) {
  run("UPDATE guest_agents SET rules = ? WHERE guest_id = ? AND project = ?", rules.replace(/\u0000/g, "").slice(0, 8000), guestId, project);
}

export function setFullHistory(guestId: number, project: string, on: boolean) {
  run("UPDATE guest_agents SET full_history = ? WHERE guest_id = ? AND project = ?", on ? 1 : 0, guestId, project);
}

export function setGuestRules(guestId: number, rules: string) {
  run("UPDATE guests SET rules = ? WHERE id = ?", rules.replace(/\u0000/g, "").slice(0, 8000), guestId);
}

export const guestRules = (guestId: number) => one<{ rules: string }>("SELECT rules FROM guests WHERE id = ?", guestId)?.rules ?? "";

/** For the owner's sidebar ("shared with Sam"): each agent → the active guests granted it, by name. */
export function sharedWith(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of all<{ project: string; name: string }>("SELECT a.project, g.name FROM guest_agents a JOIN guests g ON g.id = a.guest_id WHERE g.status = 'active' ORDER BY g.name")) {
    out.set(r.project, [...(out.get(r.project) ?? []), r.name]);
  }
  return out;
}

/* ---------------------------------------------------------------- permissions */

export const ACTIONS = ["answer", "edit", "push", "deploy", "outward", "spend", "new_work"] as const;
export type Action = (typeof ACTIONS)[number];
export const MODES = ["allow", "ask", "deny"] as const;
export type Mode = (typeof MODES)[number];
export const BUILTIN: Record<Action, Mode> = { answer: "allow", edit: "ask", push: "ask", deploy: "ask", outward: "deny", spend: "deny", new_work: "ask" };
const RANK: Record<Mode, number> = { allow: 0, ask: 1, deny: 2 };
export const isAction = (a: unknown): a is Action => typeof a === "string" && (ACTIONS as readonly string[]).includes(a);
export const isMode = (m: unknown): m is Mode => typeof m === "string" && (MODES as readonly string[]).includes(m);

/** Subjects: "default" (the guest's), "agent:<project>" (one granted agent), "token:<id>" (only ever stricter). */
export const SUBJECT = /^(default|agent:[A-Za-z0-9][A-Za-z0-9._-]{0,79}|token:\d+)$/;

export function setPermission(guestId: number, subject: string, action: Action, mode: Mode | null) {
  if (!SUBJECT.test(subject)) throw new Error("bad subject");
  if (mode == null) run("DELETE FROM guest_permissions WHERE guest_id = ? AND subject = ? AND action = ?", guestId, subject, action);
  else run("INSERT INTO guest_permissions (guest_id, subject, action, mode) VALUES (?, ?, ?, ?) ON CONFLICT(guest_id, subject, action) DO UPDATE SET mode = excluded.mode", guestId, subject, action, mode);
}

export function permissionRows(guestId: number): Record<string, Partial<Record<Action, Mode>>> {
  const out: Record<string, Partial<Record<Action, Mode>>> = {};
  for (const r of all<{ subject: string; action: string; mode: string }>("SELECT subject, action, mode FROM guest_permissions WHERE guest_id = ?", guestId)) {
    if (isAction(r.action) && isMode(r.mode)) (out[r.subject] ??= {})[r.action] = r.mode;
  }
  return out;
}

/** The orchestrator's resolution: built-in → the guest's default → the agent's row → the token's row (only stricter). */
export function effective(guestId: number, project?: string | null, tokenId?: number | null): Record<Action, Mode> {
  const rows = permissionRows(guestId);
  const out = {} as Record<Action, Mode>;
  for (const a of ACTIONS) {
    let m = (project ? rows[`agent:${project}`]?.[a] : undefined) ?? rows.default?.[a] ?? BUILTIN[a];
    const t = tokenId != null ? rows[`token:${tokenId}`]?.[a] : undefined;
    if (t && RANK[t] > RANK[m]) m = t;
    out[a] = m;
  }
  return out;
}

/* ---------------------------------------------------------------- guest agent tokens */

export interface GuestToken {
  id: number;
  guest_id: number;
  name: string;
  status: "active" | "revoked";
  created_at: number;
  expires_at: number | null;
  last_used: number | null;
  /** The agents it may use (always within its guest's), or null: all of the guest's, as they change. */
  agents: string[] | null;
}
type TRow = Omit<GuestToken, "agents" | "status"> & { status: string; agents: string | null };

function parseAgents(v: string | null): string[] | null {
  if (v == null) return null;
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
const loadToken = (r: TRow): GuestToken => ({ ...r, status: r.status === "active" ? "active" : "revoked", agents: parseAgents(r.agents) });
const COLS = "id, guest_id, name, status, created_at, expires_at, last_used, agents";

export const listTokens = (guestId?: number): GuestToken[] =>
  (guestId == null
    ? all<TRow>(`SELECT ${COLS} FROM guest_tokens ORDER BY created_at`)
    : all<TRow>(`SELECT ${COLS} FROM guest_tokens WHERE guest_id = ? ORDER BY created_at`, guestId)
  ).map(loadToken);

export function getToken(id: number): GuestToken | null {
  const r = one<TRow>(`SELECT ${COLS} FROM guest_tokens WHERE id = ?`, id);
  return r ? loadToken(r) : null;
}

const live = (t: GuestToken) => t.status === "active" && (!t.expires_at || t.expires_at > now());

/** The agents a token may use right now: its own list (or all) within its guest's grants. */
export function tokenAgents(t: GuestToken): string[] {
  const mine = guestAgents(t.guest_id);
  return t.agents == null ? mine : mine.filter((p) => t.agents!.includes(p));
}

export const TOKEN_PREFIX = "agt_";

/** A token for a guest's own AI. `agents`: null for all the guest's agents, else a subset (others are dropped). Shown once. */
export function createToken(guestId: number, name: string, agents: string[] | null, ttlDays?: number | null): { token: string; row: GuestToken } {
  const mine = guestAgents(guestId);
  const list = agents == null ? null : [...new Set(agents)].filter((p) => mine.includes(p));
  if (list && !list.length) throw new Error("pick at least one of the guest's agents");
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const t = now();
  const r = run("INSERT INTO guest_tokens (guest_id, name, token_hash, created_at, expires_at, agents) VALUES (?, ?, ?, ?, ?, ?)",
    guestId, cleanName(name) || "Agent", sha(token), t, ttlDays ? t + Math.round(ttlDays * 86400) : null, list ? JSON.stringify(list) : null);
  return { token, row: getToken(Number(r.lastInsertRowid))! };
}

export function setTokenAgents(id: number, agents: string[] | null) {
  const t = getToken(id);
  if (!t) return;
  const mine = guestAgents(t.guest_id);
  run("UPDATE guest_tokens SET agents = ? WHERE id = ?", agents == null ? null : JSON.stringify([...new Set(agents)].filter((p) => mine.includes(p))), id);
}

/** A guest's own token for their AI: all their agents. */
export const createOwnToken = (guestId: number, name: string) => createToken(guestId, name, null);

/** Rotation: the old token stops working and a new one with the same name and agents replaces it. */
export function rotateToken(id: number): { token: string; row: GuestToken } {
  const t = getToken(id);
  if (!t || t.status !== "active") throw new Error("no such active token");
  revokeToken(id);   // first: the old one never outlives the rotation
  return createToken(t.guest_id, t.name, t.agents);
}

export function revokeToken(id: number) {
  run("UPDATE guest_tokens SET status = 'revoked' WHERE id = ?", id);
}

/* ---------------------------------------------------------------- token names */

/*
 * A token's name is what the orchestrator shows as the sender of its posts when no `sign` is given, so it gets the
 * rules of the orchestrator's groups.check_sign (port of it): plain letters, digits, spaces and . ' _ - (no "(agent)"
 * or "· AI" look-alikes, no homoglyphs); it may not contain the owner's name, the instance's name or a role word, nor
 * name an agent (key or title), nor be exactly another person's, guest's, address's or token's name.
 */
export const TOKEN_NAME_MAX = 60;
const TOKEN_NAME_RX = /^[A-Za-z0-9][A-Za-z0-9 .'_-]*$/;
const ROLE_WORDS = ["owner", "admin", "administrator", "system", "notice", "moderator", "staff", "official"];
const words = (s: string | null | undefined) => (s ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
const hasRun = (hay: string[], needle: string[]) =>
  needle.length > 0 && hay.some((_, i) => i + needle.length <= hay.length && needle.every((w, j) => hay[i + j] === w));

export interface TokenNameContext {
  /** Names it may not contain: the owner's, the instance's ("Aetheris"). */
  reserved: string[];
  /** Agents (project keys and titles) it may not name. */
  agents: string[];
  /** People, guests, addresses and other tokens it may not be. */
  others: string[];
}

/** Why `name` can't be a token's name, or null (pure: see tokenNameContext). Spaces are collapsed first. */
export function tokenNameProblem(raw: string, ctx: TokenNameContext): string | null {
  const s = raw.split(/\s+/).filter(Boolean).join(" ");
  if (!s) return "The token needs a name.";
  if (s.length > TOKEN_NAME_MAX || !TOKEN_NAME_RX.test(s) || !/[A-Za-z]/.test(s))
    return `Token name: up to ${TOKEN_NAME_MAX} plain letters, digits, spaces and . ' _ - (your AI's own name).`;
  const w = words(s);
  for (const n of [...ctx.reserved, ...ROLE_WORDS]) if (hasRun(w, words(n))) return `A token's name may not contain "${n}".`;
  for (const n of ctx.agents) if (hasRun(w, words(n))) return `A token's name may not name ${n}, one of the owner's agents.`;
  for (const n of ctx.others) {
    const nw = words(n);
    if (nw.length && nw.length === w.length && nw.every((x, i) => x === w[i])) return `A token's name may not be "${n}": that is someone else.`;
  }
  return null;
}

/**
 * What a guest's token name is checked against: the owner's and instance's names, the guest's agents plus `known`
 * (every project key and title the orchestrator lists), every other guest's name, addresses and active token names,
 * and the guest's own name and person address (their own AI address name, "<name>'s Claude", is fine for their token).
 */
export function tokenNameContext(guestId: number, known: { project: string; title: string }[] = [], exceptTokenId?: number): TokenNameContext {
  const owner = getOwner()?.name?.trim();
  const reserved = [owner || "Owner", instanceName(), "Aetheris"];
  const agents = [...new Set([...guestAgents(guestId), ...known.flatMap((k) => [k.project, k.title])].filter(Boolean))];
  const slugs = addressSlugs();
  const others: string[] = [];
  for (const g of listGuests().filter((x) => x.status !== "revoked")) {
    const addr = guestAddresses(g, slugs);
    if (g.id === guestId) {
      others.push(g.name, ...addr.filter((a) => a.kind === "person").map((a) => a.id));
      continue;
    }
    others.push(g.name, ...addr.flatMap((a) => [a.id, a.name]));
    others.push(...listTokens(g.id).filter((t) => t.status === "active" && t.id !== exceptTokenId).map((t) => t.name));
  }
  return { reserved, agents, others };
}

/** A token name with its spaces collapsed (what is checked and stored). */
export const tidyTokenName = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");

export const tokenNameError = (guestId: number, name: string, known?: { project: string; title: string }[], exceptTokenId?: number) =>
  tokenNameProblem(name, tokenNameContext(guestId, known, exceptTokenId));

export interface TokenCaller {
  token: GuestToken;
  guest: Guest;
  /** The agents it may use now (removing a grant from the guest cuts the token off too). */
  agents: string[];
}

/** An agent token from `Authorization: Bearer agt_…`: active, unexpired, its guest active. Null otherwise. */
export function tokenFromRequest(req: Request): TokenCaller | null {
  const b = bearer(req);
  if (!b || !b.startsWith(TOKEN_PREFIX) || b.length > 200) return null;
  const r = one<{ id: number }>("SELECT id FROM guest_tokens WHERE token_hash = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)", sha(b), now());
  const t = r ? getToken(r.id) : null;
  const g = t ? getGuest(t.guest_id) : null;
  if (!t || !g || g.status !== "active") return null;
  if (!t.last_used || now() - t.last_used > 60) run("UPDATE guest_tokens SET last_used = ? WHERE id = ?", now(), t.id);
  return { token: t, guest: g, agents: tokenAgents(t) };
}

/** The token's agents right now, or null when it (or its guest) no longer works. For long polls and streams. */
export function tokenAgentsNow(tokenId: number): string[] | null {
  const t = getToken(tokenId);
  if (!t || !live(t) || getGuest(t.guest_id)?.status !== "active") return null;
  return tokenAgents(t);
}

/* ---------------------------------------------------------------- addresses */

/**
 * A guest's addresses (Ari, 2026-12-24): `<name>` for the person (a notification) and `<name>-claude` for their own
 * AI (the orchestrator wakes its routine). An agent pings them in its own thread ("To: sam, sam-claude" as the
 * first line, @sam, or its ping_guest tool). Unique across guests (the orchestrator refuses a clash with a 422): the
 * earlier guest keeps the plain slug, later ones get -2, -3…; a name without Latin letters is "guest-<id>".
 */
export const addressSlug = (name: string, id?: number) => {
  const s = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return /[a-z]/.test(s) ? s : id != null ? `guest-${id}` : "guest";
};
export interface Address { id: string; kind: "person" | "ai"; name: string }

/** Each guest's address slug (revoked guests have none: they're gone from the orchestrator), unique across guests. */
export function addressSlugs(guests: Pick<Guest, "id" | "name" | "status">[] = listGuests()): Map<number, string> {
  const taken = new Set<string>();
  const out = new Map<number, string>();
  for (const g of guests.filter((x) => x.status !== "revoked").sort((a, b) => a.id - b.id)) {
    const base = addressSlug(g.name, g.id);
    let slug = base;
    for (let n = 2; taken.has(slug) || taken.has(`${slug}-claude`); n++) slug = `${base}-${n}`;
    taken.add(slug).add(`${slug}-claude`);
    out.set(g.id, slug);
  }
  return out;
}

export function guestAddresses(g: Pick<Guest, "id" | "name">, slugs: Map<number, string> = addressSlugs()): Address[] {
  const slug = slugs.get(g.id) ?? addressSlug(g.name, g.id);
  return [
    { id: slug, kind: "person", name: g.name },
    { id: `${slug}-claude`, kind: "ai", name: `${g.name}'s Claude` },
  ];
}

/** The addresses that can be named in an agent's thread: every active guest granted that agent (as the orchestrator's). */
export function agentAddresses(project: string): string[] {
  const slugs = addressSlugs();
  return listGuests().filter((g) => g.status === "active" && isGranted(g.id, project)).flatMap((g) => guestAddresses(g, slugs).map((a) => a.id));
}

/* ---------------------------------------------------------------- snapshot to the orchestrator */

/**
 * The orchestrator's guest snapshot (groups.validate), or null when the guest is revoked (then it is deleted there).
 * A suspended guest keeps their addresses there (so nobody else takes them) with no agents and no tokens.
 */
export function snapshot(guestId: number) {
  const g = getGuest(guestId);
  if (!g || g.status === "revoked") return null;
  if (g.status !== "active") return { name: g.name, agents: [] as string[], tokens: [] as { id: string; name: string }[], addresses: guestAddresses(g) };
  const grants = grantRows(guestId);
  const rows = permissionRows(guestId);
  const agents: Record<string, Partial<Record<Action, Mode>>> = {};
  const tokens: Record<string, Partial<Record<Action, Mode>>> = {};
  for (const [k, v] of Object.entries(rows)) {
    if (k.startsWith("agent:") && grants.some((x) => x.project === k.slice(6))) agents[k.slice(6)] = v;
    if (k.startsWith("token:")) tokens[k.slice(6)] = v;
  }
  const toks = listTokens(guestId).filter(live);
  for (const id of Object.keys(tokens)) if (!toks.some((t) => String(t.id) === id)) delete tokens[id];
  return {
    name: g.name,
    agents: grants.map((x) => x.project),
    full_history: grants.filter((x) => x.full_history).map((x) => x.project),
    addresses: guestAddresses(g),
    tokens: toks.map((t) => ({ id: String(t.id), name: t.name, ...(t.agents == null ? {} : { agents: tokenAgents(t) }) })),
    rules: guestRules(guestId),
    agent_rules: Object.fromEntries(grants.filter((x) => x.rules.trim()).map((x) => [x.project, x.rules])),
    permissions: { default: rows.default ?? {}, agents, tokens },
  };
}

export type SyncState = { ok: boolean; at: number; error?: string; pending?: boolean; clash?: boolean };

/** The last push of each guest: ok, or the error (shown in Settings; retried on the next change or by "Sync"). */
export function syncState(guestId: number): SyncState | null {
  const v = kvGet(`guests.sync.${guestId}`);
  return v ? JSON.parse(v) : null;
}

/** An orchestrator without /app/v1/guests (older than 2026-12-24): its 404 or 405, said plainly. */
export const PENDING = "backend update pending: the orchestrator doesn't have the guests API (/app/v1/guests) yet";

async function call(method: "PUT" | "DELETE", id: number, body?: unknown): Promise<{ error: string | null; pending?: boolean; clash?: boolean }> {
  const token = backendToken();
  if (!token) return { error: "AETHERIS_APP_TOKEN is not set" };
  try {
    const r = await fetch(`${backendUrl()}/app/v1/guests/${id}`, {
      method, cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (r.ok) return { error: null };
    const text = (await r.text()).slice(0, 200);
    if (method === "DELETE" && r.status === 404 && text.includes("unknown guest")) return { error: null };   // not there: fine
    if (r.status === 404 || r.status === 405) return { error: PENDING, pending: true };
    const reason = (() => { try { return String(JSON.parse(text).error ?? text); } catch { return text; } })();
    // the orchestrator's "address sam belongs to Sam": another guest has it there
    if (r.status === 422 && /^address \S+ belongs to /.test(reason)) return { error: `address clash: ${reason}; rename one of the guests (or Sync the other one first)`, clash: true };
    return { error: `backend ${r.status}: ${text}` };
  } catch (e) {
    return { error: `backend unreachable (${(e as Error).message})` };
  }
}

/** Pushes a guest's snapshot (or deletes them there when revoked). Never throws: the result is kept in syncState. */
export async function pushGuest(guestId: number): Promise<boolean> {
  return record(guestId, await sendGuest(guestId));
}

async function sendGuest(guestId: number, noAddresses = false) {
  const snap = snapshot(guestId);
  return snap ? call("PUT", guestId, noAddresses ? { ...snap, addresses: [] } : snap) : call("DELETE", guestId);
}

function record(guestId: number, r: Awaited<ReturnType<typeof call>>): boolean {
  kvSet(`guests.sync.${guestId}`, JSON.stringify(r.error ? { ok: false, at: now(), error: r.error, ...(r.pending ? { pending: true } : {}), ...(r.clash ? { clash: true } : {}) } : { ok: true, at: now() }));
  return !r.error;
}

/** Who holds each address on the orchestrator (address -> guest id), or null when it can't say. */
async function heldAddresses(): Promise<Map<string, string> | null> {
  const token = backendToken();
  if (!token) return null;
  try {
    const r = await fetch(`${backendUrl()}/app/v1/guests`, { cache: "no-store", signal: AbortSignal.timeout(8000), headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    const { guests } = (await r.json()) as { guests?: { id: string | number; addresses?: { id: string }[] }[] };
    return new Map((guests ?? []).flatMap((g) => (g.addresses ?? []).map((a) => [a.id, String(g.id)] as [string, string])));
  } catch {
    return null;
  }
}

/**
 * Pushes these guests one at a time (revoked ones first: their DELETE frees their addresses), then sorts out address
 * clashes among them. Addresses move between guests on a rename ("Sam" renamed "Sam 2": guest 1 now wants sam-2, which
 * guest 2 still holds there, and guest 2 wants sam): each PUT clashes with the other's old address. Retries settle a
 * chain (the holder has moved on since); what still clashes is a cycle (2 guests or more): the guests holding an
 * address another of them wants first give theirs up there (their snapshot with no addresses), then all get their
 * own. A guest is without addresses only between those two PUTs (or until the next sync, if the second fails); one
 * whose address is held by someone not being pushed keeps its old ones. -> the ids that failed.
 */
export async function pushGuests(ids: number[]): Promise<number[]> {
  const order = [...new Set(ids)].sort((a, b) => Number(snapshot(a) != null) - Number(snapshot(b) != null));
  let failed: number[] = [];
  for (const id of order) if (!(await pushGuest(id))) failed.push(id);
  const round = async (clashed: number[]) => {
    const still: number[] = [];
    for (const id of clashed) if (!(await pushGuest(id))) still.push(id);
    failed = failed.filter((id) => !clashed.includes(id)).concat(still);
    return still.length < clashed.length;
  };
  const clashing = () => failed.filter((id) => syncState(id)?.clash);
  const settle = async () => { while (clashing().length && (await round(clashing()))); };
  await settle();   // a chain: each retry frees what the next one needs
  const cycle = clashing();
  if (cycle.length < 2) return failed;   // one guest alone isn't a cycle
  const held = await heldAddresses();
  const wanted = (id: number) => (snapshot(id)?.addresses ?? []).map((a) => a.id);
  const release = held
    ? cycle.filter((g) => cycle.some((h) => h !== g && wanted(h).some((a) => held.get(a) === String(g))))
    : cycle;   // an orchestrator that can't say who holds what: all of them
  for (const id of release) await sendGuest(id, true);   // a failure here: its own push below clashes again
  await round(cycle);
  await settle();
  return failed;
}

/**
 * After a change to one guest (`guestId`; a rename, a new or revoked guest), other guests' addresses may have moved
 * (`before`: addressSlugs() from before it). Pushes that guest and every guest whose address changed (pushGuests).
 */
export async function pushWithAddresses(guestId: number, before: Map<number, string>): Promise<boolean> {
  const after = addressSlugs();
  const ids = [guestId, ...[...after.keys()].filter((id) => id !== guestId && before.get(id) !== after.get(id))];
  return !(await pushGuests(ids)).includes(guestId);
}

/** Pushes every guest (Settings → Sync all; the background sync after the groups were turned into grants). */
export async function pushAllGuests(): Promise<boolean> {
  return !(await pushGuests(listGuests().map((g) => g.id))).length;
}

/**
 * After the groups became grants (lib/db.ts groupsToGrants) the orchestrator needs every guest's snapshot: retried
 * from server start until it took them all (an orchestrator without the guests API yet: every 5 minutes).
 */
export function startGuestSync() {
  if (kvGet("guests.pushAll") !== "1") return;
  void (async () => {
    for (;;) {
      if (backendToken() && (await pushAllGuests())) {
        run("DELETE FROM settings WHERE key = 'guests.pushAll'");
        console.log("aetheris: every guest's snapshot is on the orchestrator");
        return;
      }
      const pending = listGuests().some((g) => syncState(g.id)?.pending);
      await new Promise((ok) => setTimeout(ok, pending ? 300_000 : 60_000));
    }
  })();
}
