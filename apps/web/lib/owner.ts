// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { all, audit, now, one, run, tx } from "@/lib/db";
import { SESSION_COOKIE, sessionCookie, signSession, verifySession, type VerifiedSession } from "@/lib/jwt";
import { seal, unseal } from "@/lib/seal";
import { subKey } from "@/lib/secret";
import { matchStep, newSecret, otpauthUri } from "@/lib/totp";

/**
 * The one person this instance belongs to (docs/protocol.md). There are no other accounts:
 * /setup makes the owner once, while nobody can sign in; after that every way in is the owner's
 * (a session cookie in a browser, a device token on a paired phone).
 *
 * Sign-in: a passkey on its own, or the password followed by a second step when the owner has
 * a passkey or an authenticator app (a code, a recovery code or the passkey).
 */
export interface Owner {
  name: string;
  epoch: number;
  session_salt: string;
  totp_on: boolean;
  created_at: number;
}

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function getOwner(): Owner | null {
  const r = one<{ name: string; epoch: number; session_salt: string; totp_secret: string | null; created_at: number }>(
    "SELECT name, epoch, session_salt, totp_secret, created_at FROM owner WHERE id = 1",
  );
  return r ? { name: r.name, epoch: r.epoch, session_salt: r.session_salt, totp_on: r.totp_secret != null && totpConfirmed(), created_at: r.created_at } : null;
}

export const needsSetup = () => !one("SELECT 1 AS x FROM owner WHERE id = 1");

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
/** A hash to compare against when there is no owner, so a wrong guess takes as long either way. */
let dummy: string | null = null;

export async function checkPassword(password: string): Promise<boolean> {
  const r = one<{ pass_hash: string }>("SELECT pass_hash FROM owner WHERE id = 1");
  dummy ??= await hash("not the password", ARGON);
  try {
    const ok = await verify(r?.pass_hash ?? dummy, password);
    return ok && !!r;
  } catch {
    return false;
  }
}

/** Creates the owner. False when one exists already (a race with another browser). */
export async function createOwner(name: string, password: string): Promise<boolean> {
  const h = await hash(password, ARGON);
  const t = now();
  try {
    run("INSERT INTO owner (id, name, pass_hash, epoch, session_salt, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?, ?)", name, h, randomBytes(16).toString("hex"), t, t);
    return true;
  } catch {
    return false;
  }
}

export async function changePassword(password: string) {
  const h = await hash(password, ARGON);
  run("UPDATE owner SET pass_hash = ?, epoch = epoch + 1, updated_at = ? WHERE id = 1", h, now());
}

export function renameOwner(name: string) {
  run("UPDATE owner SET name = ?, updated_at = ? WHERE id = 1", name.trim().slice(0, 60), now());
}

/** Signs every browser out (the cookie's epoch no longer matches). Devices keep their tokens. */
export const bumpEpoch = () => run("UPDATE owner SET epoch = epoch + 1, updated_at = ? WHERE id = 1", now());

/* ---------------------------------------------------------------- sessions */

export async function currentSession(): Promise<{ owner: Owner; claims: VerifiedSession } | null> {
  const c = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!c) return null;
  const o = getOwner();
  if (!o || o.epoch !== c.ep || o.session_salt !== c.ss) return null;
  if (one("SELECT 1 AS x FROM revoked_sessions WHERE jti = ?", c.jti)) return null;
  return { owner: o, claims: c };
}

export async function issueSession(res: NextResponse): Promise<NextResponse> {
  const o = getOwner();
  if (!o) throw new Error("no owner");
  res.cookies.set(sessionCookie(await signSession({ ep: o.epoch, ss: o.session_salt })));
  return res;
}

export async function revokeCurrent() {
  const c = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!c) return;
  run("INSERT OR IGNORE INTO revoked_sessions (jti, exp) VALUES (?, ?)", c.jti, c.exp);
  run("DELETE FROM revoked_sessions WHERE exp < ?", now());
}

/* ---------------------------------------------------------------- passkeys and TOTP */

export const passkeyCount = () => one<{ n: number }>("SELECT COUNT(*) AS n FROM passkeys")?.n ?? 0;
const TOTP_CTX = "totp:owner";
const totpConfirmed = () => one<{ s: number | null }>("SELECT totp_last_step AS s FROM owner WHERE id = 1")?.s != null;
export const totpOn = () => !!getOwner()?.totp_on;
/** Does a password sign-in need a second step? */
export const has2fa = () => totpOn() || passkeyCount() > 0;

/** Starts TOTP setup: a new (unconfirmed) secret, its otpauth URI and a QR code SVG. */
export async function beginTotp(): Promise<{ secret: string; uri: string; svg: string } | null> {
  if (totpOn()) return null;
  const secret = newSecret();
  run("UPDATE owner SET totp_secret = ?, totp_last_step = NULL WHERE id = 1", seal(secret, TOTP_CTX));
  const uri = otpauthUri(secret, getOwner()?.name || "owner");
  const svg = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { secret, uri, svg };
}

/** Spends a TOTP code once. `confirming` accepts the unconfirmed secret (setup). */
function spendTotp(code: string, confirming: boolean, t = now()): boolean {
  const r = one<{ totp_secret: string | null; totp_last_step: number | null }>("SELECT totp_secret, totp_last_step FROM owner WHERE id = 1");
  if (!r?.totp_secret || (r.totp_last_step != null) === confirming) return false;
  const secret = unseal(r.totp_secret, TOTP_CTX);
  if (!secret) return false;
  const step = matchStep(secret, code, t, r.totp_last_step);
  if (step == null) return false;
  return Number(run("UPDATE owner SET totp_last_step = ? WHERE id = 1 AND (totp_last_step IS NULL OR totp_last_step < ?)", step, step).changes) === 1;
}

/** Turns TOTP on when `code` matches the pending secret. Returns new recovery codes, or null. */
export function confirmTotp(code: string): string[] | null {
  return tx(() => {
    if (!spendTotp(code, true)) return null;
    return newRecoveryCodes();
  });
}

export function disableTotp() {
  run("UPDATE owner SET totp_secret = NULL, totp_last_step = NULL WHERE id = 1");
}

const RC_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const normCode = (c: string) => c.toLowerCase().replace(/[^a-z0-9]/g, "");

/** 10 new recovery codes (replacing older ones); shown once, only hashes are kept. */
export function newRecoveryCodes(): string[] {
  const codes = Array.from({ length: 10 }, () => {
    const b = randomBytes(10);
    let s = "";
    for (let i = 0; i < 10; i++) s += RC_ALPHABET[b[i] % RC_ALPHABET.length];
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
  run("DELETE FROM recovery_codes");
  for (const c of codes) run("INSERT OR IGNORE INTO recovery_codes (code_hash) VALUES (?)", sha(normCode(c)));
  return codes;
}

export const recoveryLeft = () => one<{ n: number }>("SELECT COUNT(*) AS n FROM recovery_codes WHERE used_at IS NULL")?.n ?? 0;

function useRecoveryCode(code: string): boolean {
  const n = normCode(code);
  if (n.length !== 10) return false;
  return Number(run("UPDATE recovery_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL", now(), sha(n)).changes) === 1;
}

/** A second-step code: 6 digits from the authenticator app, or a recovery code. */
export function checkCode(code: string): "totp" | "recovery" | null {
  const c = code.trim();
  if (/^\d{3}\s?\d{3}$/.test(c)) return totpOn() && spendTotp(c.replace(/\s/g, ""), false) ? "totp" : null;
  return useRecoveryCode(c) ? "recovery" : null;
}

/* ---------------------------------------------------------------- the pending second step */

export const PENDING_COOKIE = "ae_pending";
const PENDING_TTL = 300;
const pendingKey = () => subKey("aetheris:pending");

export async function signPending(): Promise<string> {
  const o = getOwner();
  return new SignJWT({ ep: o?.epoch ?? 0 })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(randomUUID())
    .setIssuer("aetheris")
    .setAudience("aetheris-2fa")
    .setIssuedAt()
    .setExpirationTime(`${PENDING_TTL}s`)
    .sign(pendingKey());
}

/** The pending sign-in the request carries, if it is still valid. */
export async function readPending(token: string | undefined): Promise<{ jti: string } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, pendingKey(), { algorithms: ["HS256"], issuer: "aetheris", audience: "aetheris-2fa" });
    if (typeof payload.jti !== "string" || payload.ep !== getOwner()?.epoch) return null;
    if (one("SELECT 1 AS x FROM revoked_sessions WHERE jti = ?", payload.jti)) return null;
    return { jti: payload.jti };
  } catch {
    return null;
  }
}

export const endPending = (jti: string) => run("INSERT OR IGNORE INTO revoked_sessions (jti, exp) VALUES (?, ?)", jti, now() + PENDING_TTL);

export const pendingCookie = (value: string, maxAge = PENDING_TTL) => ({
  name: PENDING_COOKIE,
  value,
  httpOnly: true,
  secure: process.env.COOKIE_SECURE !== "false",
  sameSite: "strict" as const,
  path: "/api/auth",
  maxAge,
});

export { audit, all };
