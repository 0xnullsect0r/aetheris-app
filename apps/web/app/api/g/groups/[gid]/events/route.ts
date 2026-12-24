// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { callerGroup, guestCaller, isGuestResponse, notFound } from "@/lib/guest-auth";
import { readLimit, roomEvents } from "@/lib/guest-rooms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A room's history (messages and notices), for a member or one of their agent tokens allowed the group. */
export async function GET(req: Request, ctx: { params: Promise<{ gid: string }> }) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const { gid } = await ctx.params;
  if (!callerGroup(c, gid)) return notFound();
  return readLimit(c) ?? roomEvents(gid, new URL(req.url).searchParams, req.signal);
}
