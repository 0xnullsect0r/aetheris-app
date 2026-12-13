// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { cookieFrom, SLOW } from "@/lib/auth-flow";
import { PENDING_COOKIE, readPending } from "@/lib/owner";
import { authenticationOptions, challengeCookie } from "@/lib/passkeys";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ purpose: z.enum(["login", "second"]).default("login") });

/** Options for navigator.credentials.get: "login" (a passkey alone) or "second" (after the password). */
export async function POST(req: Request) {
  if (!allowAttempt(`pk-opt:${clientKey(req)}`, 30)) return NextResponse.json({ error: SLOW }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => ({})));
  const purpose = p.success ? p.data.purpose : "login";
  if (purpose === "second" && !(await readPending(cookieFrom(req, PENDING_COOKIE)))) {
    return NextResponse.json({ error: "Your sign-in timed out. Enter your password again.", restart: true }, { status: 401 });
  }
  const { options, cookie } = await authenticationOptions(req, purpose);
  const res = NextResponse.json({ options });
  res.cookies.set(challengeCookie(cookie));
  return res;
}
