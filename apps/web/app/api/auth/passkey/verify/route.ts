// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { completeLogin, cookieFrom, SLOW } from "@/lib/auth-flow";
import { audit } from "@/lib/db";
import { endPending, PENDING_COOKIE, readPending } from "@/lib/owner";
import { CHALLENGE_COOKIE, finishAuthentication, takeChallenge } from "@/lib/passkeys";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ purpose: z.enum(["login", "second"]).default("login"), response: z.record(z.string(), z.unknown()) });

export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`pk:${ip}`, 20)) return NextResponse.json({ error: SLOW }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const ch = await takeChallenge(cookieFrom(req, CHALLENGE_COOKIE), p.data.purpose);
  if (!ch) return NextResponse.json({ error: "The passkey prompt timed out. Try again.", restart: true }, { status: 401 });
  let pendingJti: string | null = null;
  if (p.data.purpose === "second") {
    const pending = await readPending(cookieFrom(req, PENDING_COOKIE));
    if (!pending) return NextResponse.json({ error: "Your sign-in timed out. Enter your password again.", restart: true }, { status: 401 });
    pendingJti = pending.jti;
  }
  if (!(await finishAuthentication(req, ch.challenge, p.data.response as unknown as AuthenticationResponseJSON))) {
    audit("auth.passkey_failed", p.data.purpose, ip);
    return NextResponse.json({ error: "That passkey didn't work." }, { status: 401 });
  }
  if (pendingJti) endPending(pendingJti);
  return completeLogin(p.data.purpose === "second" ? "password+passkey" : "passkey", ip);
}
