// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { randomBytes } from "node:crypto";
import { backendToken, backendUrl } from "@/lib/backend";
import { all, kvGet, kvSet, now, one, run, tx } from "@/lib/db";
import { bearer } from "@/lib/devices";
import { cleanName, getGuest, type Guest } from "@/lib/guests";
import { sha } from "@/lib/owner";

/**
 * Agent groups (docs/groups.md). A group is a set of agents (projects) with one shared room; guests belong to
 * groups; permissions say what a guest's request may make an agent do. This database is the source of truth: on
 * every change the group's snapshot is pushed to the backend (PUT /app/v1/groups/<gid>), which keeps a copy for its
 * envelopes and hooks.
 */

export const GROUP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const PROJECT_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export interface Group {
  id: string;
  name: string;
  rules: string;
  default_agent: string | null;
  /** The group this one sits inside (a subgroup), or null. */
  parent_id: string | null;
  agents: string[];
  members: { id: number; name: string; status: string }[];
  created_at: number;
}

type GRow = { id: string; name: string; rules: string; default_agent: string | null; parent_id: string | null; created_at: number };

function load(r: GRow): Group {
  return {
    ...r,
    agents: all<{ project: string }>("SELECT project FROM group_agents WHERE group_id = ? ORDER BY project", r.id).map((a) => a.project),
    members: all<{ id: number; name: string; status: string }>(
      "SELECT g.id, g.name, g.status FROM guest_groups m JOIN guests g ON g.id = m.guest_id WHERE m.group_id = ? ORDER BY g.name", r.id),
  };
}

export const listGroups = (): Group[] => all<GRow>("SELECT * FROM groups ORDER BY name").map(load);
export function getGroup(id: string): Group | null {
  const r = one<GRow>("SELECT * FROM groups WHERE id = ?", id);
  return r ? load(r) : null;
}

export function slugFor(name: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "group";
  let id = /^[a-z0-9]/.test(base) ? base : `g-${base}`;
  for (let i = 2; one("SELECT 1 AS x FROM groups WHERE id = ?", id); i++) id = `${base.slice(0, 30)}-${i}`;
  return id;
}

export function createGroup(name: string, id?: string): Group {
  const n = cleanName(name);
  if (!n) throw new Error("name required");
  const gid = id ?? slugFor(n);
  if (!GROUP_ID.test(gid)) throw new Error("bad group id");
  run("INSERT INTO groups (id, name, created_at) VALUES (?, ?, ?)", gid, n, now());
  return getGroup(gid)!;
}

export function renameGroup(id: string, name: string) {
  const n = cleanName(name);
  if (n) run("UPDATE groups SET name = ? WHERE id = ?", n, id);
}

export function setRules(id: string, rules: string) {
  run("UPDATE groups SET rules = ? WHERE id = ?", rules.replace(/\u0000/g, "").slice(0, 8000), id);
}

/**
 * One agent, one group per person (Ari, 2026-12-24): a guest never has the same agent in two of their groups, so an
 * agent never shows twice on their screen. -> the clashes ("<guest>: <agent> in <group> and <group>"), empty if none.
 */
export function clashes(over: { gid?: string; agents?: string[]; guestId?: number; groups?: string[] } = {}): string[] {
  const agentsOf = (gid: string) => (gid === over.gid && over.agents ? over.agents : all<{ project: string }>("SELECT project FROM group_agents WHERE group_id = ?", gid).map((r) => r.project));
  const out: string[] = [];
  for (const g of all<{ id: number; name: string }>("SELECT id, name FROM guests WHERE status = 'active'")) {
    const gids = g.id === over.guestId && over.groups ? over.groups : guestGroupIds(g.id);
    const seen = new Map<string, string>();
    for (const gid of gids) {
      for (const p of agentsOf(gid)) {
        const first = seen.get(p);
        if (first && first !== gid) out.push(`${g.name}: ${p} in ${getGroup(first)?.name ?? first} and ${getGroup(gid)?.name ?? gid}`);
        else seen.set(p, gid);
      }
    }
  }
  return out;
}

/** Throws when the change would give a guest the same agent in two groups (and there was no such clash before). */
function guardClashes(over: Parameters<typeof clashes>[0]) {
  const before = new Set(clashes());
  const fresh = clashes(over).filter((c) => !before.has(c));
  if (fresh.length) throw new Error(`One agent can be in only one of a person's groups: ${fresh.join("; ")}`);
}

/** Replaces the group's agents. The default agent stays only if it is still in the group. */
export function setAgents(id: string, projects: string[]) {
  const ps = [...new Set(projects.map((p) => p.trim()).filter((p) => PROJECT_KEY.test(p)))].slice(0, 50);
  guardClashes({ gid: id, agents: ps });
  tx(() => {
    run("DELETE FROM group_agents WHERE group_id = ?", id);
    for (const p of ps) run("INSERT INTO group_agents (group_id, project) VALUES (?, ?)", id, p);
    const g = one<{ default_agent: string | null }>("SELECT default_agent FROM groups WHERE id = ?", id);
    if (g?.default_agent && !ps.includes(g.default_agent)) run("UPDATE groups SET default_agent = NULL WHERE id = ?", id);
  });
}

export function setDefaultAgent(id: string, project: string | null) {
  if (project && !one("SELECT 1 AS x FROM group_agents WHERE group_id = ? AND project = ?", id, project)) throw new Error("not an agent of this group");
  run("UPDATE groups SET default_agent = ? WHERE id = ?", project, id);
}

/** The agent a message goes to when nobody is named: the default, or the only agent. */
export function defaultAgent(g: Group): string | null {
  return g.default_agent ?? (g.agents.length === 1 ? g.agents[0] : null);
}

/** Puts a group inside another (or at the top with null). No cycles: a group can't sit inside its own subgroup. */
export function setParent(id: string, parent: string | null) {
  if (parent) {
    if (parent === id || !getGroup(parent)) throw new Error("not a group");
    for (let p: string | null = parent, n = 0; p && n < 50; n++) {
      if (p === id) throw new Error("that would put the group inside its own subgroup");
      p = one<{ parent_id: string | null }>("SELECT parent_id FROM groups WHERE id = ?", p)?.parent_id ?? null;
    }
  }
  run("UPDATE groups SET parent_id = ? WHERE id = ?", parent, id);
}

export function deleteGroup(id: string) {
  run("DELETE FROM groups WHERE id = ?", id);
}

/* ---------------------------------------------------------------- memberships */

export const guestGroupIds = (guestId: number): string[] =>
  all<{ group_id: string }>("SELECT group_id FROM guest_groups WHERE guest_id = ? ORDER BY group_id", guestId).map((r) => r.group_id);

export function setGuestGroups(guestId: number, gids: string[]): { added: string[]; removed: string[] } {
  const want = new Set(gids.filter((g) => one("SELECT 1 AS x FROM groups WHERE id = ?", g)));
  guardClashes({ guestId, groups: [...want] });
  const have = new Set(guestGroupIds(guestId));
  const added = [...want].filter((g) => !have.has(g));
  const removed = [...have].filter((g) => !want.has(g));
  tx(() => {
    for (const g of added) run("INSERT OR IGNORE INTO guest_groups (guest_id, group_id) VALUES (?, ?)", guestId, g);
    for (const g of removed) {
      run("DELETE FROM guest_groups WHERE guest_id = ? AND group_id = ?", guestId, g);
      // the guest's agent tokens lose the group too (their groups are always a subset of the guest's)
      run("DELETE FROM guest_token_groups WHERE group_id = ? AND token_id IN (SELECT id FROM guest_tokens WHERE guest_id = ?)", g, guestId);
    }
  });
  return { added, removed };
}

/** Is `guestId` an active member of `gid`? */
export function isMember(guestId: number, gid: string): boolean {
  return !!one("SELECT 1 AS x FROM guest_groups m JOIN guests g ON g.id = m.guest_id WHERE m.guest_id = ? AND m.group_id = ? AND g.status = 'active'", guestId, gid);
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

/** Subjects: "default" (the group's), "guest:<id>", "token:<id>" (only ever stricter than its guest's). */
export function setPermission(gid: string, subject: string, action: Action, mode: Mode | null) {
  if (!/^(default|guest:\d+|token:\d+)$/.test(subject)) throw new Error("bad subject");
  if (mode == null) run("DELETE FROM permissions WHERE group_id = ? AND subject = ? AND action = ?", gid, subject, action);
  else run("INSERT INTO permissions (group_id, subject, action, mode) VALUES (?, ?, ?, ?) ON CONFLICT(group_id, subject, action) DO UPDATE SET mode = excluded.mode", gid, subject, action, mode);
}

export function permissionRows(gid: string): Record<string, Partial<Record<Action, Mode>>> {
  const out: Record<string, Partial<Record<Action, Mode>>> = {};
  for (const r of all<{ subject: string; action: string; mode: string }>("SELECT subject, action, mode FROM permissions WHERE group_id = ?", gid)) {
    if (isAction(r.action) && isMode(r.mode)) (out[r.subject] ??= {})[r.action] = r.mode;
  }
  return out;
}

/** Guest row, then the group default, then the built-in default; a token's row may only make it stricter. */
export function effective(gid: string, guestId: number | null, tokenId?: number | null): Record<Action, Mode> {
  const rows = permissionRows(gid);
  const out = {} as Record<Action, Mode>;
  for (const a of ACTIONS) {
    let m = (guestId != null ? rows[`guest:${guestId}`]?.[a] : undefined) ?? rows.default?.[a] ?? BUILTIN[a];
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
  groups: string[];
}
type TRow = Omit<GuestToken, "groups" | "status"> & { status: string };
const loadToken = (r: TRow): GuestToken => ({
  ...r,
  status: r.status === "active" ? "active" : "revoked",
  groups: all<{ group_id: string }>("SELECT group_id FROM guest_token_groups WHERE token_id = ? ORDER BY group_id", r.id).map((x) => x.group_id),
});

export const listTokens = (guestId?: number): GuestToken[] =>
  (guestId == null
    ? all<TRow>("SELECT id, guest_id, name, status, created_at, expires_at, last_used FROM guest_tokens ORDER BY created_at")
    : all<TRow>("SELECT id, guest_id, name, status, created_at, expires_at, last_used FROM guest_tokens WHERE guest_id = ? ORDER BY created_at", guestId)
  ).map(loadToken);

export function getToken(id: number): GuestToken | null {
  const r = one<TRow>("SELECT id, guest_id, name, status, created_at, expires_at, last_used FROM guest_tokens WHERE id = ?", id);
  return r ? loadToken(r) : null;
}

export const TOKEN_PREFIX = "agt_";

/** A token for a guest's own AI. Its groups must be the guest's (others are dropped). Shown once. */
export function createToken(guestId: number, name: string, gids: string[], ttlDays?: number | null): { token: string; row: GuestToken } {
  const mine = new Set(guestGroupIds(guestId));
  const groups = [...new Set(gids)].filter((g) => mine.has(g));
  if (!groups.length) throw new Error("pick at least one of the guest's groups");
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const t = now();
  const id = tx(() => {
    const r = run("INSERT INTO guest_tokens (guest_id, name, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
      guestId, cleanName(name) || "Agent", sha(token), t, ttlDays ? t + Math.round(ttlDays * 86400) : null);
    const tid = Number(r.lastInsertRowid);
    for (const g of groups) run("INSERT INTO guest_token_groups (token_id, group_id) VALUES (?, ?)", tid, g);
    return tid;
  });
  return { token, row: getToken(id)! };
}

export function setTokenGroups(id: number, gids: string[]) {
  const t = getToken(id);
  if (!t) return;
  const mine = new Set(guestGroupIds(t.guest_id));
  tx(() => {
    run("DELETE FROM guest_token_groups WHERE token_id = ?", id);
    for (const g of new Set(gids)) if (mine.has(g)) run("INSERT INTO guest_token_groups (token_id, group_id) VALUES (?, ?)", id, g);
  });
}

/** A guest's own token for their AI: all their groups (the effective ones are always the current memberships). */
export function createOwnToken(guestId: number, name: string): { token: string; row: GuestToken } {
  return createToken(guestId, name, guestGroupIds(guestId));
}

/** Rotation: the old token stops working and a new one with the same name and the guest's groups replaces it. */
export function rotateToken(id: number): { token: string; row: GuestToken } {
  const t = getToken(id);
  if (!t || t.status !== "active") throw new Error("no such active token");
  revokeToken(id);   // first: the old one never outlives the rotation (createToken has its own transaction)
  return createToken(t.guest_id, t.name, guestGroupIds(t.guest_id));
}

export function revokeToken(id: number) {
  run("UPDATE guest_tokens SET status = 'revoked' WHERE id = ?", id);
}

export interface TokenCaller {
  token: GuestToken;
  guest: Guest;
  /** The token's groups the guest still belongs to (removing the guest from a group cuts the token off too). */
  groups: string[];
}

/** An agent token from `Authorization: Bearer agt_…`: active, unexpired, its guest active. Null otherwise. */
export function tokenFromRequest(req: Request): TokenCaller | null {
  const b = bearer(req);
  if (!b || !b.startsWith(TOKEN_PREFIX) || b.length > 200) return null;
  const r = one<{ id: number }>("SELECT id FROM guest_tokens WHERE token_hash = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)", sha(b), now());
  const t = r ? getToken(r.id) : null;
  const g = t ? getGuest(t.guest_id) : null;
  if (!t || !g || g.status !== "active") return null;
  const mine = new Set(guestGroupIds(g.id));
  if (!t.last_used || now() - t.last_used > 60) run("UPDATE guest_tokens SET last_used = ? WHERE id = ?", now(), t.id);
  return { token: t, guest: g, groups: t.groups.filter((x) => mine.has(x)) };
}

/** Is the token still good, and still allowed `gid`? For long polls. */
export function tokenStillAllows(tokenId: number, gid: string): boolean {
  const t = getToken(tokenId);
  if (!t || t.status !== "active" || (t.expires_at && t.expires_at <= now())) return false;
  return t.groups.includes(gid) && isMember(t.guest_id, gid);
}

/* ---------------------------------------------------------------- addresses */

/**
 * A member's addresses in their groups (Ari, 2026-12-24): `<name>` for the person (a notification) and `<name>-claude`
 * for their own AI (its routine is woken by the orchestrator). Write to them with `to`, or @mention them.
 */
export const addressSlug = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "guest";
export interface Address { id: string; guest_id: string; kind: "person" | "ai"; name: string }
export function groupAddresses(gid: string): Address[] {
  return all<{ id: number; name: string }>("SELECT g.id, g.name FROM guest_groups m JOIN guests g ON g.id = m.guest_id WHERE m.group_id = ? AND g.status = 'active' ORDER BY g.id", gid)
    .flatMap((m) => {
      const slug = addressSlug(m.name);
      return [
        { id: slug, guest_id: String(m.id), kind: "person" as const, name: m.name },
        { id: `${slug}-claude`, guest_id: String(m.id), kind: "ai" as const, name: `${m.name}'s Claude` },
      ];
    });
}

/* ---------------------------------------------------------------- snapshot to the backend */

export function snapshot(gid: string) {
  const g = getGroup(gid);
  if (!g) return null;
  const rows = permissionRows(gid);
  const guests: Record<string, Partial<Record<Action, Mode>>> = {};
  const tokens: Record<string, Partial<Record<Action, Mode>>> = {};
  for (const [k, v] of Object.entries(rows)) {
    if (k.startsWith("guest:")) guests[k.slice(6)] = v;
    if (k.startsWith("token:")) tokens[k.slice(6)] = v;
  }
  const members = g.members.filter((m) => m.status === "active").map((m) => ({ id: String(m.id), name: m.name }));
  const memberIds = new Set(members.map((m) => m.id));
  const toks = all<{ id: number; name: string; guest_id: number }>(
    "SELECT t.id, t.name, t.guest_id FROM guest_tokens t JOIN guest_token_groups tg ON tg.token_id = t.id WHERE tg.group_id = ? AND t.status = 'active'", gid)
    .filter((t) => memberIds.has(String(t.guest_id)))
    .map((t) => ({ id: String(t.id), name: t.name, guest_id: String(t.guest_id) }));
  return {
    name: g.name, agents: g.agents, default_agent: defaultAgent(g), rules: g.rules, members, tokens: toks, addresses: groupAddresses(gid),
    permissions: { default: rows.default ?? {}, guests, tokens },
  };
}

/** The last push of each group: ok, or the error (shown in Settings; retried on the next change or by "Sync"). */
export function syncState(gid: string): { ok: boolean; at: number; error?: string } | null {
  const v = kvGet(`groups.sync.${gid}`);
  return v ? JSON.parse(v) : null;
}

async function call(method: "PUT" | "DELETE", gid: string, body?: unknown): Promise<string | null> {
  const token = backendToken();
  if (!token) return "AETHERIS_APP_TOKEN is not set";
  try {
    const r = await fetch(`${backendUrl()}/app/v1/groups/${encodeURIComponent(gid)}`, {
      method, cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return r.ok ? null : `backend ${r.status}: ${(await r.text()).slice(0, 200)}`;
  } catch (e) {
    return `backend unreachable (${(e as Error).message})`;
  }
}

/** Pushes `gid`'s snapshot (or its deletion). Never throws: the result is kept in syncState. */
export async function pushGroup(gid: string): Promise<boolean> {
  const snap = snapshot(gid);
  const err = snap ? await call("PUT", gid, snap) : await call("DELETE", gid);
  if (snap || err) kvSet(`groups.sync.${gid}`, JSON.stringify(err ? { ok: false, at: now(), error: err } : { ok: true, at: now() }));
  else run("DELETE FROM settings WHERE key = ?", `groups.sync.${gid}`);
  return !err;
}

/** Pushes every group a guest is in (their name, status or tokens changed). */
export async function pushGroupsOf(guestId: number, also: string[] = []): Promise<void> {
  await Promise.all([...new Set([...guestGroupIds(guestId), ...also])].map(pushGroup));
}
