// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { callerAgent, guestCaller, isGuestResponse, notFound } from "@/lib/guest-auth";
import { agentEvents, readLimit } from "@/lib/guest-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One of the caller's agent threads, as they may see it (messages and notices), page by page (?before, ?after, ?limit). */
export async function GET(req: Request, ctx: { params: Promise<{ agent: string }> }) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const agent = callerAgent(c, (await ctx.params).agent);
  if (!agent) return notFound();
  return readLimit(c) ?? agentEvents(c, agent, new URL(req.url).searchParams, req.signal);
}
