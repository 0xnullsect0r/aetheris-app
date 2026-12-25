// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { callerGroup, guestCaller, isGuestResponse, notFound } from "@/lib/guest-auth";
import { agentEvents, readLimit } from "@/lib/guest-rooms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The caller's direct conversation with one agent of one of their groups (messages and notices). */
export async function GET(req: Request, ctx: { params: Promise<{ gid: string; agent: string }> }) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const { gid, agent } = await ctx.params;
  const g = callerGroup(c, gid);
  if (!g || !g.agents.includes(agent)) return notFound();
  return readLimit(c) ?? agentEvents(gid, agent, new URL(req.url).searchParams, req.signal);
}
