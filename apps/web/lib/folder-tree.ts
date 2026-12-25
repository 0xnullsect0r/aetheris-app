// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Sidebar folders as a tree (docs/guests.md, "Sidebar folders"), pure: the owner's sidebar, the phone list and a
 * guest's sidebar all build it from each thread's `folder` (GET /api/a/threads; a guest's agents from /api/g/me).
 * Only folders with something in them appear. Tested in test/folders.test.ts.
 */

/** Where an agent sits: its folder, and the names and ids from the top folder down to it. */
export interface FolderRef { id: string; path: string[]; ids?: string[] }

export interface FolderBranch<T> { id: string; name: string; items: T[]; children: FolderBranch<T>[] }

/**
 * Items grouped by folder: `roots` the top folders (subfolders nested, by name), each with its items in the order
 * given; `loose` the items in no folder. A ref without `ids` (an older server) nests by name.
 */
export function groupByFolder<T>(items: T[], ref: (t: T) => FolderRef | null | undefined): { roots: FolderBranch<T>[]; loose: T[] } {
  const roots: FolderBranch<T>[] = [];
  const loose: T[] = [];
  const nodes = new Map<string, FolderBranch<T>>();
  for (const t of items) {
    const f = ref(t);
    if (!f?.path?.length) {
      loose.push(t);
      continue;
    }
    const ids = refChain(f);
    let level = roots;
    let node: FolderBranch<T> | undefined;
    ids.forEach((id, i) => {
      node = nodes.get(id);
      if (!node) {
        node = { id, name: f.path[i], items: [], children: [] };
        nodes.set(id, node);
        level.push(node);
      }
      level = node.children;
    });
    node!.items.push(t);
  }
  const sort = (l: FolderBranch<T>[]) => {
    l.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    l.forEach((n) => sort(n.children));
  };
  sort(roots);
  return { roots, loose };
}

/** Everything inside a folder, its subfolders' too. */
export const branchCount = <T>(n: FolderBranch<T>): number => n.items.length + n.children.reduce((s, c) => s + branchCount(c), 0);

/** The folder ids that hold `ref` (top first): opened when its thread is the current one. */
export const refChain = (ref: FolderRef | null | undefined): string[] =>
  !ref?.path?.length ? [] : ref.ids?.length === ref.path.length ? ref.ids : ref.path.map((_, i) => (i === ref.path.length - 1 ? ref.id : `path:${ref.path.slice(0, i + 1).join("/")}`));
