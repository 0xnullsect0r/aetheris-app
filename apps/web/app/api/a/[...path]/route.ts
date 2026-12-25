// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { isResponse, requireCaller, requireScope } from "@/lib/auth";
import { backendJson, CONTROL_SERVICE_PATHS, forward, forwardControl, forwardRoute } from "@/lib/backend";
import { guardDeviceStream } from "@/lib/device-stream";
import { folderRefs } from "@/lib/folders";
import { sharedWith } from "@/lib/grants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The owner's browser sees which agents are shared with guests (docs/guests.md): each project thread a guest is granted
 * gets `shared_with: ["Sam"]` (active guests' names). A device gets it when it asks (`?shares=1`; `?rooms=1`, the
 * eDEX-DE flag from when there were group rooms, too); phones keep the plain list. Each project thread in one of the
 * owner's sidebar folders gets `folder: {id, path: ["Andrew", "Lackner/LGI"], ids}` (top folder first; lib/folders.ts).
 */
async function withShares(res: Response): Promise<Response> {
  if (!res.ok) return res;
  const body = (await res.json()) as { threads?: { kind?: string; project?: string | null }[] };
  const shares = sharedWith();
  const folders = folderRefs();
  const threads = (body.threads ?? []).map((t) => {
    if (t.kind !== "project" || !t.project) return t;
    const s = shares.get(t.project), f = folders.get(t.project);
    return s || f ? { ...t, ...(s ? { shared_with: s } : {}), ...(f ? { folder: f } : {}) } : t;
  });
  return NextResponse.json({ ...body, threads }, { headers: { "cache-control": "no-store" } });
}

/** The app API (docs/protocol.md): /api/a/<path> → backend /app/v1/<path>, for the owner or a paired device. */
async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const caller = await requireCaller(req);
  if (isResponse(caller)) return caller;
  const { path } = await ctx.params;
  const r = forwardRoute(path, req.method);
  if (!r) return NextResponse.json({ error: "not found" }, { status: 404 });
  // The device channel is reached through /api/device/channel and /api/device/results only.
  if (r.need === "device") return NextResponse.json({ error: "not found" }, { status: 404 });
  const denied = requireScope(caller, r.need);
  if (denied) return denied;
  const device = caller.kind === "device" ? caller.device : null;
  // Stop / Resume / Stop all agents: the control service first, the orchestrator's own route as the fallback.
  if (CONTROL_SERVICE_PATHS.has(r.path)) return forwardControl(req, r.path, device);
  const res = await forward(req, r.path, device);
  const q = new URL(req.url).searchParams;
  if (r.path === "threads" && req.method === "GET" && (caller.kind === "browser" || q.get("shares") === "1" || q.get("rooms") === "1")) return withShares(res);
  // A device's event stream closes once it is removed, expires or is re-scoped (docs/protocol.md, "Devices").
  return device && r.path === "stream" ? guardDeviceStream(res, device, req.signal) : res;
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
