// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { all, now, one, run, tx } from "@/lib/db";
import type { FolderRef } from "@/lib/folder-tree";

/**
 * The owner's sidebar folders (docs/guests.md, "Sidebar folders"): named, nestable drop-downs of agents, kept in the
 * web app's database only. An agent is in at most one folder; one in none is listed as before. Managed in Settings
 * (/api/folders); each project thread in /api/a/threads carries its folder, and a guest's agents carry theirs
 * (names of the folders on the way down only).
 */
export interface Folder { id: string; name: string; parent_id: string | null; position: number; agents: string[] }
export interface FolderNode extends Folder { children: FolderNode[] }

export class FolderError extends Error {}

export function listFolders(): Folder[] {
  const agents = new Map<string, string[]>();
  for (const r of all<{ folder_id: string; project: string }>("SELECT folder_id, project FROM folder_agents ORDER BY project")) {
    agents.set(r.folder_id, [...(agents.get(r.folder_id) ?? []), r.project]);
  }
  return all<Omit<Folder, "agents">>("SELECT id, name, parent_id, position FROM folders ORDER BY position, name COLLATE NOCASE")
    .map((f) => ({ ...f, agents: agents.get(f.id) ?? [] }));
}

/** The folders as a tree (a folder whose parent is gone sits at the top). */
export function folderTree(list = listFolders()): FolderNode[] {
  const ids = new Set(list.map((f) => f.id));
  const kids = (pid: string | null, seen: Set<string>): FolderNode[] => list
    .filter((f) => (pid == null ? !f.parent_id || !ids.has(f.parent_id) : f.parent_id === pid) && !seen.has(f.id))
    .map((f) => ({ ...f, children: kids(f.id, new Set([...seen, f.id])) }));
  return kids(null, new Set());
}

/** For each agent in a folder: the folder, and the names and ids from the top folder down to it. */
export function folderRefs(list = listFolders()): Map<string, FolderRef> {
  const by = new Map(list.map((f) => [f.id, f]));
  const out = new Map<string, FolderRef>();
  for (const f of list) {
    const chain: Folder[] = [];
    for (let c: Folder | undefined = f, seen = new Set<string>(); c && !seen.has(c.id); c = c.parent_id ? by.get(c.parent_id) : undefined) {
      seen.add(c.id);
      chain.unshift(c);
    }
    for (const p of f.agents) out.set(p, { id: f.id, path: chain.map((c) => c.name), ids: chain.map((c) => c.id) });
  }
  return out;
}

const tidy = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, 60);
const exists = (id: string) => !!one("SELECT 1 AS x FROM folders WHERE id = ?", id);
const must = (id: string) => {
  if (!exists(id)) throw new FolderError("No such folder.");
};

export function createFolder(name: string, parent: string | null = null): string {
  const n = tidy(name);
  if (!n) throw new FolderError("A folder needs a name.");
  if (parent) must(parent);
  const base = n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "folder";
  let id = base;
  for (let i = 2; exists(id); i++) id = `${base}-${i}`;
  const pos = one<{ p: number | null }>("SELECT MAX(position) AS p FROM folders")?.p ?? -1;
  run("INSERT INTO folders (id, name, parent_id, position, created_at) VALUES (?, ?, ?, ?, ?)", id, n, parent, pos + 1, now());
  return id;
}

export function renameFolder(id: string, name: string) {
  must(id);
  const n = tidy(name);
  if (!n) throw new FolderError("A folder needs a name.");
  run("UPDATE folders SET name = ? WHERE id = ?", n, id);
}

/** Puts a folder inside another (or at the top: null). Never inside itself or one of its own subfolders. */
export function moveFolder(id: string, parent: string | null) {
  must(id);
  if (parent) {
    must(parent);
    for (let p: string | null = parent; p; p = one<{ parent_id: string | null }>("SELECT parent_id FROM folders WHERE id = ?", p)?.parent_id ?? null) {
      if (p === id) throw new FolderError("A folder can't go inside itself.");
    }
  }
  run("UPDATE folders SET parent_id = ? WHERE id = ?", parent, id);
}

/** Deletes a folder: its subfolders move up to its parent, its agents leave folders (they show at the top level). */
export function deleteFolder(id: string) {
  must(id);
  tx(() => {
    const parent = one<{ parent_id: string | null }>("SELECT parent_id FROM folders WHERE id = ?", id)?.parent_id ?? null;
    run("UPDATE folders SET parent_id = ? WHERE parent_id = ?", parent, id);
    run("DELETE FROM folder_agents WHERE folder_id = ?", id);
    run("DELETE FROM folders WHERE id = ?", id);
  });
}

/** Puts an agent in a folder, out of the one it was in; `folder` null takes it out of folders. */
export function assignAgent(project: string, folder: string | null) {
  if (folder) must(folder);
  tx(() => {
    run("DELETE FROM folder_agents WHERE project = ?", project);
    if (folder) run("INSERT INTO folder_agents (folder_id, project) VALUES (?, ?)", folder, project);
  });
}
