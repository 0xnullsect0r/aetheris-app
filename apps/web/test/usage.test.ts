// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { barParts, moveItem, pct, priorityQuestionDue, projectKey, resetsText, shownUsage, toggleItem, usageSummary, type Usage } from "@/lib/usage";
import { tickPeriod } from "@/lib/quiet";

const U: Usage = { enabled: true, known: true, level: "yellow", used: 58.4, budget: 51, resets_at: Date.UTC(2026, 11, 20, 15, 0) / 1000, max_running: 3, queued: 1, priority_chosen: false };

describe("usage", () => {
  it("shows nothing for old servers or an off governor", () => {
    expect(shownUsage(undefined)).toBeNull();
    expect(shownUsage({ ...U, enabled: false })).toBeNull();
    expect(shownUsage(U)).toBe(U);
  });
  it("formats percents, bar and reset", () => {
    expect(pct(58.4)).toBe("58%");
    expect(pct(null)).toBe("–%");
    expect(barParts({ used: 130, budget: -4 })).toEqual({ fill: 100, pace: 0 });
    expect(barParts({ used: null, budget: null })).toEqual({ fill: 0, pace: null });
    expect(resetsText(U.resets_at, "en-US", "America/Los_Angeles")).toBe("Sun 7:00 AM");
    expect(resetsText(null)).toBe("");
    expect(usageSummary(U, "en-US", "America/Los_Angeles")).toBe("58% of the week · resets Sun 7:00 AM · up to 3 agents · 1 queued");
    expect(usageSummary({ ...U, known: false, used: null, resets_at: null, max_running: 1, queued: 0 })).toBe("Week usage unknown · up to 1 agent");
  });
  it("orders priorities", () => {
    expect(toggleItem(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(toggleItem(["a", "b", "c"], "b")).toEqual(["a", "c"]);
    expect(moveItem(["a", "b", "c"], "c", -1)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b"], "a", -1)).toEqual(["a", "b"]);
    expect(projectKey("project:lapboard")).toBe("lapboard");
  });
  it("asks the first-run priority question once, unless snoozed", () => {
    expect(priorityQuestionDue(U, 0)).toBe(true);
    expect(priorityQuestionDue({ ...U, priority_chosen: true }, 0)).toBe(false);
    expect(priorityQuestionDue({ ...U, priority_chosen: undefined }, 0)).toBe(false);
    expect(priorityQuestionDue(U, Date.now() + 1000)).toBe(false);
    expect(priorityQuestionDue(null, 0)).toBe(false);
  });
});

describe("quiet", () => {
  it("slows tickers while idle and stops them while hidden", () => {
    expect(tickPeriod(200, "awake")).toBe(200);
    expect(tickPeriod(200, "idle")).toBe(1000);
    expect(tickPeriod(5000, "idle")).toBe(5000);
    expect(tickPeriod(200, "hidden")).toBe(0);
  });
});
