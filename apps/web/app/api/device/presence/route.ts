// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireScope, unauthorized } from "@/lib/auth";
import { bearer, deviceFromRequest } from "@/lib/devices";
import { currentSession } from "@/lib/owner";
import { presenceFor, presenceJson, reportPresence, type PresenceCaller } from "@/lib/presence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ client: z.string().trim().min(1).max(40), active: z.boolean() });

/** A paired device (status scope) or the owner's browser (its session). */
async function caller(req: Request): Promise<PresenceCaller | NextResponse> {
  if (bearer(req)) {
    const d = deviceFromRequest(req);
    if (!d) return unauthorized();
    const denied = requireScope({ kind: "device", device: d }, "status");
    return denied ?? { deviceId: d.id, kind: d.kind };
  }
  const s = await currentSession();
  return s ? { session: s.claims.jti } : unauthorized();
}

/**
 * docs/protocol.md, "Presence". POST {"client": "android" | "web" | "edex" | "wear" | …, "active": true} about every
 * 60 s while the owner is actively using that client, and active:false when they stop. Notifications on every OTHER
 * client are held until 3 minutes after the last active heartbeat (or at once on active:false).
 * → {ok, hold, held_until, pushes_held_until, active}: `hold` = this client's own notifications should be held now.
 */
export async function POST(req: Request) {
  const c = await caller(req);
  if (c instanceof NextResponse) return c;
  let raw: unknown = null;
  try {
    raw = JSON.parse(await req.text());   // also a sendBeacon body (text/plain) from a closing web tab
  } catch {
    raw = null;
  }
  const p = Body.safeParse(raw);
  if (!p.success) return NextResponse.json({ error: 'body must be {"client": string, "active": boolean}' }, { status: 422 });
  return NextResponse.json({ ok: true, ...presenceJson(reportPresence(c, p.data.client, p.data.active)) });
}

/** GET: the same answer without a heartbeat (a client about to show a notification asks whether to hold it). */
export async function GET(req: Request) {
  const c = await caller(req);
  if (c instanceof NextResponse) return c;
  return NextResponse.json({ ok: true, ...presenceJson(presenceFor(c)) });
}
