// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { cookieFrom } from "@/lib/auth-flow";
import { all, audit, now, one, run, tx } from "@/lib/db";
import { sha } from "@/lib/owner";
import { subKey } from "@/lib/secret";

/**
 * Guests (docs/guests.md): people the owner invites to talk to some of their agents. A guest signs in through
 * a single-use invite link, then with a passkey (or a password). Their session is a separate cookie with its own
 * key and audience: no owner helper (requireOwner, pageOwner, requireCaller) ever accepts it, and it is checked
 * against the guest's status and session generation on every request.
 */

export type GuestStatus = "active" | "suspended" | "revoked";
export interface Guest {
  id: number;
  name: string;
  email: string | null;
  status: GuestStatus;
  session_gen: number;
  created_at: number;
  last_seen: number | null;
  has_password: boolean;
  passkeys: number;
}

type Row = { id: number; name: string; email: string | null; pass_hash: string | null; status: string; session_gen: number; created_at: number; last_seen: number | null };
const toGuest = (r: Row): Guest => ({
  id: r.id,
  name: r.name,
  email: r.email,
  status: (["active", "suspended", "revoked"].includes(r.status) ? r.status : "suspended") as GuestStatus,
  session_gen: r.session_gen,
  created_at: r.created_at,
  last_seen: r.last_seen,
  has_password: !!r.pass_hash,
  passkeys: one<{ n: number }>("SELECT COUNT(*) AS n FROM guest_passkeys WHERE guest_id = ?", r.id)?.n ?? 0,
});

export function getGuest(id: number): Guest | null {
  const r = one<Row>("SELECT * FROM guests WHERE id = ?", id);
  return r ? toGuest(r) : null;
}

export const listGuests = (): Guest[] => all<Row>("SELECT * FROM guests ORDER BY created_at").map(toGuest);

export const cleanName = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60);

export function createGuest(name: string, email?: string | null): Guest {
  const n = cleanName(name);
  if (!n) throw new Error("name required");
  const r = run("INSERT INTO guests (name, email, created_at) VALUES (?, ?, ?)", n, email?.trim().slice(0, 200) || null, now());
  return getGuest(Number(r.lastInsertRowid))!;
}

export function renameGuest(id: number, name: string) {
  const n = cleanName(name);
  if (n) run("UPDATE guests SET name = ? WHERE id = ?", n, id);
}

/** Suspend (reversible): signed out everywhere, streams close (they re-check on every batch). */
export function suspendGuest(id: number) {
  run("UPDATE guests SET status = 'suspended', session_gen = session_gen + 1 WHERE id = ?", id);
}

export function reactivateGuest(id: number) {
  run("UPDATE guests SET status = 'active' WHERE id = ? AND status = 'suspended'", id);
}

/** Revoke: suspend, plus passkeys, password, invites, granted agents and agent tokens go. What they wrote stays. */
export function revokeGuest(id: number) {
  tx(() => {
    run("UPDATE guests SET status = 'revoked', session_gen = session_gen + 1, pass_hash = NULL WHERE id = ?", id);
    run("DELETE FROM guest_passkeys WHERE guest_id = ?", id);
    run("DELETE FROM invites WHERE guest_id = ?", id);
    run("DELETE FROM guest_agents WHERE guest_id = ?", id);
    run("DELETE FROM guest_permissions WHERE guest_id = ?", id);
    run("UPDATE guest_tokens SET status = 'revoked' WHERE guest_id = ?", id);
  });
}

/* ---------------------------------------------------------------- invites */

export const INVITE_DAYS = 7;

/** A new single-use invite link token for `guestId` (earlier unused ones stop working). Shown once. */
export function issueInvite(guestId: number, days = INVITE_DAYS): { token: string; expires_at: number } {
  const token = randomBytes(32).toString("base64url");
  const t = now();
  const expires = t + Math.round(days * 86400);
  tx(() => {
    run("DELETE FROM invites WHERE guest_id = ? AND used_at IS NULL", guestId);
    run("UPDATE guests SET status = 'active' WHERE id = ? AND status = 'revoked'", guestId);
    run("INSERT INTO invites (token_hash, guest_id, expires_at, created_at) VALUES (?, ?, ?, ?)", sha(token), guestId, expires, t);
  });
  return { token, expires_at: expires };
}

export function revokeInvites(guestId: number) {
  run("DELETE FROM invites WHERE guest_id = ? AND used_at IS NULL", guestId);
}

export function pendingInvite(guestId: number): { expires_at: number } | null {
  return one<{ expires_at: number }>("SELECT expires_at FROM invites WHERE guest_id = ? AND used_at IS NULL AND expires_at > ?", guestId, now()) ?? null;
}

/** The guest an invite token is for, while it is unused and unexpired and the guest isn't suspended. */
export function inviteGuest(token: string): Guest | null {
  if (!token || token.length > 200) return null;
  const r = one<{ guest_id: number }>("SELECT guest_id FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?", sha(token), now());
  const g = r ? getGuest(r.guest_id) : null;
  return g && g.status === "active" ? g : null;
}

/**
 * Spends an invite: the guest's old credentials and sessions are reset (re-issuing an invite is how a guest
 * recovers), and the caller signs them in. Null when the token isn't valid (any more).
 */
export function acceptInvite(token: string): Guest | null {
  return tx(() => {
    const g = inviteGuest(token);
    if (!g) return null;
    if (Number(run("UPDATE invites SET used_at = ? WHERE token_hash = ? AND used_at IS NULL", now(), sha(token)).changes) !== 1) return null;
    run("DELETE FROM guest_passkeys WHERE guest_id = ?", g.id);
    run("UPDATE guests SET pass_hash = NULL, session_gen = session_gen + 1 WHERE id = ?", g.id);
    return getGuest(g.id);
  });
}

/* ---------------------------------------------------------------- passwords */

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
let dummy: string | null = null;

export async function setGuestPassword(id: number, password: string) {
  run("UPDATE guests SET pass_hash = ? WHERE id = ?", await hash(password, ARGON), id);
}

/** The active guest called `name` whose password this is (names needn't be unique: each is tried). */
export async function guestByPassword(name: string, password: string): Promise<Guest | null> {
  const rows = all<{ id: number; pass_hash: string | null }>("SELECT id, pass_hash FROM guests WHERE lower(name) = lower(?) AND status = 'active'", cleanName(name));
  dummy ??= await hash("not the password", ARGON);
  let found: number | null = null;
  for (const r of rows.length ? rows : [{ id: 0, pass_hash: null }]) {
    try {
      if ((await verify(r.pass_hash ?? dummy, password)) && r.pass_hash && found == null) found = r.id;
    } catch {
      /* a bad hash is a wrong password */
    }
  }
  return found ? getGuest(found) : null;
}

/* ---------------------------------------------------------------- sessions */

export const GUEST_COOKIE = "ae_guest";
const AUD = "aetheris-guest";
export const GUEST_SESSION_TTL = 30 * 24 * 3600;
const key = () => subKey("aetheris:guest-jwt");

export async function signGuestSession(g: Pick<Guest, "id" | "session_gen">): Promise<string> {
  return new SignJWT({ sg: g.session_gen })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(randomUUID())
    .setSubject(`guest:${g.id}`)
    .setIssuer("aetheris")
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime(`${GUEST_SESSION_TTL}s`)
    .sign(key());
}

export async function verifyGuestToken(token: string | undefined): Promise<{ gid: number; sg: number; jti: string; iat: number; exp: number } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], issuer: "aetheris", audience: AUD });
    const m = /^guest:(\d+)$/.exec(String(payload.sub ?? ""));
    if (!m || typeof payload.sg !== "number" || typeof payload.jti !== "string" || typeof payload.iat !== "number" || typeof payload.exp !== "number") return null;
    return { gid: Number(m[1]), sg: payload.sg, jti: payload.jti, iat: payload.iat, exp: payload.exp };
  } catch {
    return null;
  }
}

export const guestCookie = (value: string, maxAge = GUEST_SESSION_TTL) => ({
  name: GUEST_COOKIE,
  value,
  httpOnly: true,
  secure: process.env.COOKIE_SECURE !== "false",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});

export interface GuestSession {
  guest: Guest;
  jti: string;
  iat: number;
  exp: number;
}

/** The signed-in guest: from `req`'s cookie in route handlers, else the page's cookies. Active guests only. */
export async function currentGuest(req?: Request): Promise<GuestSession | null> {
  const raw = req ? cookieFrom(req, GUEST_COOKIE) : (await cookies()).get(GUEST_COOKIE)?.value;
  const c = await verifyGuestToken(raw);
  if (!c) return null;
  const g = getGuest(c.gid);
  if (!g || g.status !== "active" || g.session_gen !== c.sg) return null;
  if (one("SELECT 1 AS x FROM revoked_sessions WHERE jti = ?", c.jti)) return null;
  if (!g.last_seen || now() - g.last_seen > 60) run("UPDATE guests SET last_seen = ? WHERE id = ?", now(), g.id);
  return { guest: g, jti: c.jti, iat: c.iat, exp: c.exp };
}

/** Is this still the session it was (status, generation and, given its jti, not signed out)? For long-lived streams. */
export function stillActive(id: number, sg: number, jti?: string): boolean {
  const g = one<{ status: string; session_gen: number }>("SELECT status, session_gen FROM guests WHERE id = ?", id);
  if (!g || g.status !== "active" || g.session_gen !== sg) return false;
  return !jti || !one("SELECT 1 AS x FROM revoked_sessions WHERE jti = ?", jti);
}

export async function issueGuestSession(res: NextResponse, g: Guest): Promise<NextResponse> {
  res.cookies.set(guestCookie(await signGuestSession(g)));
  return res;
}

/** Sliding: a session older than a day gets a fresh 30-day cookie. */
export async function slide(res: NextResponse, s: GuestSession): Promise<NextResponse> {
  if (now() - s.iat > 86400) await issueGuestSession(res, s.guest);
  return res;
}

export function endGuestSession(s: GuestSession) {
  run("INSERT OR IGNORE INTO revoked_sessions (jti, exp) VALUES (?, ?)", s.jti, s.exp);
}

export const guestActor = (g: Pick<Guest, "id">) => `guest:${g.id}`;

export function guestAudit(action: string, g: Pick<Guest, "id"> | null, detail = "", ip?: string, about?: string | null) {
  audit(action, detail, ip, { actor: g ? guestActor(g) : "guest:?", group: about ?? null });
}
