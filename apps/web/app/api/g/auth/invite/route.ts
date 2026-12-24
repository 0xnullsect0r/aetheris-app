// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { getGroup, guestGroupIds } from "@/lib/groups";
import { acceptInvite, guestAudit, inviteGuest, issueGuestSession } from "@/lib/guests";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ token: z.string().min(10).max(200), accept: z.boolean().default(false) });

/**
 * An invite link (docs/groups.md): {token} says who it's for and which groups; {token, accept: true} spends it,
 * resets the guest's old credentials and signs them in (they then add a passkey or a password).
 */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`ginv:${ip}`, 10, 15 * 60_000)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (!p.data.accept) {
    const g = inviteGuest(p.data.token);
    if (!g) return NextResponse.json({ error: "This invite link has expired or was already used. Ask for a new one." }, { status: 404 });
    const groups = guestGroupIds(g.id).map((id) => getGroup(id)?.name).filter(Boolean);
    return NextResponse.json({ guest: { name: g.name }, groups });
  }
  const g = acceptInvite(p.data.token);
  if (!g) {
    guestAudit("guest.invite_failed", null, "invalid or used", ip);
    return NextResponse.json({ error: "This invite link has expired or was already used. Ask for a new one." }, { status: 404 });
  }
  guestAudit("guest.invite_used", g, "", ip);
  return issueGuestSession(NextResponse.json({ ok: true, guest: { id: g.id, name: g.name } }), g);
}
