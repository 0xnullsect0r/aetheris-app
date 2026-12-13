// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { z } from "zod";
import { isResponse, requireOwner } from "@/lib/auth";
import { audit } from "@/lib/db";
import { createPairCode, listDevices, revokeDevice } from "@/lib/devices";
import { publicUrl } from "@/lib/public-url";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

export async function GET() {
  const o = await requireOwner();
  if (isResponse(o)) return o;
  return NextResponse.json({ devices: listDevices() });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pair"), name: z.string().trim().max(80).optional() }),
  z.object({ action: z.literal("revoke"), id: z.number().int().positive() }),
]);

/** A pairing code (with its aetheris://pair link and QR), or revoking a device. */
export async function POST(req: Request) {
  const o = await requireOwner();
  if (isResponse(o)) return o;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (p.data.action === "revoke") {
    const ok = revokeDevice(p.data.id);
    if (ok) audit("device.revoked", String(p.data.id), clientKey(req));
    return NextResponse.json({ ok });
  }
  const { code, expiresAt } = createPairCode(p.data.name || "Phone");
  const link = `aetheris://pair?${new URLSearchParams({ server: publicUrl(req), code })}`;
  const svg = await QRCode.toString(link, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
  return NextResponse.json({ code, expiresAt, link, svg });
}
