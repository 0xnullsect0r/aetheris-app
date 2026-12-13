// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { isResponse, requireCaller } from "@/lib/auth";
import { forward, forwardPath } from "@/lib/backend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The app API (docs/protocol.md): /api/a/<path> → backend /app/v1/<path>, for the owner or a paired device. */
async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const caller = await requireCaller(req);
  if (isResponse(caller)) return caller;
  const { path } = await ctx.params;
  const p = forwardPath(path, req.method);
  if (!p) return NextResponse.json({ error: "not found" }, { status: 404 });
  return forward(req, p);
}

export const GET = handle;
export const POST = handle;
