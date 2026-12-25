// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { backendJson } from "@/lib/backend";
import { getGroup, groupAddresses } from "@/lib/groups";

type BAgent = { project: string; title?: string; state?: string };
/** The backend's group (GET /app/v1/groups). `past_agents`: agents that left the group but have a conversation in it. */
type BGroup = { id: string; agents?: BAgent[]; past_agents?: BAgent[] };

/** Past agents of a backend group that aren't among its current agents. */
export const pastOf = (b: BGroup | undefined, current: string[]) =>
  (b?.past_agents ?? []).filter((a) => a?.project && !current.includes(a.project)).map((a) => ({ project: a.project, title: a.title || a.project }));

/**
 * The groups a guest (or token) may see, with each group's agents (title, working/idle), its parent group, the agents
 * that left it but have a conversation there (`past`: read-only) and its members' addresses (to name a message's `to`).
 */
export async function guestGroups(ids: string[]) {
  const live = new Map(((await backendJson<{ groups: BGroup[] }>("groups"))?.groups ?? []).map((g) => [g.id, g]));
  return ids.map((id) => getGroup(id)).filter((g) => !!g).map((g) => {
    const b = new Map((live.get(g.id)?.agents ?? []).map((a) => [a.project, a]));
    return {
      id: g.id, name: g.name, parent_id: g.parent_id, default_agent: g.default_agent ?? (g.agents.length === 1 ? g.agents[0] : null),
      agents: g.agents.map((p) => ({ project: p, title: b.get(p)?.title || p, state: b.get(p)?.state === "working" ? "working" : "idle" })),
      past: pastOf(live.get(g.id), g.agents),
      addresses: groupAddresses(g.id).map((a) => ({ id: a.id, name: a.name })),
    };
  });
}

/** Whether `project` is a past agent of group `gid` (it left; its conversation stays readable). */
export async function isPastAgent(gid: string, project: string): Promise<boolean> {
  const b = ((await backendJson<{ groups: BGroup[] }>("groups"))?.groups ?? []).find((g) => g.id === gid);
  return pastOf(b, getGroup(gid)?.agents ?? []).some((a) => a.project === project);
}
