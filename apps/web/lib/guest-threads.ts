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
export interface GuestGroup {
  id: string;
  name: string;
  parent_id: string | null;
  default_agent?: string | null;
  agents: GuestAgent[];
  /** Agents that have left the group but have a conversation in it (backend `past_agents`): shown read-only. */
  past?: { project: string; title: string }[];
  /** The members' addresses ("andrew" → "Andrew", "andrew-claude" → "Andrew's Claude"), to name a message's `to`. */
  addresses?: { id: string; name: string }[];
}
export interface GuestEvent { id?: number; ts: number; thread: string; kind: string; data: Record<string, unknown> }

/**
 * Display names for the ids a message in group `gid` can be addressed to (toTag): the group's agents (current and
 * past) by title, the members' addresses by name ("andrew" → "Andrew", "andrew-claude" → "Andrew's Claude").
 */
export function targetNamer(groups: GuestGroup[], gid: string): (id: string) => string | undefined {
  const names = new Map<string, string>([["aetheris", "Aetheris"]]);
  for (const g of groups) for (const a of [...(g.past ?? []), ...g.agents]) if (a.title && (g.id === gid || !names.has(a.project))) names.set(a.project, a.title);
  for (const a of groups.find((x) => x.id === gid)?.addresses ?? []) names.set(a.id, a.name);
  return (id) => names.get(id);
}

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
  /** The group's past conversations: agents that left it (read-only threads, shown under the group regardless of home). */
  past: string[];
  /** A past agent's conversation: readable, no new messages. */
  readOnly: boolean;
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
  // past agents (backend past_agents): read-only, and never folded into another group by homeGroups
  const pastOf = (g: GuestGroup) => (g.past ?? []).map((a) => a.project).filter((p) => !g.agents.some((a) => a.project === p));
  // the group's agents, plus any agent conversation that has events (not in the list: not synced yet)
  const agentsOf = (g: GuestGroup) => {
    const list = g.agents.map((a) => a.project);
    const past = pastOf(g);
    for (const k of Object.keys(events)) {
      const { gid, project } = parseKey(k);
      if (gid === g.id && project && !list.includes(project) && !past.includes(project) && events[k].length) list.push(project);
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
    const past = pastOf(g);
    out.push({ id: g.id, kind: "group", gid: g.id, project: null, title: `${g.name} room`, path: path(g), busy: agents.some((p) => working[p]), last: lastOf(g.id), agents, past, readOnly: false });
    for (const p of agents) {
      if (home.get(p) !== g.id) continue;
      const a = g.agents.find((x) => x.project === p);
      const id = chatId(g.id, p);
      out.push({ id, kind: "agent", gid: g.id, project: p, title: a?.title ?? p, path: path(g), busy: working[p] ?? a?.state === "working", last: lastOf(id), agents, past, readOnly: false });
    }
    for (const p of past) {
      const id = chatId(g.id, p);
      out.push({ id, kind: "agent", gid: g.id, project: p, title: g.past?.find((x) => x.project === p)?.title || p, path: path(g), busy: false, last: lastOf(id), agents, past, readOnly: true });
    }
  }
  return out;
}

/** The guest route of a thread's history: the room (`<gid>`) or one agent conversation (`<gid>/<project>`). */
export function eventsUrl(id: string): string {
  const { gid, project } = parseKey(id);
  return project ? `/api/g/groups/${gid}/agents/${encodeURIComponent(project)}/events` : `/api/g/groups/${gid}/events`;
}

/** Every thread whose history a guest loads: each room, its agents' conversations and its past conversations. */
export const guestKeys = (groups: GuestGroup[]) =>
  [...new Set(groups.flatMap((g) => [g.id, ...[...g.agents, ...(g.past ?? [])].map((a) => chatId(g.id, a.project))]))];

/**
 * Events in display order: by time, ties by id. History pages come by id (the backend's newest 500, then `before` the
 * oldest id), but a copied-in history row has a high id and an old time, so a thread renders by `ts`.
 */
export const byTime = <E extends { ts: number; id?: number }>(list: E[]) => [...list].sort((a, b) => a.ts - b.ts || (a.id ?? 0) - (b.id ?? 0));
