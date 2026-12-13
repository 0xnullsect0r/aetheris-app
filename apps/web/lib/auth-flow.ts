// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { NextResponse } from "next/server";
import { audit } from "@/lib/db";
import { challengeCookie } from "@/lib/passkeys";
import { issueSession, pendingCookie } from "@/lib/owner";

export const SLOW = "Too many attempts. Wait a few minutes.";

export function cookieFrom(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** Issues the session cookie and clears the pending / challenge cookies. */
export async function completeLogin(method: string, ip: string, body: Record<string, unknown> = {}): Promise<NextResponse> {
  audit("auth.login", method, ip);
  const res = NextResponse.json({ ok: true, ...body });
  res.cookies.set(pendingCookie("", 0));
  res.cookies.set(challengeCookie("", 0));
  return issueSession(res);
}
