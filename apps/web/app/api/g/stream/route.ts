// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { guestCaller, isGuestResponse } from "@/lib/guest-auth";
import { guestAgents, tokenAgentsNow } from "@/lib/grants";
import { stillActive } from "@/lib/guests";
import { resumeId } from "@/lib/guest-api";
import { guestStream } from "@/lib/guest-stream";
import { now } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The caller's agent threads, live (SSE). Resumes from the later of ?after=<id> and Last-Event-ID; `?ping=1`: event: ping keep-alives. */
export async function GET(req: Request) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const u = new URL(req.url);
  const since = resumeId(u.searchParams.get("after"), req.headers.get("last-event-id"));
  // signing out (revoked_sessions), a new session generation, suspension or the session's expiry ends a running stream
  const allowed = c.kind === "guest"
    ? () => (now() < c.session.exp && stillActive(c.guest.id, c.session.guest.session_gen, c.session.jti) ? guestAgents(c.guest.id) : null)
    : () => tokenAgentsNow(c.token.id);   // a token: active, unexpired, its guest active, its agents within the guest's
  return guestStream(c, since, req.signal, allowed, u.searchParams.get("ping") === "1");
}
