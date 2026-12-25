// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Sidebar folders seeded from the old groups (docs/guests.md, "Sidebar folders"). The groups→grants migration (schema
 * 8) dropped `groups`/`group_agents`; the copy made before it (DATA_DIR/backups/aetheris-v7-*.db, or any backup that
 * still has those tables) holds them. Groups become folders (id, name, parent) and their agents the folders' agents;
 * an agent in several groups goes in the deepest (ties: the first by group id). Does nothing when the folders already
 * have rows, there is no backup, or a backup can't be read.
 */
export function seedFolders(d: DatabaseSync, backupDir?: string | null): { from: string | null; folders: number; agents: number } {
  const none = { from: null, folders: 0, agents: 0 };
  if ((d.prepare("SELECT COUNT(*) AS n FROM folders").get() as { n: number }).n > 0) return none;
  for (const file of backups(backupDir)) {
    let src: DatabaseSync | null = null;
    try {
      src = new DatabaseSync(file, { readOnly: true });
      const old = readGroups(src);
      if (!old) continue;
      return { from: file, ...copy(d, old) };
    } catch {
      // an unreadable or half-written backup: try the next one
    } finally {
      src?.close();
    }
  }
  return none;
}

interface OldGroups { groups: { id: string; name: string; parent_id: string | null }[]; agents: { group_id: string; project: string }[] }

/** The backups, newest first (by the time in the name, else the file's): `aetheris-v<schema>-<ms>.db`. */
function backups(dir?: string | null): string[] {
  if (!dir || !existsSync(dir)) return [];
  const t = (f: string) => Number(/-(\d+)\.db$/.exec(f)?.[1] ?? 0) || statSync(path.join(dir, f)).mtimeMs;
  return readdirSync(dir).filter((f) => f.endsWith(".db")).sort((a, b) => t(b) - t(a)).map((f) => path.join(dir, f));
}

function readGroups(src: DatabaseSync): OldGroups | null {
  const tables = new Set((src.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));
  if (!tables.has("groups") || !tables.has("group_agents")) return null;
  const cols = new Set((src.prepare("PRAGMA table_info(groups)").all() as { name: string }[]).map((r) => r.name));
  const groups = (src.prepare(`SELECT id, name, ${cols.has("parent_id") ? "parent_id" : "NULL AS parent_id"} FROM groups ORDER BY id`).all() as OldGroups["groups"]).map((g) => ({ ...g }));
  if (!groups.length) return null;
  const agents = (src.prepare("SELECT group_id, project FROM group_agents ORDER BY group_id, project").all() as OldGroups["agents"]).map((a) => ({ ...a }));
  return { groups, agents };
}

function copy(d: DatabaseSync, old: OldGroups): { folders: number; agents: number } {
  const ids = new Set(old.groups.map((g) => g.id));
  const parent = new Map(old.groups.map((g) => [g.id, g.parent_id && ids.has(g.parent_id) && g.parent_id !== g.id ? g.parent_id : null]));
  const depth = (id: string) => {
    let n = 0;
    for (let p = parent.get(id), seen = new Set([id]); p && !seen.has(p); p = parent.get(p)) { seen.add(p); n++; }
    return n;
  };
  const t = Math.floor(Date.now() / 1000);
  // parents first, so the parent_id reference is there when a row goes in
  const ordered = [...old.groups].sort((a, b) => depth(a.id) - depth(b.id) || a.id.localeCompare(b.id));
  ordered.forEach((g, i) => d.prepare("INSERT INTO folders (id, name, parent_id, position, created_at) VALUES (?, ?, ?, ?, ?)").run(g.id, g.name || g.id, parent.get(g.id) ?? null, i, t));
  const home = new Map<string, string>();
  for (const a of old.agents) {
    if (!ids.has(a.group_id)) continue;
    const h = home.get(a.project);
    if (!h || depth(a.group_id) > depth(h)) home.set(a.project, a.group_id);
  }
  for (const [project, gid] of home) d.prepare("INSERT INTO folder_agents (folder_id, project) VALUES (?, ?)").run(gid, project);
  return { folders: ordered.length, agents: home.size };
}
