// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { NextResponse } from "next/server";
import { backendToken, backendUrl } from "@/lib/backend";
import { audit, kvGet } from "@/lib/db";
import { actorHeader, actorOf, type GuestCaller } from "@/lib/guest-auth";
import { groupAddresses, type Group } from "@/lib/groups";
import { allowAttempt } from "@/lib/ratelimit";

/**
 * Guests' room traffic to the backend (docs/groups.md). The path is always built here from a group id the caller
 * may see, never taken from the client; the backend is told who acts (X-Aetheris-Actor).
 */

/** Rate limits: a person, and separately their AI agent. The owner may change the person's (settings keys). */
export function limits() {
  const n = (k: string, d: number) => Number(kvGet(`guests.${k}`) ?? d) || d;
  return {
    guest: { per10m: n("msgPer10m", 30), perDay: n("msgPerDay", 300), uploadsPerDay: n("uploadsPerDay", 20) },
    token: { perHour: 60, perDay: 500, readsPerHour: 600 },
  };
}

/** Counts one post; a 429 response when over. Trips are audited. */
export function postLimit(c: GuestCaller, gid: string, ip: string): NextResponse | null {
  const L = limits();
  const ok = c.kind === "guest"
    ? allowAttempt(`gmsg10:${c.guest.id}`, L.guest.per10m, 10 * 60_000) && allowAttempt(`gmsgday:${c.guest.id}`, L.guest.perDay, 86_400_000)
    : allowAttempt(`tmsgh:${c.token.id}`, L.token.perHour, 3_600_000) && allowAttempt(`tmsgday:${c.token.id}`, L.token.perDay, 86_400_000);
  if (ok) return null;
  audit("guest.rate_limited", c.kind === "token" ? `token ${c.token.id} post` : "post", ip, { actor: actorId(c), group: gid });
  return NextResponse.json({ error: "Too many messages. Wait a while." }, { status: 429 });
}

export function readLimit(c: GuestCaller): NextResponse | null {
  if (c.kind !== "token") return null;
  if (allowAttempt(`tread:${c.token.id}`, limits().token.readsPerHour, 3_600_000)) return null;
  return NextResponse.json({ error: "Too many reads. Wait a while." }, { status: 429 });
}

export const actorId = (c: GuestCaller) => (c.kind === "guest" ? `guest:${c.guest.id}` : `token:${c.token.id}`);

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
 * A guest's direct conversation with one agent of a group (the design since 2026-12-24): thread
 * `group:<gid>/<project>` on the backend. `project` must be one of the group's agents (the caller checks).
 */
export async function agentEvents(gid: string, project: string, q: URLSearchParams, signal?: AbortSignal): Promise<Response> {
  return roomEvents(gid, q, signal, project);
}

export async function postToAgent(c: GuestCaller, g: Group, project: string, b: { text: string; client_id?: string; attachments?: string[]; sign?: string }, ip: string): Promise<Response> {
  if (!g.agents.includes(project)) return NextResponse.json({ error: "not one of the group's agents" }, { status: 404 });
  const limited = postLimit(c, g.id, ip);
  if (limited) return limited;
  const r = await call(`groups/${encodeURIComponent(g.id)}/agents/${encodeURIComponent(project)}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: b.text, ...(b.client_id ? { client_id: b.client_id } : {}), ...(b.attachments?.length ? { attachments: b.attachments } : {}) }),
  }, c, b.sign);
  audit("guest.message", `${b.text.length} chars to ${project}${r.ok ? "" : ` (backend ${r.status})`}`, ip, { actor: actorId(c), group: g.id });
  return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
}

/** A room's history, or (with `project`) one agent's conversation: messages and notices only. */
export async function roomEvents(gid: string, q: URLSearchParams, signal?: AbortSignal, project?: string): Promise<Response> {
  const out = new URLSearchParams();
  for (const k of ["before", "after", "limit"]) {
    const v = q.get(k);
    if (v && /^\d{1,12}$/.test(v)) out.set(k, v);
  }
  const path = project ? `groups/${encodeURIComponent(gid)}/agents/${encodeURIComponent(project)}/events` : `groups/${encodeURIComponent(gid)}/events`;
  const r = await call(`${path}${out.size ? `?${out}` : ""}`, { method: "GET", signal });
  if (!r.ok) return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
  const body = (await r.json()) as { events?: RoomEvent[]; more?: boolean };
  return NextResponse.json({ events: (body.events ?? []).map(scrub).filter(Boolean), more: !!body.more }, { headers: { "cache-control": "no-store" } });
}

export type RoomEvent = { id?: number; ts?: number; thread?: string; kind?: string; data?: Record<string, unknown> };
export const ROOM_KINDS = new Set(["message", "notice", "working"]);

/** Only what a guest may see of an event: its kind is message/notice/working, and nothing internal in it. */
export function scrub(e: RoomEvent): RoomEvent | null {
  if (!e || !e.kind || !ROOM_KINDS.has(e.kind) || !e.thread?.startsWith("group:")) return null;
  const d = e.data ?? {};
  const keep = ["role", "text", "actor", "sender_tag", "to", "to_all", "addresses", "reply_to", "to_names", "client_id", "attachments", "level", "project", "working", "imported"];
  const data: Record<string, unknown> = {};
  for (const k of keep) if (k in d) data[k] = d[k];
  return { id: e.id, ts: e.ts, thread: e.thread, kind: e.kind, data };
}

/** A message from a guest or their agent. `to` must be one of the group's agents, "aetheris" or "room". */
export async function postToRoom(c: GuestCaller, g: Group, b: { text: string; to?: string; client_id?: string; attachments?: string[]; sign?: string }, ip: string): Promise<Response> {
  // `to`: an agent, aetheris, room, or a member's address(es) ("andrew", "andrew-claude", "andrew,andrew-claude")
  const addrs = new Set(groupAddresses(g.id).map((a) => a.id));
  const list = (b.to ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const isAddr = list.length > 0 && list.every((x) => addrs.has(x));
  if (b.to && !isAddr && !(b.to === "aetheris" || b.to === "room" || g.agents.includes(b.to))) return NextResponse.json({ error: "to must be one of the group's agents, aetheris, room, or members' addresses" }, { status: 422 });
  if (isAddr) b = { ...b, to: list.join(",") };
  const limited = postLimit(c, g.id, ip);
  if (limited) return limited;
  const r = await call(`groups/${encodeURIComponent(g.id)}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: b.text, ...(b.to ? { to: b.to } : {}), ...(b.client_id ? { client_id: b.client_id } : {}), ...(b.attachments?.length ? { attachments: b.attachments } : {}) }),
  }, c, b.sign);
  audit("guest.message", `${b.text.length} chars${b.to ? ` to ${b.to}` : ""}${r.ok ? "" : ` (backend ${r.status})`}`, ip, { actor: actorId(c), group: g.id });
  return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
}

export async function roomFile(gid: string, att: string): Promise<Response> {
  return call(`groups/${encodeURIComponent(gid)}/attachments/${encodeURIComponent(att)}`, { method: "GET" });
}

export async function upload(c: GuestCaller, body: ArrayBuffer, type: string, name: string | null): Promise<Response> {
  return call("attachments", { method: "POST", headers: { "content-type": type, ...(name ? { "x-filename": encodeURIComponent(name).slice(0, 300) } : {}) }, body }, c);
}

/** The backend's event stream (all threads; the caller filters). */
export async function backendStream(since: string | null, signal: AbortSignal): Promise<Response> {
  return call(`stream${since ? `?since=${since}` : ""}`, { method: "GET", signal });
}
