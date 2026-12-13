// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { NextResponse } from "next/server";
import { audit } from "@/lib/db";
import { checkCode, checkPassword, totpOn } from "@/lib/owner";
import { allowAttempt } from "@/lib/ratelimit";

/**
 * Re-authentication for changes to how the owner signs in: the password, plus an authenticator
 * or recovery code when TOTP is on. Returns an error response, or null when it passed.
 */
export async function reauth(o: { password?: string; code?: string }, ip: string, what: string): Promise<NextResponse | null> {
  if (!allowAttempt("reauth", 6, 15 * 60_000)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const fail = (msg: string) => {
    audit("auth.reauth_failed", what, ip);
    return NextResponse.json({ error: msg, reauth: true }, { status: 403 });
  };
  if (!o.password || !(await checkPassword(o.password))) return fail("Your password is wrong.");
  if (totpOn() && !(o.code && checkCode(o.code))) return fail(o.code ? "That code didn't work." : "Enter a code from your authenticator app.");
  return null;
}
