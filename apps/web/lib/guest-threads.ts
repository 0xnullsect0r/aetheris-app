// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * A guest's threads (docs/groups.md), pure: each group's shared room (backend thread `group:<gid>`, thread id `<gid>`)
 * and the guest's conversation with each agent (`group:<gid>/<project>`, thread id `<gid>/<project>`). An agent
 * conversation that has events shows even when the agent isn't in the group's list (any more, or yet). Used by
 * components/guest/useGuestAetheris.ts; tested in test/guest-threads.test.ts.
 */
import { homeGroups } from "@/lib/group-tree";

export interface GuestAgent { project: string; title: string; state: string }
export interface GuestGroup { id: string; name: string; parent_id: string | null; default_agent?: string | null; agents: GuestAgent[] }
export interface GuestEvent { id?: number; ts: number; thread: string; kind: string; data: Record<string, unknown> }

/** The thread id for an agent conversation. */
export const chatId = (gid: string, project: string) => `${gid}/${project}`;

/** A backend thread (`group:<gid>` or `group:<gid>/<project>`) → the guest's thread id, or null when it is neither. */
export function threadKey(thread: string | undefined): string | null {
  if (!thread?.startsWith("group:")) return null;
  const k = thread.slice(6);
  const [gid, project, ...rest] = k.split("/");
  if (!gid || rest.length || project === "") return null;
  return k;
}

/** Splits a thread id: the room (`<gid>`) or one agent's conversation (`<gid>/<project>`). */
export function parseKey(id: string): { gid: string; project: string | null } {
  const i = id.indexOf("/");
  return i < 0 ? { gid: id, project: null } : { gid: id.slice(0, i), project: id.slice(i + 1) };
}

export interface GuestThread {
  id: string;
  kind: "group" | "agent";
  gid: string;
  project: string | null;
  title: string;
  /** "Parent › Group" */
  path: string;
  busy: boolean;
  last: { ts: number; preview: string; event_id: number } | null;
  /** The group's agents as shown (its list plus any with a conversation). */
  agents: string[];
}

/**
 * Every thread a guest sees, in tree order: per group the room first, then the agents whose home group it is (one
 * agent, one conversation on the screen: lib/group-tree.ts homeGroups).
 */
export function guestThreads(groups: GuestGroup[], events: Record<string, GuestEvent[]>, working: Record<string, boolean> = {}): GuestThread[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const path = (g: GuestGroup) => {
    const out = [g.name];
    for (let p = g.parent_id, n = 0; p && byId.has(p) && n < 20; n++) {
      const x = byId.get(p)!;
      out.unshift(x.name);
      p = x.parent_id;
    }
    return out.join(" › ");
  };
  // the group's agents, plus any agent conversation that has events (not in the list: removed, or not synced yet)
  const agentsOf = (g: GuestGroup) => {
    const list = g.agents.map((a) => a.project);
    for (const k of Object.keys(events)) {
      const { gid, project } = parseKey(k);
      if (gid === g.id && project && !list.includes(project) && events[k].length) list.push(project);
    }
    return list;
  };
  const all = new Map(groups.map((g) => [g.id, agentsOf(g)]));
  const home = homeGroups(groups.map((g) => ({ id: g.id, name: g.name, parent_id: g.parent_id, agents: all.get(g.id)! })));
  const lastOf = (id: string) => {
    const l = (events[id] ?? []).filter((e) => e.kind === "message").at(-1);
    return l && l.id != null ? { ts: l.ts, preview: String(l.data.text ?? ""), event_id: l.id } : null;
  };
  const out: GuestThread[] = [];
  for (const g of groups) {
    const agents = all.get(g.id)!;
    out.push({ id: g.id, kind: "group", gid: g.id, project: null, title: `${g.name} room`, path: path(g), busy: agents.some((p) => working[p]), last: lastOf(g.id), agents });
    for (const p of agents) {
      if (home.get(p) !== g.id) continue;
      const a = g.agents.find((x) => x.project === p);
      const id = chatId(g.id, p);
      out.push({ id, kind: "agent", gid: g.id, project: p, title: a?.title ?? p, path: path(g), busy: working[p] ?? a?.state === "working", last: lastOf(id), agents });
    }
  }
  return out;
}
