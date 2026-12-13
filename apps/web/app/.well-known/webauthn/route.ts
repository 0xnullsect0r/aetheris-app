// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { relyingParty } from "@/lib/passkeys";

export const runtime = "nodejs";

/** WebAuthn Related Origin Requests: the origins that may use this RP ID's passkeys. */
export async function GET() {
  const { related } = relyingParty();
  if (!related.length) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ origins: related });
}
