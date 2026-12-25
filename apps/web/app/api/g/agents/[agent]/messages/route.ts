// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { callerAgent, guestCaller, isGuestResponse, notFound } from "@/lib/guest-auth";
import { isRoomTarget, postToAgent, roomsRemoved, toList } from "@/lib/guest-api";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({
  text: z.string().min(1).max(20_000),
  client_id: z.string().max(200).optional(),
  /** An agent token: the writing agent's own name, shown next to the token's (checked by the orchestrator). */
  sign: z.string().max(60).optional(),
  attachments: z.array(z.string().regex(/^att_[0-9a-f]{8,64}$/)).max(10).optional(),
  /** People's addresses ("sam", "sam,sam-claude" or a list) for a note to them; the orchestrator checks them. */
  to: z.union([z.string().max(300), z.array(z.string().max(80)).max(20)]).optional(),
});

/** A guest (or their AI) writes in one of their agents' threads; it reaches the agent in the untrusted guest envelope. */
export async function POST(req: Request, ctx: { params: Promise<{ agent: string }> }) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const agent = callerAgent(c, (await ctx.params).agent);
  if (!agent) return notFound();
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Bad request." }, { status: 422 });
  if (toList(p.data.to).some(isRoomTarget)) return NextResponse.json({ error: roomsRemoved(c.agents) }, { status: 422 });
  return postToAgent(c, agent, p.data, clientKey(req));
}
