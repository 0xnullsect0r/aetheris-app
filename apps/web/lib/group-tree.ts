// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * The groups as a tree (docs/groups.md): a group sits inside its parent when the parent is in the list too, else at
 * the top. The owner's sidebar and a guest's use the same tree; an agent in any group leaves the flat Projects list.
 */
export interface TreeGroup {
  id: string;
  name: string;
  parent_id: string | null;
  agents: string[];
  /** A guest's past conversations in this group (agents that left it): always listed here, after its agents. */
  past?: string[];
}

/** The agents a group lists on the screen: its own (those whose home it is), then its past conversations. */
export const shownAgents = (g: TreeGroup, home: Map<string, string>) =>
  [...g.agents.filter((p) => home.get(p) === g.id), ...(g.past ?? []).filter((p) => !g.agents.includes(p))];
export interface TreeNode<G extends TreeGroup = TreeGroup> { group: G; children: TreeNode<G>[] }

export function buildTree<G extends TreeGroup>(groups: G[]): TreeNode<G>[] {
  const ids = new Set(groups.map((g) => g.id));
  const kids = (pid: string | null, seen: Set<string>): TreeNode<G>[] =>
    groups
      .filter((g) => (pid == null ? !g.parent_id || !ids.has(g.parent_id) : g.parent_id === pid) && !seen.has(g.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((g) => ({ group: g, children: kids(g.id, new Set([...seen, g.id])) }));
  return kids(null, new Set());
}

/** Every project that is an agent of some group. */
export const groupedProjects = (groups: TreeGroup[]) => new Set(groups.flatMap((g) => g.agents));

/** For each agent, the one group it shows under: the deepest that has it (ties: the first in tree order). */
export function homeGroups(groups: TreeGroup[]): Map<string, string> {
  const home = new Map<string, { gid: string; depth: number }>();
  const walk = (n: TreeNode, depth: number) => {
    for (const p of n.group.agents) {
      const h = home.get(p);
      if (!h || depth > h.depth) home.set(p, { gid: n.group.id, depth });
    }
    n.children.forEach((c) => walk(c, depth + 1));
  };
  buildTree(groups).forEach((r) => walk(r, 0));
  return new Map([...home].map(([p, h]) => [p, h.gid]));
}
