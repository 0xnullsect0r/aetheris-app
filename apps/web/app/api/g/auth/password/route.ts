// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { currentGuest, guestAudit, setGuestPassword } from "@/lib/guests";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({ password: z.string().min(10, "At least 10 characters.").max(200) });

/** A signed-in guest sets (or changes) their fallback password. */
export async function POST(req: Request) {
  const s = await currentGuest(req);
  if (!s) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!allowAttempt(`gpw:${s.guest.id}`, 10, 15 * 60_000)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Bad request." }, { status: 400 });
  await setGuestPassword(s.guest.id, p.data.password);
  guestAudit("guest.password_set", s.guest, "", clientKey(req));
  return NextResponse.json({ ok: true });
}
