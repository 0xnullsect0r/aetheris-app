// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { backendJson } from "@/lib/backend";
import { getGroup } from "@/lib/groups";

type BGroup = { id: string; agents?: { project: string; title?: string; state?: string }[] };

/** The groups a guest (or token) may see, with each group's agents (title, working/idle) and its parent group. */
export async function guestGroups(ids: string[]) {
  const live = new Map(((await backendJson<{ groups: BGroup[] }>("groups"))?.groups ?? []).map((g) => [g.id, g]));
  return ids.map((id) => getGroup(id)).filter((g) => !!g).map((g) => {
    const b = new Map((live.get(g.id)?.agents ?? []).map((a) => [a.project, a]));
    return {
      id: g.id, name: g.name, parent_id: g.parent_id, default_agent: g.default_agent ?? (g.agents.length === 1 ? g.agents[0] : null),
      agents: g.agents.map((p) => ({ project: p, title: b.get(p)?.title || p, state: b.get(p)?.state === "working" ? "working" : "idle" })),
    };
  });
}
