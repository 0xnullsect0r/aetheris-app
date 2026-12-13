// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/db";
import { redeemPairCode } from "@/lib/devices";
import { instanceName, publicUrl } from "@/lib/public-url";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ code: z.string().trim().min(6).max(20), name: z.string().trim().max(80).optional() });

/** A phone trades a pairing code for its device token (docs/protocol.md). */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`pair:${ip}`, 10, 10 * 60_000)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Enter the 8-character code." }, { status: 400 });
  const r = redeemPairCode(p.data.code, p.data.name);
  if (!r) return NextResponse.json({ error: "That code is wrong or expired. Make a new one in Settings → Phones." }, { status: 401 });
  audit("device.paired", r.device.name, ip);
  return NextResponse.json({ token: r.token, device: { id: r.device.id, name: r.device.name }, instance: { name: instanceName(), url: publicUrl(req) } });
}
