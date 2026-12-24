// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { backendJson } from "@/lib/backend";
import { getGroup } from "@/lib/groups";
import { guestCaller, isGuestResponse } from "@/lib/guest-auth";
import { slide } from "@/lib/guests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type BGroup = { id: string; agents?: { project: string; title?: string; state?: string }[] };

/** The guest (or agent token), their groups and each group's agents (state: working or idle only). */
export async function GET(req: Request) {
  const c = await guestCaller(req);
  if (isGuestResponse(c)) return c;
  const live = new Map(((await backendJson<{ groups: BGroup[] }>("groups"))?.groups ?? []).map((g) => [g.id, g]));
  const groups = c.groups.map((id) => getGroup(id)).filter((g) => !!g).map((g) => {
    const b = new Map((live.get(g.id)?.agents ?? []).map((a) => [a.project, a]));
    return {
      id: g.id, name: g.name, default_agent: g.default_agent ?? (g.agents.length === 1 ? g.agents[0] : null),
      agents: g.agents.map((p) => ({ project: p, title: b.get(p)?.title || p, state: b.get(p)?.state === "working" ? "working" : "idle" })),
    };
  });
  const body = { guest: { id: c.guest.id, name: c.guest.name }, agent: c.kind === "token" ? { id: c.token.id, name: c.token.name } : null, groups };
  const res = NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  return c.kind === "guest" ? slide(res, c.session) : res;
}
