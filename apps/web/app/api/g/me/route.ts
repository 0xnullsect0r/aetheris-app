// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { guestCaller, isGuestResponse } from "@/lib/guest-auth";
import { slide } from "@/lib/guests";
import { guestGroups } from "@/lib/guest-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The guest (or agent token), their groups (with parent_id) and each group's agents (state: working or idle only). */
export async function GET(req: Request) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const groups = await guestGroups(c.groups);
  const body = { guest: { id: c.guest.id, name: c.guest.name }, agent: c.kind === "token" ? { id: c.token.id, name: c.token.name } : null, groups };
  const res = NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  return c.kind === "guest" ? slide(res, c.session) : res;
}
