// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/db";
import { redeemPairCode } from "@/lib/devices";
import { KINDS } from "@/lib/scopes";
import { instanceName, publicUrl } from "@/lib/public-url";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ code: z.string().trim().min(6).max(20), name: z.string().trim().max(80).optional(), kind: z.enum(KINDS).optional() });

/** A phone, watch or desktop trades a pairing code for its device token (docs/protocol.md, "Devices"). */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`pair:${ip}`, 10, 10 * 60_000)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Enter the 8-character code." }, { status: 400 });
  const r = redeemPairCode(p.data.code, p.data.name, p.data.kind);
  if (!r) return NextResponse.json({ error: "That code is wrong or expired. Make a new one in Settings → Phones." }, { status: 401 });
  audit("device.paired", `${r.device.name} (${r.device.kind})`, ip);
  const d = r.device;
  return NextResponse.json({ token: r.token, device: { id: d.id, name: d.name, kind: d.kind, scopes: d.scopes, expires_at: d.expires_at }, instance: { name: instanceName(), url: publicUrl(req) } });
}
