// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { backgroundFooter, backgroundLine, badgeState, isWorking, needsLiveRow, normalizeState, rowLine } from "@/lib/worker-status";

const NOW = 1_765_600_000;

describe("worker state", () => {
  it("keeps known states and reads unknown ones as idle", () => {
    for (const s of ["running", "background", "idle", "suspended", "exited", "stopped", "new"]) expect(normalizeState(s)).toBe(s);
    expect(normalizeState("hibernating")).toBe("idle");
    expect(normalizeState(undefined)).toBeNull();
    expect(normalizeState("")).toBeNull();
  });

  it("counts running and background as working", () => {
    expect(isWorking("running")).toBe(true);
    expect(isWorking("background")).toBe(true);
    expect(isWorking("idle")).toBe(false);
    expect(isWorking("mystery")).toBe(false);
  });

  it("says what a background worker waits on", () => {
    const w = { state: "background", activity: "Waiting on cargo test, gh run watch", background: { jobs: 2, waiting_on: ["cargo test", "gh run watch", "sleep 60", "extra"] }, last_activity: NOW - 30 };
    expect(backgroundLine(w, NOW)).toBe("Waiting on cargo test, gh run watch, sleep 60");
    expect(backgroundFooter(w, NOW)).toBe("Waiting on background work: cargo test, gh run watch, sleep 60");
    expect(rowLine(w, NOW)).toBe("In background · waiting on cargo test, gh run watch, sleep 60");
  });

  it("falls back to the activity line, then jobs, then last activity", () => {
    expect(backgroundLine({ state: "background", activity: "Active 1 min ago", background: { jobs: 0, waiting_on: [] } }, NOW)).toBe("Active 1 min ago");
    expect(backgroundLine({ state: "background", background: { jobs: 1, waiting_on: [] } }, NOW)).toBe("Waiting on 1 background job");
    expect(backgroundLine({ state: "background", last_activity: NOW - 130 }, NOW)).toBe("Active 2 min ago");
    expect(backgroundLine({ state: "background", last_activity: NOW - 10 }, NOW)).toBe("Active just now");
    expect(backgroundFooter({ state: "background", activity: "Active 1 min ago" }, NOW)).toBe("Active 1 min ago");
    expect(rowLine({ state: "background", activity: "Active 1 min ago" }, NOW)).toBe("In background · active 1 min ago");
  });

  it("gives running rows their activity and quiet states none", () => {
    expect(rowLine({ state: "running", activity: "9 steps this turn: `Bash` pnpm test" }, NOW)).toBe("9 steps this turn: Bash pnpm test");
    expect(rowLine({ state: "running", activity: "" }, NOW)).toBe("Working");
    expect(rowLine({ state: "idle" }, NOW)).toBeNull();
    expect(rowLine({ state: "weird" }, NOW)).toBeNull();
  });

  it("puts archived and paused before the worker's own state", () => {
    expect(badgeState({ archived: true, paused: true, worker: { state: "running" } })).toBe("archived");
    expect(badgeState({ paused: true, worker: { state: "background" } })).toBe("paused");
    expect(badgeState({ worker: { state: "background" } })).toBe("background");
    expect(badgeState({ worker: { state: "zzz" } })).toBe("idle");
    expect(badgeState({ worker: null })).toBeNull();
  });

  it("shows the live working row only when running without an open turn", () => {
    expect(needsLiveRow({ state: "running" }, false)).toBe(true);
    expect(needsLiveRow({ state: "running" }, true)).toBe(false);
    expect(needsLiveRow({ state: "background" }, false)).toBe(false);
    expect(needsLiveRow(null, false)).toBe(false);
  });
});
