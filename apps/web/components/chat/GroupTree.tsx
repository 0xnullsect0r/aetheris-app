// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { buildTree, homeGroups, shownAgents, type TreeGroup, type TreeNode } from "@/lib/group-tree";

/**
 * Groups as a collapsible tree in a sidebar: each group, its subgroups nested inside, and its agents (docs/groups.md).
 * The same component in the owner's sidebar and in a guest's; the caller draws the rows (an agent opens its chat).
 */
export function GroupTree<G extends TreeGroup>({ groups, agent, room, empty, label = "eyebrow g-tree__head" }: {
  groups: G[];
  agent: (g: G, project: string) => React.ReactNode;
  /** The group's room (the owner's): a row before the agents. */
  room?: (g: G) => React.ReactNode;
  empty?: React.ReactNode;
  label?: string;
}) {
  // One agent appears once on a screen (Ari, 2026-12-24): under the deepest group that has it (ties: the first in tree
  // order), even if the data still has it in two groups.
  const roots = buildTree(groups);
  const home = homeGroups(groups);
  return <>{roots.map((n) => <Node key={n.group.id} n={n} depth={0} home={home} agent={agent} room={room} empty={empty} label={label} />)}</>;
}

/**
 * One group and what's inside it. A module-level component on purpose: declared inside GroupTree it was a new
 * component type on every render, so each poll remounted the whole tree (the rail jumped back to the top and a
 * collapsed group re-opened; Ari, 2026-12-25).
 */
function Node<G extends TreeGroup>({ n, depth, home, agent, room, empty, label }: {
  n: TreeNode<G>;
  depth: number;
  home: Map<string, string>;
  agent: (g: G, project: string) => React.ReactNode;
  room?: (g: G) => React.ReactNode;
  empty?: React.ReactNode;
  label: string;
}) {
  const shown = shownAgents(n.group, home);
  return (
    <details className="g-tree" open data-depth={depth} data-group={n.group.id}>
      <summary className={label}>
        <span className="activity__chev" aria-hidden>›</span>
        <span>{n.group.name}</span>
      </summary>
      <div className="g-tree__body">
        {room ? room(n.group) : null}
        {shown.map((p) => <div key={p} className="g-tree__agent" data-agent={p}>{agent(n.group, p)}</div>)}
        {n.children.map((c) => <Node key={c.group.id} n={c} depth={depth + 1} home={home} agent={agent} room={room} empty={empty} label={label} />)}
        {!shown.length && !n.children.length ? empty ?? null : null}
      </div>
    </details>
  );
}
