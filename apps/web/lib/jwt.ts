// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { subKey } from "@/lib/secret";

/** Session cookie + JWT: HS256, issuer/audience pinned, 30 days (one owner, their own devices). */
export const SESSION_COOKIE = "ae_session";
export const JWT_ISSUER = "aetheris";
export const JWT_AUDIENCE = "aetheris-ui";
export const SESSION_TTL_SEC = 30 * 24 * 3600;

export interface SessionClaims {
  /** The owner's credential epoch: bumped on password change, 2FA change, sign out everywhere. */
  ep: number;
  /** The owner's session salt: a cookie only fits the account it was made for (a reinstall makes a new one). */
  ss: string;
}

export interface VerifiedSession extends SessionClaims {
  jti: string;
  iat: number;
  exp: number;
}

const key = () => subKey("aetheris:jwt");

export async function signSession(c: SessionClaims): Promise<string> {
  return new SignJWT({ ep: c.ep, ss: c.ss })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(randomUUID())
    .setSubject("owner")
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SEC}s`)
    .sign(key());
}

export async function verifySession(token: string | undefined): Promise<VerifiedSession | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
    if (payload.sub !== "owner" || typeof payload.ep !== "number" || typeof payload.ss !== "string" || !payload.ss) return null;
    if (typeof payload.jti !== "string" || typeof payload.iat !== "number" || typeof payload.exp !== "number") return null;
    return { ep: payload.ep, ss: payload.ss, jti: payload.jti, iat: payload.iat, exp: payload.exp };
  } catch {
    return null;
  }
}

export const sessionCookie = (value: string, maxAge = SESSION_TTL_SEC) => ({
  name: SESSION_COOKIE,
  value,
  httpOnly: true,
  secure: process.env.COOKIE_SECURE !== "false",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});
