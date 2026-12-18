// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { randomBytes, randomInt } from "node:crypto";
import { all, now, one, run } from "@/lib/db";
import { sha } from "@/lib/owner";
import { DEFAULT_SCOPES, formatScopes, isKind, parseCaps, parseScopes, type Cap, type DeviceKind, type Scope } from "@/lib/scopes";

/**
 * Paired devices (docs/protocol.md, "Devices"): phones, watches and desktops. A device holds a bearer
 * token (`adv_…`, stored hashed) with a kind and scopes (lib/scopes.ts): by default chat, status and
 * notify; exec and context only when the owner grants them. Tokens may expire and can be rotated.
 * Pairing codes are 8 characters, single use, 10 minutes.
 */
export interface Device {
  id: number;
  name: string;
  kind: DeviceKind;
  scopes: Scope[];
  caps: Cap[];
  created_at: number;
  last_seen: number | null;
  expires_at: number | null;
}

type Row = { id: number; name: string; kind: string; scopes: string; caps: string; created_at: number; last_seen: number | null; expires_at: number | null };
const COLS = "id, name, kind, scopes, caps, created_at, last_seen, expires_at";
const toDevice = (r: Row): Device => ({
  id: r.id,
  name: r.name,
  kind: isKind(r.kind) ? r.kind : "android",
  scopes: parseScopes(r.scopes),
  caps: parseCaps(r.caps),
  created_at: r.created_at,
  last_seen: r.last_seen,
  expires_at: r.expires_at ?? null,
});

export interface NewDevice {
  parentId?: number | null;
  kind?: DeviceKind;
  scopes?: readonly Scope[];
  /** Days until the token expires; null/undefined: never. */
  ttlDays?: number | null;
}

export function createDevice(name: string, o: NewDevice | number | null = {}): { token: string; device: Device } {
  const opts: NewDevice = typeof o === "number" || o === null ? { parentId: o } : o;
  const token = "adv_" + randomBytes(32).toString("base64url");
  const t = now();
  const clean = name.trim().slice(0, 80) || "Phone";
  const kind = opts.kind ?? (opts.parentId != null ? "wear" : "android");
  const scopes = formatScopes([...(opts.scopes ?? DEFAULT_SCOPES)]);
  const expires = opts.ttlDays ? t + Math.round(opts.ttlDays * 86400) : null;
  const r = run(
    "INSERT INTO devices (name, token_hash, created_at, parent_id, kind, scopes, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    clean, sha(token), t, opts.parentId ?? null, kind, scopes, expires,
  );
  return { token, device: getDevice(Number(r.lastInsertRowid))! };
}

export function getDevice(id: number): Device | null {
  const r = one<Row>(`SELECT ${COLS} FROM devices WHERE id = ?`, id);
  return r ? toDevice(r) : null;
}

export const listDevices = () => all<Row>(`SELECT ${COLS} FROM devices ORDER BY created_at DESC`).map(toDevice);
export const revokeDevice = (id: number) => Number(run("DELETE FROM devices WHERE id = ?", id).changes) > 0;

/** Sets a device's scopes (the caller checks the passkey for exec/context). False for an unknown id. */
export const setScopes = (id: number, scopes: readonly Scope[]) => Number(run("UPDATE devices SET scopes = ? WHERE id = ?", formatScopes([...scopes]), id).changes) > 0;

/** Sets or clears a device's expiry (days from now; null: never). */
export const setExpiry = (id: number, ttlDays: number | null) =>
  Number(run("UPDATE devices SET expires_at = ? WHERE id = ?", ttlDays ? now() + Math.round(ttlDays * 86400) : null, id).changes) > 0;

/** Stores what a device reports it can do (on connecting its channel). */
export const setCaps = (id: number, caps: readonly Cap[]) => run("UPDATE devices SET caps = ? WHERE id = ?", caps.join(" "), id);

/**
 * Rotation: a new token for the device; the old one stops working at once. Expiry keeps its length
 * (a 30-day token rotated is good for another 30 days).
 */
export function rotateDevice(id: number): string | null {
  const r = one<{ created_at: number; expires_at: number | null; rotated_at: number | null }>("SELECT created_at, expires_at, rotated_at FROM devices WHERE id = ?", id);
  if (!r) return null;
  const token = "adv_" + randomBytes(32).toString("base64url");
  const t = now();
  const span = r.expires_at ? r.expires_at - (r.rotated_at ?? r.created_at) : null;
  run("UPDATE devices SET token_hash = ?, rotated_at = ?, expires_at = ? WHERE id = ?", sha(token), t, span ? t + span : null, id);
  return token;
}

/* ---------------------------------------------------------------- presence (this process) */

declare global {
  var __aethOnline: Map<number, { since: number; conns: number }> | undefined;
}
const onlineMap = () => (globalThis.__aethOnline ??= new Map());

/** A device's channel opened (returns the matching close). Online = at least one channel open. */
export function markOnline(id: number): () => void {
  const m = onlineMap();
  const e = m.get(id) ?? { since: now(), conns: 0 };
  e.conns++;
  m.set(id, e);
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    const x = m.get(id);
    if (!x) return;
    if (--x.conns <= 0) m.delete(id);
  };
}
export const isOnline = (id: number) => (onlineMap().get(id)?.conns ?? 0) > 0;
export const onlineSince = (id: number) => onlineMap().get(id)?.since ?? null;

/** The device list for the owner's UI and GET /api/devices: with presence. */
export const listDevicesWithPresence = () => listDevices().map((d) => ({ ...d, online: isOnline(d.id), online_since: onlineSince(d.id) }));

export function bearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

/** The device behind a request's Bearer token, or null. */
export function deviceFromRequest(req: Request): Device | null {
  const token = bearer(req);
  if (!token || !token.startsWith("adv_")) return null;
  const r = one<Row>(`SELECT ${COLS} FROM devices WHERE token_hash = ?`, sha(token));
  if (!r) return null;
  const d = toDevice(r);
  if (d.expires_at && d.expires_at < now()) return null;
  if (!d.last_seen || now() - d.last_seen > 60) run("UPDATE devices SET last_seen = ? WHERE id = ?", now(), d.id);
  return d;
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** `parentId`: the paired phone that asked for this code (its watch); the device it pairs replaces that phone's
 *  previous watch. */
export function createPairCode(name = "Phone", parentId: number | null = null, o: { kind?: DeviceKind; ttlDays?: number | null } = {}): { code: string; expiresAt: number } {
  run("DELETE FROM pair_codes WHERE expires_at < ?", now());
  let code = "";
  for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  const expiresAt = now() + 600;
  run("INSERT INTO pair_codes (code_hash, name, expires_at, parent_id, kind, ttl_days) VALUES (?, ?, ?, ?, ?, ?)", sha(code), name.slice(0, 80), expiresAt, parentId, o.kind ?? null, o.ttlDays ?? null);
  return { code, expiresAt };
}

export const normPairCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Trades a code for a device token; null when the code is unknown, spent or expired. */
/** `kind`: what the device says it is (a desktop pairs as "desktop"); a code made for a watch stays "wear". */
export function redeemPairCode(code: string, deviceName?: string, kind?: DeviceKind): { token: string; device: Device } | null {
  const h = sha(normPairCode(code));
  const row = one<{ name: string; expires_at: number; parent_id: number | null; kind: string | null; ttl_days: number | null }>("SELECT name, expires_at, parent_id, kind, ttl_days FROM pair_codes WHERE code_hash = ?", h);
  if (!row) return null;
  if (Number(run("DELETE FROM pair_codes WHERE code_hash = ?", h).changes) !== 1) return null;
  if (row.expires_at < now()) return null;
  const name = deviceName?.trim() || row.name;
  if (row.parent_id != null) {
    // Setting the phone's watch up again: the new device replaces the old one(s). Before parent_id was
    // stored, each setup added a device; those (no parent, the same name) go too.
    run("DELETE FROM devices WHERE parent_id = ? OR (parent_id IS NULL AND name = ?)", row.parent_id, name.slice(0, 80));
  }
  const k: DeviceKind = row.parent_id != null ? "wear" : isKind(row.kind) ? row.kind : kind ?? "android";
  return createDevice(name, { parentId: row.parent_id, kind: k, ttlDays: row.ttl_days });
}
