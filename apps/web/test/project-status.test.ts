// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { projectStatus, type StatusInput } from "@/lib/project-status";

// The same file Android's ProjectStatusTest reads: web and phone can't disagree.
const spec = JSON.parse(readFileSync(path.join(__dirname, "../../../spec/project-status-cases.json"), "utf8")) as {
  cases: { name: string; in: StatusInput; kind: string; label: string; detail?: string }[];
};

describe("projectStatus (spec/project-status-cases.json)", () => {
  for (const c of spec.cases) {
    it(c.name, () => {
      const s = projectStatus(c.in);
      expect(s.kind).toBe(c.kind);
      expect(s.label).toBe(c.label);
      if (c.detail !== undefined) expect(s.detail).toBe(c.detail);
    });
  }
  it("never shows a resting idle, suspended or waiting state", () => {
    for (const ws of ["idle", "suspended", "background", "stopped", "exited", "new", undefined]) {
      const s = projectStatus({ worker: ws ? { state: ws } : null });
      expect(["alert", "working", "restarting", "between", "blocked", "archived"]).toContain(s.kind);
      expect(s.label).not.toMatch(/^(idle|suspended|waiting)$/);
    }
  });
});

describe("statusCounts", () => {
  it("counts active projects by their one status, never idle or background", async () => {
    const { statusCounts } = await import("@/lib/project-status");
    const run = { state: "running", reason: "", at: 1 };
    const c = statusCounts([
      { worker: { state: "running" }, run },
      { worker: { state: "running" }, run },
      { worker: { state: "idle" }, run },
      { worker: { state: "idle" } },
      { archived: true },
    ]);
    expect(c).toEqual([
      { kind: "working", n: 2, word: "working" },
      { kind: "between", n: 1, word: "between turns" },
      { kind: "alert", n: 1, word: "alert" },
    ]);
  });
});

describe("new states (12-28)", () => {
  it("a backend 'reviewing' status is known, blue, and counted", async () => {
    const { projectStatus, statusCounts } = await import("@/lib/project-status");
    const t = { worker: { state: "idle" }, status: { kind: "reviewing", label: "reviewing", detail: "Aetheris is reviewing the result.", tone: "info", alert: false } };
    expect(projectStatus(t)).toEqual({ kind: "reviewing", label: "reviewing", detail: "Aetheris is reviewing the result.", tone: "info" });
    expect(statusCounts([t])).toEqual([{ kind: "reviewing", n: 1, word: "reviewing" }]);
  });
  it("archived projects group into Done and Saved for later when the backend says which", async () => {
    const { archivedGroups } = await import("@/lib/project-status");
    const a: { id: string; archive?: string }[] = [{ id: "a", archive: "done" }, { id: "b", archive: "later" }, { id: "c" }];
    expect(archivedGroups(a).map((g) => [g.label, g.items.map((x) => x.id)])).toEqual([["Done", ["a", "c"]], ["Saved for later", ["b"]]]);
    expect(archivedGroups<{ id: string; archive?: string }>([{ id: "x" }]).map((g) => g.label)).toEqual([null]);
    expect(archivedGroups([])).toEqual([]);
  });
});
