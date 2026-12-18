// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { getSettings } from "@/lib/db";
import { deviceFromRequest } from "@/lib/devices";
import { instanceName, publicUrl, version } from "@/lib/public-url";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const d = deviceFromRequest(req);
  if (!d) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ device: { id: d.id, name: d.name, kind: d.kind, scopes: d.scopes, caps: d.caps, expires_at: d.expires_at }, instance: { name: instanceName(), url: publicUrl(req), version: version() }, settings: getSettings() });
}
