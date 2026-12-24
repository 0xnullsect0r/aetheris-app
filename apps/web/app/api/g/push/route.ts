// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { guestCaller, isGuestResponse } from "@/lib/guest-auth";
import { removeSubscription, saveSubscription } from "@/lib/guest-push";
import { vapid } from "@/lib/push";

export const runtime = "nodejs";

const Sub = z.object({ endpoint: z.string().url().max(1000).refine((u) => u.startsWith("https://"), "https only"), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });
const Body = z.discriminatedUnion("action", [z.object({ action: z.literal("subscribe"), subscription: Sub }), z.object({ action: z.literal("unsubscribe"), endpoint: z.string().max(1000) })]);

/** A signed-in guest's Web Push: GET the server key, POST subscribe/unsubscribe. Not for agent tokens. */
export async function GET(req: Request) {
  const c = await guestCaller(req, { tokens: false });
  if (isGuestResponse(c)) return c;
  return NextResponse.json({ publicKey: vapid().publicKey });
}

export async function POST(req: Request) {
  const c = await guestCaller(req, { tokens: false });
  if (isGuestResponse(c)) return c;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (p.data.action === "subscribe") saveSubscription(c.guest.id, p.data.subscription);
  else removeSubscription(c.guest.id, p.data.endpoint);
  return NextResponse.json({ ok: true });
}
