// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { completeLogin, cookieFrom, SLOW } from "@/lib/auth-flow";
import { audit } from "@/lib/db";
import { checkCode, endPending, PENDING_COOKIE, pendingCookie, readPending, recoveryLeft } from "@/lib/owner";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ code: z.string().trim().min(1).max(40) });

/** The second step after the password: an authenticator code or a recovery code. 5 wrong codes end it. */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`login2:${ip}`, 20)) return NextResponse.json({ error: SLOW }, { status: 429 });
  const pending = await readPending(cookieFrom(req, PENDING_COOKIE));
  if (!pending) return NextResponse.json({ error: "Your sign-in timed out. Enter your password again.", restart: true }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Enter the code." }, { status: 400 });
  const how = checkCode(p.data.code);
  if (!how) {
    audit("auth.second_step_failed", "code", ip);
    if (!allowAttempt(`2fa:${pending.jti}`, 4, 5 * 60_000)) {
      endPending(pending.jti);
      const res = NextResponse.json({ error: "Too many wrong codes. Sign in again.", restart: true }, { status: 401 });
      res.cookies.set(pendingCookie("", 0));
      return res;
    }
    return NextResponse.json({ error: "That code didn't work." }, { status: 401 });
  }
  endPending(pending.jti);
  return completeLogin(how === "totp" ? "password+totp" : "password+recovery", ip, how === "recovery" ? { recoveryLeft: recoveryLeft() } : {});
}
