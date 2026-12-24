// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { cookieFrom } from "@/lib/auth-flow";
import { guestAudit, issueGuestSession } from "@/lib/guests";
import { finishGuestAuthentication } from "@/lib/guest-passkeys";
import { CHALLENGE_COOKIE, challengeCookie, takeChallenge } from "@/lib/passkeys";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ response: z.record(z.string(), z.unknown()) });

export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`glogin:${ip}`, 10, 15 * 60_000)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const ch = await takeChallenge(cookieFrom(req, CHALLENGE_COOKIE), "guest-login");
  if (!ch) return NextResponse.json({ error: "The passkey prompt timed out. Try again." }, { status: 401 });
  const g = await finishGuestAuthentication(req, ch.challenge, p.data.response as unknown as AuthenticationResponseJSON);
  if (!g) {
    guestAudit("guest.login_failed", null, "passkey", ip);
    return NextResponse.json({ error: "That passkey didn't work." }, { status: 401 });
  }
  guestAudit("guest.login", g, "passkey", ip);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(challengeCookie("", 0));
  return issueGuestSession(res, g);
}
