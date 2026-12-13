// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { needsSetup } from "@/lib/owner";
import { instanceName, publicUrl, version } from "@/lib/public-url";

export const runtime = "nodejs";

/** What an entered instance URL is: the phone checks it before pairing. */
export async function GET(req: Request) {
  return NextResponse.json({ app: "aetheris", name: instanceName(), url: publicUrl(req), setup: needsSetup(), version: version() }, { headers: { "access-control-allow-origin": "*" } });
}
