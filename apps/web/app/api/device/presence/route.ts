// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { isResponse, requireDeviceScope } from "@/lib/auth";
import { reportPresence } from "@/lib/presence";

export const runtime = "nodejs";

const Body = z.object({ client: z.string().trim().min(1).max(40), active: z.boolean() });

/** docs/protocol.md, "Presence". POST {"client": "edex", "active": true} every ~60 s while the owner is chatting
 *  there: phone pushes are held until 3 minutes after the last active heartbeat; active:false resumes them now. */
export async function POST(req: Request) {
  const d = requireDeviceScope(req, "status");
  if (isResponse(d)) return d;
  if (!d) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: 'body must be {"client": string, "active": boolean}' }, { status: 422 });
  const until = reportPresence(d.id, p.data.client, p.data.active);
  return NextResponse.json({ ok: true, pushes_held_until: until ? Math.round(until / 1000) : null });
}
