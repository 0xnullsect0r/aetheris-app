// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { isResponse, requireDeviceScope } from "@/lib/auth";
import { audit } from "@/lib/db";
import { getDevice, rotateDevice } from "@/lib/devices";
import { allowAttempt } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * POST /api/device/rotate (docs/protocol.md, "Devices"): a new token for the calling device; the one
 * it called with stops working at once. An expiring token gets the same span again from now.
 */
export async function POST(req: Request) {
  const d = requireDeviceScope(req, null);
  if (isResponse(d)) return d;
  if (!allowAttempt(`rotate:${d.id}`, 10, 60 * 60_000)) return NextResponse.json({ error: "Too many rotations. Wait a while." }, { status: 429 });
  const token = rotateDevice(d.id);
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  audit("device.rotated", d.name);
  return NextResponse.json({ token, expires_at: getDevice(d.id)?.expires_at ?? null });
}
