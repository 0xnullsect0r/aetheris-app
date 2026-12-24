// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { SignJWT, jwtVerify } from "jose";
import { all, now, one, run } from "@/lib/db";
import { publicUrl } from "@/lib/public-url";
import { subKey } from "@/lib/secret";

/**
 * Passkeys (WebAuthn) with @simplewebauthn/server. Discoverable credentials,
 * user verification required, attestation none. The relying party is
 * relyingParty() below: an RP ID and the origins allowed to use it, never taken
 * from the request. Changing the RP ID makes every stored passkey unusable.
 *
 * Challenges travel in a signed, httpOnly cookie (5 minutes, own audience) and
 * work once: a spent challenge is remembered in memory until it expires.
 */

export type ChallengePurpose = "register" | "login" | "second" | "reauth" | "guest-register" | "guest-login";
export const CHALLENGE_COOKIE = "ae_webauthn";
const CHALLENGE_TTL = 300;
const AUD = "aetheris-webauthn";
const key = () => subKey("aetheris:webauthn");

const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);

/**
 * The relying party, never taken from the request: WEBAUTHN_RP_ID (default PUBLIC_URL's host),
 * WEBAUTHN_ORIGINS (default PUBLIC_URL's origin), WEBAUTHN_RELATED_ORIGINS (served at
 * /.well-known/webauthn; default none). Changing the RP ID makes every stored passkey unusable.
 */
export function relyingParty(req?: Request): { rpID: string; origin: string; origins: string[]; related: string[]; rpName: string } {
  const u = new URL(publicUrl(req));
  const rpID = process.env.WEBAUTHN_RP_ID?.trim() || u.hostname;
  const envOrigins = list(process.env.WEBAUTHN_ORIGINS);
  const origins = envOrigins.length ? envOrigins : [u.origin];
  const rel = process.env.WEBAUTHN_RELATED_ORIGINS?.trim();
  const related = !rel || rel === "none" ? [] : list(rel);
  return { rpID, origin: origins[0], origins, related, rpName: process.env.INSTANCE_NAME?.trim() || "Aetheris" };
}

export interface PasskeyRow {
  id: string;
  name: string;
  created_at: number;
  last_used: number | null;
}

export const listPasskeys = () => all<PasskeyRow>("SELECT id, name, created_at, last_used FROM passkeys ORDER BY created_at");

export function renamePasskey(id: string, name: string): boolean {
  return Number(run("UPDATE passkeys SET name = ? WHERE id = ?", name.trim().slice(0, 60), id).changes) === 1;
}

export function removePasskey(id: string): boolean {
  return Number(run("DELETE FROM passkeys WHERE id = ?", id).changes) === 1;
}

/* ---------------------------------------------------------------- challenge cookie */

declare global {
  var __aethSpentChallenges: Map<string, number> | undefined;
}
const spent = () => (globalThis.__aethSpentChallenges ??= new Map());

export async function signChallenge(challenge: string, purpose: ChallengePurpose): Promise<string> {
  return new SignJWT({ chal: challenge, pur: purpose })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("aetheris")
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime(`${CHALLENGE_TTL}s`)
    .sign(key());
}

/** Reads and spends the challenge cookie: once only, and only for `purpose`. */
export async function takeChallenge(token: string | undefined, purpose: ChallengePurpose): Promise<{ challenge: string } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], issuer: "aetheris", audience: AUD });
    if (payload.pur !== purpose || typeof payload.chal !== "string") return null;
    const m = spent();
    const t = Date.now();
    if (m.has(payload.chal)) return null;
    if (m.size > 10_000) for (const [k, exp] of m) if (exp < t) m.delete(k);
    m.set(payload.chal, t + CHALLENGE_TTL * 1000);
    return { challenge: payload.chal };
  } catch {
    return null;
  }
}

export const challengeCookie = (value: string, maxAge = CHALLENGE_TTL) => ({
  name: CHALLENGE_COOKIE,
  value,
  httpOnly: true,
  secure: process.env.COOKIE_SECURE !== "false",
  sameSite: "strict" as const,
  path: "/api",
  maxAge,
});

/* ---------------------------------------------------------------- registration */

const userHandle = () => new TextEncoder().encode("aetheris-owner");

export async function registrationOptions(req: Request, owner: { name: string }) {
  const rp = relyingParty(req);
  const existing = all<{ id: string; transports: string }>("SELECT id, transports FROM passkeys");
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: owner.name || "owner",
    userDisplayName: owner.name || "Owner",
    userID: userHandle(),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports ? p.transports.split(",") : undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    supportedAlgorithmIDs: [-8, -7, -257],
  });
  return { options, cookie: await signChallenge(options.challenge, "register") };
}

/** Verifies a new passkey and stores it. Returns its id, or an error sentence. */
export async function finishRegistration(req: Request, challenge: string, response: RegistrationResponseJSON, name: string): Promise<{ id: string } | { error: string }> {
  const rp = relyingParty(req);
  let v;
  try {
    v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: rp.origins, expectedRPID: rp.rpID, requireUserVerification: true });
  } catch {
    return { error: "The passkey couldn't be checked. Try again." };
  }
  if (!v.verified) return { error: "The passkey couldn't be checked. Try again." };
  const c = v.registrationInfo.credential;
  if (one("SELECT 1 AS x FROM passkeys WHERE id = ?", c.id)) return { error: "That passkey is already registered." };
  run(
    "INSERT INTO passkeys (id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    c.id,
    Buffer.from(c.publicKey),
    c.counter,
    (c.transports ?? []).join(","),
    (name.trim() || "Passkey").slice(0, 60),
    now(),
  );
  return { id: c.id };
}

/* ---------------------------------------------------------------- authentication */

/**
 * Options for navigator.credentials.get. `uid` null = discoverable ("Sign in with
 * a passkey": the browser offers whatever this site has); otherwise only that
 * user's passkeys (the second step after a password, or re-authentication).
 */
export async function authenticationOptions(req: Request, purpose: Exclude<ChallengePurpose, "register" | "guest-register" | "guest-login">) {
  const rp = relyingParty(req);
    const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: "required" });
  return { options, cookie: await signChallenge(options.challenge, purpose) };
}

/**
 * Checks an assertion. Returns the user it belongs to, or null. A key that has
 * counted before must keep counting (a stalled counter may be a clone), and
 * the counter update is conditional on the stored value.
 */
export async function finishAuthentication(req: Request, challenge: string, response: AuthenticationResponseJSON): Promise<boolean> {
  if (!response || typeof response.id !== "string") return false;
  const row = one<{ id: string; public_key: Uint8Array; counter: number; transports: string }>(
    "SELECT id, public_key, counter, transports FROM passkeys WHERE id = ?",
    response.id,
  );
  if (!row) return false;
  const rp = relyingParty(req);
  try {
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: rp.origins,
      expectedRPID: rp.rpID,
      requireUserVerification: true,
      credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: row.transports ? row.transports.split(",") : undefined },
    });
    if (!v.verified) return false;
    const n = v.authenticationInfo.newCounter;
    if (row.counter > 0 && n <= row.counter) return false;
    return Number(run("UPDATE passkeys SET counter = ?, last_used = ? WHERE id = ? AND counter = ?", n, now(), row.id, row.counter).changes) === 1;
  } catch {
    return false;
  }
}
