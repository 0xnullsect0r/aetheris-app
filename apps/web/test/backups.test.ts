// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pruneBackups } from "@/lib/backups";

const dirWith = (names: string[]) => {
  const d = mkdtempSync(path.join(tmpdir(), "ae-backups-"));
  for (const n of names) writeFileSync(path.join(d, n), "x");
  return d;
};

describe("pruneBackups", () => {
  it("keeps the newest copies and the newest one from before schema 8", () => {
    const d = dirWith([
      "aetheris-v6-100.db", "aetheris-v6-100.db-wal", "aetheris-v6-100.db-shm", "aetheris-v7-200.db", "aetheris-v7-200.db-wal", "aetheris-v8-300.db", "aetheris-v9-400.db",
      "aetheris-v10-500.db", "aetheris-v11-600.db", "aetheris-v12-700.db", "notes.txt",
    ]);
    expect(pruneBackups(d, 3).sort()).toEqual(["aetheris-v6-100.db", "aetheris-v8-300.db", "aetheris-v9-400.db"]);
    expect(readdirSync(d).sort()).toEqual(["aetheris-v10-500.db", "aetheris-v11-600.db", "aetheris-v12-700.db", "aetheris-v7-200.db", "aetheris-v7-200.db-wal", "notes.txt"]);
  });

  it("does nothing with few copies or no folder", () => {
    const d = dirWith(["aetheris-v9-1.db", "aetheris-v10-2.db"]);
    expect(pruneBackups(d)).toEqual([]);
    expect(pruneBackups(path.join(d, "missing"))).toEqual([]);
  });
});
