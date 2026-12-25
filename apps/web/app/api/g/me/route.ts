// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { guestCaller, isGuestResponse } from "@/lib/guest-auth";
import { guestAddresses } from "@/lib/grants";
import { slide } from "@/lib/guests";
import { guestAgentList } from "@/lib/guest-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The guest (or agent token) and their agents (title, state: working or idle, history: full or own, people). `backend`:
 * "ok", or "pending"/"down" when the orchestrator can't list them (the agents then come by key). `addresses`: the
 * guest's own ("sam" for the person, "sam-claude" for their AI), how agents ping them.
 */
export async function GET(req: Request) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const { agents, backend } = await guestAgentList(c);
  const body = { guest: { id: c.guest.id, name: c.guest.name, addresses: guestAddresses(c.guest) }, agent: c.kind === "token" ? { id: c.token.id, name: c.token.name } : null, agents, backend };
  const res = NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  return c.kind === "guest" ? slide(res, c.session) : res;
}
