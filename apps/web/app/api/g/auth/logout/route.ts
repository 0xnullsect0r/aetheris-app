// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { currentGuest, endGuestSession, guestCookie } from "@/lib/guests";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const s = await currentGuest(req);
  if (s) endGuestSession(s);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(guestCookie("", 0));
  return res;
}
