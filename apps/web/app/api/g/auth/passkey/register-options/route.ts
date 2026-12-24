// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { currentGuest } from "@/lib/guests";
import { guestRegistrationOptions } from "@/lib/guest-passkeys";
import { challengeCookie } from "@/lib/passkeys";
import { allowAttempt } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** Options for adding a passkey (a signed-in guest, right after the invite or later). */
export async function POST(req: Request) {
  const s = await currentGuest(req);
  if (!s) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!allowAttempt(`gpkreg:${s.guest.id}`, 20)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const { options, cookie } = await guestRegistrationOptions(req, s.guest);
  const res = NextResponse.json({ options });
  res.cookies.set(challengeCookie(cookie));
  return res;
}
