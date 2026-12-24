// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { guestCaller, isGuestResponse } from "@/lib/guest-auth";
import { getToken, guestGroupIds, tokenStillAllows } from "@/lib/groups";
import { stillActive } from "@/lib/guests";
import { guestStream } from "@/lib/guest-stream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The caller's rooms, live (SSE). Resumes from ?after=<id> or Last-Event-ID. */
export async function GET(req: Request) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const u = new URL(req.url);
  const since = u.searchParams.get("after") ?? req.headers.get("last-event-id");
  const allowed = c.kind === "guest"
    ? () => (stillActive(c.guest.id, c.session.guest.session_gen) ? guestGroupIds(c.guest.id) : null)
    : () => {
        // a token: active, unexpired, and only the groups its guest (active) still belongs to
        const gs = (getToken(c.token.id)?.groups ?? []).filter((g) => tokenStillAllows(c.token.id, g));
        return gs.length ? gs : null;
      };
  return guestStream(since, req.signal, allowed);
}
