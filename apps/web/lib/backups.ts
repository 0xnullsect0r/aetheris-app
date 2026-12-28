// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";

const NAME = /^aetheris-v(\d+)-(\d+)\.db$/;

/**
 * Drops old pre-migration copies (`aetheris-v<schema>-<ms>.db`, lib/db.ts migrate): keeps the newest `keep`, and the
 * newest copy from before schema 8 (it still holds the old groups lib/folder-seed.ts seeds the sidebar folders from).
 * A copy's SQLite side files (-wal, -shm) go with it; other files in the folder are never touched. Returns the removed files.
 */
export function pruneBackups(dir: string, keep = 5): string[] {
  let files: { f: string; v: number; t: number }[];
  try {
    files = readdirSync(dir).flatMap((f) => {
      const m = NAME.exec(f);
      return m ? [{ f, v: Number(m[1]), t: Number(m[2]) }] : [];
    });
  } catch {
    return [];
  }
  files.sort((a, b) => b.t - a.t);
  const kept = new Set(files.slice(0, keep).map((x) => x.f));
  const groups = files.find((x) => x.v < 8);
  if (groups) kept.add(groups.f);
  const gone: string[] = [];
  for (const x of files) {
    if (kept.has(x.f)) continue;
    try {
      for (const ext of ["", "-wal", "-shm"]) rmSync(path.join(dir, x.f + ext), { force: true });
      gone.push(x.f);
    } catch {
      /* in use or read-only: try again next migration */
    }
  }
  return gone;
}
