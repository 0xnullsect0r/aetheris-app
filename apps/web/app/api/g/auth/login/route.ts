// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { cleanName, guestAudit, guestByPassword, issueGuestSession } from "@/lib/guests";
import { allowAttempt, clientKey, countAttempt, isLimited } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ name: z.string().min(1).max(60), password: z.string().min(1).max(200) });

/**
 * A guest's password sign-in: their name (as the owner wrote it) and password. 10 tries per 15 minutes per address,
 * and 10 failed ones per 15 minutes per name from anywhere (a guesser spreading over many addresses).
 */
const NAME_MAX = 10;
const NAME_WINDOW = 15 * 60_000;
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`glogin:${ip}`, 10, 15 * 60_000)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const nameKey = `gloginname:${cleanName(p.data.name).toLowerCase()}`;
  if (isLimited(nameKey, NAME_MAX)) {
    guestAudit("guest.login_failed", null, "password (name rate-limited)", ip);
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  }
  const g = await guestByPassword(p.data.name, p.data.password);
  if (!g) {
    countAttempt(nameKey, NAME_MAX, NAME_WINDOW);
    guestAudit("guest.login_failed", null, "password", ip);
    return NextResponse.json({ error: "That name and password don't match." }, { status: 401 });
  }
  guestAudit("guest.login", g, "password", ip);
  return issueGuestSession(NextResponse.json({ ok: true }), g);
}
