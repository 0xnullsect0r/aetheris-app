// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { NextResponse } from "next/server";
import { backendToken, backendUrl } from "@/lib/backend";
import { audit, kvGet } from "@/lib/db";
import { actorHeader, actorOf, type GuestCaller } from "@/lib/guest-auth";
import { allowAttempt } from "@/lib/ratelimit";

/**
 * Guests' traffic to the orchestrator (docs/guests.md): its guest routes (/app/v1/guest/*), on the app token, with the
 * acting guest or guest AI in X-Aetheris-Actor. The path is always built here from an agent the caller may use (the
 * caller checks), never taken from the client. The orchestrator checks the grant again from its snapshot.
 */

/** Rate limits: a person, and separately their AI agent. The owner may change the person's (settings keys). */
export function limits() {
  const n = (k: string, d: number) => Number(kvGet(`guests.${k}`) ?? d) || d;
  return {
    guest: { per10m: n("msgPer10m", 30), perDay: n("msgPerDay", 300), uploadsPerDay: n("uploadsPerDay", 20) },
    token: { perHour: 60, perDay: 500, readsPerHour: 600 },
  };
}

export const actorId = (c: GuestCaller) => (c.kind === "guest" ? `guest:${c.guest.id}` : `token:${c.token.id}`);

/** Counts one post; a 429 response when over. Trips are audited. */
export function postLimit(c: GuestCaller, agent: string, ip: string): NextResponse | null {
  const L = limits();
  const ok = c.kind === "guest"
    ? allowAttempt(`gmsg10:${c.guest.id}`, L.guest.per10m, 10 * 60_000) && allowAttempt(`gmsgday:${c.guest.id}`, L.guest.perDay, 86_400_000)
    // a token's posts count against its guest's own daily limit too (keyed on the guest: rotating or adding tokens
    // doesn't reset it)
    : allowAttempt(`tmsgh:${c.token.id}`, L.token.perHour, 3_600_000) && allowAttempt(`tmsgday:${c.token.id}`, L.token.perDay, 86_400_000)
      && allowAttempt(`gmsgday:${c.guest.id}`, L.guest.perDay, 86_400_000);
  if (ok) return null;
  audit("guest.rate_limited", c.kind === "token" ? `token ${c.token.id} post` : "post", ip, { actor: actorId(c), group: agent });
  return NextResponse.json({ error: "Too many messages. Wait a while." }, { status: 429 });
}

export function readLimit(c: GuestCaller): NextResponse | null {
  if (c.kind !== "token") return null;
  if (allowAttempt(`tread:${c.token.id}`, limits().token.readsPerHour, 3_600_000)) return null;
  return NextResponse.json({ error: "Too many reads. Wait a while." }, { status: 429 });
}

async function call(path: string, init: RequestInit & { signal?: AbortSignal }, c?: GuestCaller, sign?: string): Promise<Response> {
  const token = backendToken();
  if (!token) return Response.json({ error: "AETHERIS_APP_TOKEN is not set on the web server" }, { status: 503 });
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(init.headers as Record<string, string> | undefined) };
  if (c) headers["x-aetheris-actor"] = actorHeader(actorOf(c, sign));
  try {
    return await fetch(`${backendUrl()}/app/v1/${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    return Response.json({ error: "backend unreachable" }, { status: 502 });
  }
}

/**
 * Where a stream resumes: the newer of ?after and Last-Event-ID (digits only). A browser's EventSource reconnects by
 * itself to the same URL, so its ?after is stale by then while Last-Event-ID is current.
 */
export function resumeId(after: string | null, lastEventId: string | null): string | null {
  const ok = [after, lastEventId].filter((v): v is string => !!v && /^\d{1,15}$/.test(v)).map(Number);
  return ok.length ? String(Math.max(...ok)) : null;
}

const json = (r: Response) => new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
const agentPath = (agent: string) => `guest/threads/${encodeURIComponent(agent)}`;

/** One of the caller's agent threads as the orchestrator lists it (GET guest/threads). */
export interface BackendThread {
  id: string;
  agent: string;
  title?: string;
  state?: string;
  history?: "full" | "own";
  last?: { ts: number; preview?: string; event_id: number; sender_tag?: string } | null;
  permissions?: Record<string, string>;
  people?: { address: string; kind: string; name: string }[];
}

/**
 * The caller's agent threads from the orchestrator. `status`: "ok", "pending" (an orchestrator without the guest API:
 * 404 or 410 there; the web app ships with or after the one that has it) or "down".
 */
export async function guestThreadsFromBackend(c: GuestCaller, signal?: AbortSignal): Promise<{ status: "ok" | "pending" | "down"; threads: BackendThread[] }> {
  const r = await call("guest/threads", { method: "GET", signal: signal ?? AbortSignal.timeout(8000) }, c);
  if (r.status === 404 || r.status === 405 || r.status === 410) return { status: "pending", threads: [] };
  if (!r.ok) return { status: "down", threads: [] };
  const body = (await r.json().catch(() => null)) as { threads?: BackendThread[] } | null;
  return { status: "ok", threads: (body?.threads ?? []).filter((t) => t?.agent && c.agents.includes(t.agent)) };
}

/** A thread's history for a guest (only what they may see: the orchestrator's view), or newer/older pages. */
export async function agentEvents(c: GuestCaller, agent: string, q: URLSearchParams, signal?: AbortSignal): Promise<Response> {
  const out = new URLSearchParams();
  for (const k of ["before", "after", "limit"]) {
    const v = q.get(k);
    if (v && /^\d{1,12}$/.test(v)) out.set(k, v);
  }
  const r = await call(`${agentPath(agent)}/events${out.size ? `?${out}` : ""}`, { method: "GET", signal }, c);
  if (!r.ok) return json(r);
  const body = (await r.json()) as { events?: GuestApiEvent[]; more?: boolean };
  // only this agent's thread, whatever the orchestrator sent
  const events = (body.events ?? []).map(scrub).filter((e) => e?.agent === agent);
  return NextResponse.json({ events, more: !!body.more }, { headers: { "cache-control": "no-store" } });
}

/**
 * A guest (or their AI) writes in an agent's thread: relayed to the agent in the untrusted guest envelope. `to`
 * (optional): people's addresses for a note to them only, not the agent (the orchestrator checks them).
 */
export async function postToAgent(c: GuestCaller, agent: string, b: { text: string; to?: string | string[]; client_id?: string; attachments?: string[]; sign?: string }, ip: string): Promise<Response> {
  if (!c.agents.includes(agent)) return NextResponse.json({ error: "not one of your agents" }, { status: 404 });
  const limited = postLimit(c, agent, ip);
  if (limited) return limited;
  const to = Array.isArray(b.to) ? (b.to.length ? b.to : undefined) : b.to?.trim() || undefined;
  const r = await call(`${agentPath(agent)}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: b.text, ...(to ? { to } : {}), ...(b.client_id ? { client_id: b.client_id } : {}), ...(b.attachments?.length ? { attachments: b.attachments } : {}) }),
  }, c, b.sign);
  audit("guest.message", `${b.text.length} chars to ${agent}${to ? ` (to ${[to].flat().join(", ")})` : ""}${r.ok ? "" : ` (backend ${r.status})`}`, ip, { actor: actorId(c), group: agent });
  return json(r);
}

/** What a guest's AI is told when it still writes to a room (or to "room"/"aetheris", or an agent it doesn't have). */
export const roomsRemoved = (agents: string[]) => `Rooms were removed: write to an agent in its own thread. Your agents: ${agents.join(", ") || "none"}.`;

/** A post's `to` as a list of trimmed names ("sam, sam-claude" or a list). */
export const toList = (to: string | string[] | undefined): string[] =>
  (Array.isArray(to) ? to : (to ?? "").split(",")).map((x) => x.trim()).filter(Boolean);

/** The old rooms' targets: no longer anything to write to. */
export const isRoomTarget = (x: string) => ["room", "aetheris"].includes(x.toLowerCase());

/** One message by id among the caller's threads (a wake-up "agent=<agent> message_id=<id>"; old room ids map too). */
export async function messageById(c: GuestCaller, id: number): Promise<{ agent: string; event: GuestApiEvent } | null> {
  const r = await call(`guest/messages/${id}`, { method: "GET" }, c);
  if (!r.ok) return null;
  const b = (await r.json().catch(() => null)) as { agent?: string; event?: GuestApiEvent } | null;
  const e = b?.event ? scrub(b.event) : null;
  return b?.agent && e && e.agent === b.agent && c.agents.includes(b.agent) ? { agent: b.agent, event: e } : null;
}

export async function guestFile(c: GuestCaller, att: string): Promise<Response> {
  return call(`guest/attachments/${encodeURIComponent(att)}`, { method: "GET" }, c);
}

export async function upload(c: GuestCaller, body: ArrayBuffer, type: string, name: string | null): Promise<Response> {
  return call("attachments", { method: "POST", headers: { "content-type": type, ...(name ? { "x-filename": encodeURIComponent(name).slice(0, 300) } : {}) }, body }, c);
}

/** The orchestrator's stream for this guest (only their granted threads, already in their view; the caller filters again). */
export async function guestBackendStream(c: GuestCaller, since: string | null, signal: AbortSignal): Promise<Response> {
  return call(`guest/stream${since ? `?since=${since}` : ""}`, { method: "GET", signal }, c);
}

export type GuestApiEvent = { id?: number; ts?: number; thread?: string; agent?: string; kind?: string; data?: Record<string, unknown> };
export const GUEST_KINDS = new Set(["message", "notice", "working"]);
const KEEP = ["role", "text", "actor", "sender_tag", "to", "addresses", "reply_to", "to_names", "client_id", "attachments", "level", "approval", "working", "mine"];

/** Only what a guest may see of an event: a message, notice or working indicator of an agent thread, known fields only. */
export function scrub(e: GuestApiEvent): GuestApiEvent | null {
  if (!e || !e.kind || !GUEST_KINDS.has(e.kind) || !e.thread?.startsWith("project:")) return null;
  // the agent is the thread's: an event whose `agent` names another thread (or a nested one) is dropped, so a filter
  // on `agent` can never pass another thread's event
  const key = e.thread.slice(8);
  if (!key || key.includes("/") || (e.agent && e.agent !== key)) return null;
  const d = e.data ?? {};
  const data: Record<string, unknown> = {};
  for (const k of KEEP) if (k in d) data[k] = d[k];
  return { id: e.id, ts: e.ts, thread: e.thread, agent: key, kind: e.kind, data };
}
