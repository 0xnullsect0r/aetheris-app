// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { callerGroup, guestCaller, isGuestResponse, notFound } from "@/lib/guest-auth";
import { agentEvents, readLimit } from "@/lib/guest-rooms";
import { isPastAgent } from "@/lib/guest-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The caller's direct conversation with one agent of one of their groups (messages and notices); also, read-only, with
 * an agent that has left the group (the backend lists it in the group's `past_agents`). Posting stays current agents only.
 */
export async function GET(req: Request, ctx: { params: Promise<{ gid: string; agent: string }> }) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const { gid, agent } = await ctx.params;
  const g = callerGroup(c, gid);
  if (!g || (!g.agents.includes(agent) && !(await isPastAgent(gid, agent)))) return notFound();
  return readLimit(c) ?? agentEvents(gid, agent, new URL(req.url).searchParams, req.signal);
}
