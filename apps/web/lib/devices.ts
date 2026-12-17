// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { randomBytes, randomInt } from "node:crypto";
import { all, now, one, run } from "@/lib/db";
import { sha } from "@/lib/owner";

/**
 * Paired phones (docs/protocol.md, "Web-only endpoints"). A device holds a bearer token
 * (`adv_…`, stored hashed) that acts as the owner for the app API. Pairing codes are 8
 * characters, single use, 10 minutes.
 */
export interface Device {
  id: number;
  name: string;
  created_at: number;
  last_seen: number | null;
}

export function createDevice(name: string, parentId: number | null = null): { token: string; device: Device } {
  const token = "adv_" + randomBytes(32).toString("base64url");
  const t = now();
  const clean = name.trim().slice(0, 80) || "Phone";
  const r = run("INSERT INTO devices (name, token_hash, created_at, parent_id) VALUES (?, ?, ?, ?)", clean, sha(token), t, parentId);
  return { token, device: { id: Number(r.lastInsertRowid), name: clean, created_at: t, last_seen: null } };
}

export const listDevices = () => all<Device>("SELECT id, name, created_at, last_seen FROM devices ORDER BY created_at DESC");
export const revokeDevice = (id: number) => Number(run("DELETE FROM devices WHERE id = ?", id).changes) > 0;

export function bearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

/** The device behind a request's Bearer token, or null. */
export function deviceFromRequest(req: Request): Device | null {
  const token = bearer(req);
  if (!token || !token.startsWith("adv_")) return null;
  const d = one<Device>("SELECT id, name, created_at, last_seen FROM devices WHERE token_hash = ?", sha(token));
  if (!d) return null;
  if (!d.last_seen || now() - d.last_seen > 60) run("UPDATE devices SET last_seen = ? WHERE id = ?", now(), d.id);
  return d;
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** `parentId`: the paired phone that asked for this code (its watch); the device it pairs replaces that phone's
 *  previous watch. */
export function createPairCode(name = "Phone", parentId: number | null = null): { code: string; expiresAt: number } {
  run("DELETE FROM pair_codes WHERE expires_at < ?", now());
  let code = "";
  for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  const expiresAt = now() + 600;
  run("INSERT INTO pair_codes (code_hash, name, expires_at, parent_id) VALUES (?, ?, ?, ?)", sha(code), name.slice(0, 80), expiresAt, parentId);
  return { code, expiresAt };
}

export const normPairCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Trades a code for a device token; null when the code is unknown, spent or expired. */
export function redeemPairCode(code: string, deviceName?: string): { token: string; device: Device } | null {
  const h = sha(normPairCode(code));
  const row = one<{ name: string; expires_at: number; parent_id: number | null }>("SELECT name, expires_at, parent_id FROM pair_codes WHERE code_hash = ?", h);
  if (!row) return null;
  if (Number(run("DELETE FROM pair_codes WHERE code_hash = ?", h).changes) !== 1) return null;
  if (row.expires_at < now()) return null;
  const name = deviceName?.trim() || row.name;
  if (row.parent_id != null) {
    // Setting the phone's watch up again: the new device replaces the old one(s). Before parent_id was
    // stored, each setup added a device; those (no parent, the same name) go too.
    run("DELETE FROM devices WHERE parent_id = ? OR (parent_id IS NULL AND name = ?)", row.parent_id, name.slice(0, 80));
  }
  return createDevice(name, row.parent_id);
}
