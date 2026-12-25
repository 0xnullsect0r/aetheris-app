// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { callerGroup, guestCaller, isGuestResponse, notFound } from "@/lib/guest-auth";
import { postToAgent } from "@/lib/guest-rooms";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

const Body = z.object({
  text: z.string().min(1).max(20_000),
  client_id: z.string().max(200).optional(),
  /** An agent token: the writing agent's own name, shown next to the token's (checked by the backend). */
  sign: z.string().max(60).optional(),
  attachments: z.array(z.string().regex(/^att_[0-9a-f]{8,64}$/)).max(10).optional(),
});

/** A guest (or their AI) writes to one agent directly: no addressing; it reaches the agent in the untrusted envelope. */
export async function POST(req: Request, ctx: { params: Promise<{ gid: string; agent: string }> }) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const { gid, agent } = await ctx.params;
  const g = callerGroup(c, gid);
  if (!g || !g.agents.includes(agent)) return notFound();
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Bad request." }, { status: 422 });
  return postToAgent(c, g, agent, p.data, clientKey(req));
}
