// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/db";
import { isResponse, requireDeviceScope } from "@/lib/auth";
import { createPairCode } from "@/lib/devices";
import { allowAttempt } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ name: z.string().trim().min(1).max(80).optional() });

/**
 * A paired phone makes a pairing code for a companion (its watch: Settings → Set up watch), which
 * then pairs through /api/device/pair as its own device, revocable on its own. Setting the watch up
 * again replaces the phone's previous watch device rather than adding one more. Device token only;
 * 10 codes an hour per device.
 */
export async function POST(req: Request) {
  const d = requireDeviceScope(req, "chat");
  if (isResponse(d)) return d;
  if (!allowAttempt(`pair-code:${d.id}`, 10, 60 * 60_000)) return NextResponse.json({ error: "Too many codes. Wait a while." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => ({})));
  const name = (p.success && p.data.name) || `${d.name} watch`;
  const { code, expiresAt } = createPairCode(name, d.id, { kind: "wear" });
  audit("device.pair_code", `${d.name} -> ${name}`);
  return NextResponse.json({ code, expiresAt });
}
