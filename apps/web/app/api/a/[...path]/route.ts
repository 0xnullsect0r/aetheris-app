// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { isResponse, requireCaller, requireScope } from "@/lib/auth";
import { forward, forwardRoute } from "@/lib/backend";
import { guardDeviceStream } from "@/lib/device-stream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  const res = await forward(req, r.path, device);
  // A device's event stream closes once it is removed, expires or is re-scoped (docs/protocol.md, "Devices").
  return device && r.path === "stream" ? guardDeviceStream(res, device, req.signal) : res;
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
