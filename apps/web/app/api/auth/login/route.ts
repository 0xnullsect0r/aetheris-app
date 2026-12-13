// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { completeLogin, SLOW } from "@/lib/auth-flow";
import { audit } from "@/lib/db";
import { checkPassword, has2fa, needsSetup, passkeyCount, pendingCookie, signPending, totpOn } from "@/lib/owner";
import { allowAttempt, clientKey, countAttempt, isLimited } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ password: z.string().min(1).max(1024) });

/**
 * The owner's password → session cookie, or (with a passkey or authenticator app) a 5-minute
 * pending cookie and `{ second: { totp, passkey } }` for /api/auth/login/second or a passkey.
 * Limited per client (8 per 5 min, then doubling) and overall (failures only).
 */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`login:${ip}`)) return NextResponse.json({ error: SLOW }, { status: 429 });
  if (isLimited("login-owner", 20)) return NextResponse.json({ error: SLOW }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Enter your password." }, { status: 400 });
  if (needsSetup()) return NextResponse.json({ error: "This instance isn't set up yet.", setup: true }, { status: 409 });
  if (!(await checkPassword(p.data.password))) {
    countAttempt("login-owner", 20, 15 * 60_000);
    audit("auth.login_failed", "password", ip);
    return NextResponse.json({ error: "That password is wrong." }, { status: 401 });
  }
  if (has2fa()) {
    const res = NextResponse.json({ ok: false, second: { totp: totpOn(), passkey: passkeyCount() > 0 } });
    res.cookies.set(pendingCookie(await signPending()));
    return res;
  }
  return completeLogin("password", ip);
}
