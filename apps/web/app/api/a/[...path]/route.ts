// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { isResponse, requireCaller, requireScope } from "@/lib/auth";
import { backendJson, CONTROL_SERVICE_PATHS, forward, forwardControl, forwardRoute } from "@/lib/backend";
import { guardDeviceStream } from "@/lib/device-stream";
import { actorHeader } from "@/lib/guest-auth";
import { getGroup, GROUP_ID, listGroups } from "@/lib/groups";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type BGroup = { id: string; last?: { ts: number; preview?: string; event_id: number } | null; agents?: { state?: string }[] };

/**
 * The owner's browser sees group rooms as threads `group:<gid>` (docs/groups.md): listed after the projects, their
 * events and messages mapped onto the backend's group routes, the owner as the sender ("Ari"). A device sees them
 * when it asks (`?rooms=1`, eDEX-DE); phones don't, and keep the plain list.
 */
async function withRooms(res: Response): Promise<Response> {
  if (!res.ok) return res;
  const body = (await res.json()) as { threads?: unknown[] };
  const live = new Map(((await backendJson<{ groups: BGroup[] }>("groups"))?.groups ?? []).map((g) => [g.id, g]));
  const rooms = listGroups().map((g) => {
    const b = live.get(g.id);
    return {
      id: `group:${g.id}`, kind: "group", title: g.name, project: null, cwd: null, worker: null, paused: false, archived: false,
      state: b?.agents?.some((a) => a.state === "working") ? "running" : "none", pending_questions: 0, last: b?.last ?? null,
      group: { agents: g.agents, default_agent: g.default_agent, parent_id: g.parent_id, members: g.members.filter((m) => m.status === "active").map((m) => m.name) },
    };
  });
  return NextResponse.json({ ...body, threads: [...(body.threads ?? []), ...rooms] }, { headers: { "cache-control": "no-store" } });
}

/** The app API (docs/protocol.md): /api/a/<path> → backend /app/v1/<path>, for the owner or a paired device. */
async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const caller = await requireCaller(req);
  if (isResponse(caller)) return caller;
  let { path } = await ctx.params;
  const seg1 = path[1] ? safeDecode(path[1]) : "";
  // A room as a thread: threads/group:<gid>/(events|messages) → groups/<gid>/(events|messages).
  let room: string | null = null;
  if (path[0] === "threads" && path.length === 3 && seg1.startsWith("group:") && (path[2] === "events" || path[2] === "messages")) {
    room = seg1.slice(6);
    if (!GROUP_ID.test(room) || !getGroup(room)) return NextResponse.json({ error: "not found" }, { status: 404 });
    path = ["groups", room, path[2]];
  }
  const r = forwardRoute(path, req.method);
  if (!r) return NextResponse.json({ error: "not found" }, { status: 404 });
  // The device channel is reached through /api/device/channel and /api/device/results only.
  if (r.need === "device") return NextResponse.json({ error: "not found" }, { status: 404 });
  const denied = requireScope(caller, r.need);
  if (denied) return denied;
  const device = caller.kind === "device" ? caller.device : null;
  if (path[0] === "groups" && path[2] === "messages") {
    // The owner writes in a room: trusted, tagged with the owner's name. The composer's "to" (worker/aetheris) maps
    // to the room's addressing (aetheris, or the default agent / a name at the start).
    const d = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!d || typeof d.text !== "string") return NextResponse.json({ error: "text required" }, { status: 422 });
    const to = d.to === "aetheris" ? "aetheris" : typeof d.to === "string" && d.to !== "worker" ? d.to : undefined;
    const name = caller.kind === "browser" ? caller.owner.name || "Ari" : "Ari";
    const body = JSON.stringify({ text: d.text, client_id: d.client_id, attachments: d.attachments, ...(to ? { to } : {}) });
    return forward(req, r.path, device, { headers: { "x-aetheris-actor": actorHeader({ type: "owner", name }) }, body });
  }
  // Stop / Resume / Stop all agents: the control service first, the orchestrator's own route as the fallback.
  if (CONTROL_SERVICE_PATHS.has(r.path)) return forwardControl(req, r.path);
  const res = await forward(req, r.path, device);
  if (r.path === "threads" && req.method === "GET" && (caller.kind === "browser" || new URL(req.url).searchParams.get("rooms") === "1")) return withRooms(res);
  // A device's event stream closes once it is removed, expires or is re-scoped (docs/protocol.md, "Devices").
  return device && r.path === "stream" ? guardDeviceStream(res, device, req.signal) : res;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
