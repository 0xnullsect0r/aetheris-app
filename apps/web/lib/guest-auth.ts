// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { NextResponse } from "next/server";
import { bearer } from "@/lib/devices";
import { getGroup, guestGroupIds, tokenFromRequest, type GuestToken } from "@/lib/groups";
import { currentGuest, type Guest, type GuestSession } from "@/lib/guests";

/**
 * Who calls a guest route (/api/g/*): a signed-in guest (their cookie) or a guest's AI agent (`Bearer agt_…`).
 * Nothing else: an owner's cookie or a device token is not a guest, and gets 401 here (owners use /api/a/*).
 * `groups` is what this caller may see; any other group id is answered 404, so nothing leaks.
 */
export type GuestCaller =
  | { kind: "guest"; guest: Guest; session: GuestSession; groups: string[] }
  | { kind: "token"; guest: Guest; token: GuestToken; groups: string[] };

export const unauthorized = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });
export const notFound = () => NextResponse.json({ error: "not found" }, { status: 404 });

export async function guestCaller(req: Request, opts: { tokens?: boolean } = { tokens: true }): Promise<GuestCaller | NextResponse> {
  if (bearer(req)) {
    if (!opts.tokens) return unauthorized();
    const t = tokenFromRequest(req);
    return t ? { kind: "token", guest: t.guest, token: t.token, groups: t.groups } : unauthorized();
  }
  const s = await currentGuest(req);
  return s ? { kind: "guest", guest: s.guest, session: s, groups: guestGroupIds(s.guest.id) } : unauthorized();
}

/** The caller's group `gid`, or a 404 (not theirs, or doesn't exist). */
export function callerGroup(c: GuestCaller, gid: string) {
  if (!c.groups.includes(gid)) return null;
  return getGroup(gid);
}

/** The actor the backend is told about (X-Aetheris-Actor, base64url JSON). */
export function actorOf(c: GuestCaller): Record<string, string> {
  return c.kind === "guest"
    ? { type: "guest", id: String(c.guest.id), name: c.guest.name }
    : { type: "guest_agent", id: String(c.token.id), name: c.token.name, guest_id: String(c.guest.id) };
}

export const actorHeader = (a: Record<string, string>) => Buffer.from(JSON.stringify(a)).toString("base64url");

export const isGuestResponse = (v: unknown): v is NextResponse => v instanceof NextResponse;
