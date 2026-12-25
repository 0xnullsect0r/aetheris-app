// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { cookieFrom } from "@/lib/auth-flow";
import { audit } from "@/lib/db";
import { bearer, deviceFromRequest } from "@/lib/devices";
import { currentSession } from "@/lib/owner";
import { authenticationOptions, CHALLENGE_COOKIE, challengeCookie, finishAuthentication, listPasskeys, takeChallenge } from "@/lib/passkeys";
import { reauth } from "@/lib/reauth";

/**
 * A fresh re-authentication for sensitive guest admin (revoking, permissions, rules, agent tokens): the owner
 * confirms with a passkey (or the password and code without one), and that browser session may make such changes
 * for the next 10 minutes. Kept in memory per session id (a restart asks again).
 */
const FRESH_MS = 10 * 60_000;
declare global {
  var __aethFresh: Map<string, number> | undefined;
}
const fresh = () => (globalThis.__aethFresh ??= new Map());

export async function isFresh(): Promise<boolean> {
  const s = await currentSession();
  const t = s ? fresh().get(s.claims.jti) : undefined;
  return !!t && t > Date.now();
}

/**
 * 403 {reauth: true} unless the owner re-authenticated in the last 10 minutes. A paired device holding `admin`
 * passes (granting that scope was itself passkey-confirmed); any other Bearer token never does.
 */
export async function requireFresh(req?: Request): Promise<NextResponse | null> {
  const denied = () => NextResponse.json({ error: "Confirm it's you first.", reauth: true }, { status: 403 });
  if (req && bearer(req)) return deviceFromRequest(req)?.scopes.includes("admin") ? null : denied();
  return (await isFresh()) ? null : denied();
}

/** Step 1: passkey options (or {password: true} when the instance has no passkey). */
export async function freshOptions(req: Request): Promise<NextResponse> {
  if (!listPasskeys().length) return NextResponse.json({ password: true });
  const { options, cookie } = await authenticationOptions(req, "reauth");
  const res = NextResponse.json({ options });
  res.cookies.set(challengeCookie(cookie));
  return res;
}

/** Step 2: the passkey's response (or the password and code). */
export async function freshConfirm(req: Request, b: { response?: unknown; password?: string; code?: string }, ip: string): Promise<NextResponse> {
  const s = await currentSession();
  if (!s) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (listPasskeys().length) {
    const ch = await takeChallenge(cookieFrom(req, CHALLENGE_COOKIE), "reauth");
    const ok = ch && b.response && (await finishAuthentication(req, ch.challenge, b.response as AuthenticationResponseJSON));
    if (!ok) {
      audit("auth.reauth_failed", "guests admin", ip, { actor: "owner" });
      return NextResponse.json({ error: "That passkey didn't work.", reauth: true }, { status: 403 });
    }
  } else {
    const denied = await reauth({ password: b.password, code: b.code }, ip, "guests admin");
    if (denied) return denied;
  }
  fresh().set(s.claims.jti, Date.now() + FRESH_MS);
  const res = NextResponse.json({ ok: true, until: Date.now() + FRESH_MS });
  res.cookies.set(challengeCookie("", 0));
  return res;
}

/** For tests. */
export async function markFresh() {
  const s = await currentSession();
  if (s) fresh().set(s.claims.jti, Date.now() + FRESH_MS);
}
