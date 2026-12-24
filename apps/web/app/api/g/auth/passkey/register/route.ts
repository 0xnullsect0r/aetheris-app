// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { cookieFrom } from "@/lib/auth-flow";
import { currentGuest, guestAudit } from "@/lib/guests";
import { finishGuestRegistration } from "@/lib/guest-passkeys";
import { CHALLENGE_COOKIE, challengeCookie, takeChallenge } from "@/lib/passkeys";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ response: z.record(z.string(), z.unknown()) });

export async function POST(req: Request) {
  const s = await currentGuest(req);
  if (!s) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const ch = await takeChallenge(cookieFrom(req, CHALLENGE_COOKIE), "guest-register");
  if (!ch) return NextResponse.json({ error: "The passkey prompt timed out. Try again." }, { status: 401 });
  const r = await finishGuestRegistration(req, s.guest, ch.challenge, p.data.response as unknown as RegistrationResponseJSON);
  if ("error" in r) return NextResponse.json(r, { status: 400 });
  guestAudit("guest.passkey_added", s.guest, "", clientKey(req));
  const res = NextResponse.json({ ok: true });
  res.cookies.set(challengeCookie("", 0));
  return res;
}
