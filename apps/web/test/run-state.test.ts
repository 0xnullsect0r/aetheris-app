// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
/** A project's run state (lib/run-state.ts): the thread list's `run` field and the stream's `run_state` event. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseRun, RUN_STATES, runFromEvent, runTone, withRun, type RunState } from "@/lib/run-state";
import { apply, emptyThread, isInternal, type AeEvent } from "@/lib/timeline";
import { RunChip } from "@/components/chat/RunChip";
import { Palette, type PaletteItem } from "@/components/desktop/Palette";

describe("parseRun", () => {
  it("reads every state", () => {
    for (const state of RUN_STATES) expect(parseRun({ state, reason: " Why. ", at: 1767000000 })).toEqual({ state, reason: "Why.", at: 1767000000 });
  });
  it("is null when absent (an older backend), malformed or an unknown state", () => {
    for (const x of [undefined, null, "running", 3, {}, { state: "sleeping", reason: "x", at: 1 }, { state: 1 }]) expect(parseRun(x)).toBeNull();
  });
  it("tolerates a missing reason or time", () => {
    expect(parseRun({ state: "held" })).toEqual({ state: "held", reason: "", at: 0 });
  });
  it("colours by state", () => {
    expect([runTone("running"), runTone("starting"), runTone("compute"), runTone("budget"), runTone("paused"), runTone("held"), runTone("archived"), runTone("violation")])
      .toEqual(["ok", "info", "warn", "warn", "idle", "idle", "muted", "danger"]);
  });
});

describe("run_state events", () => {
  const ev: AeEvent = { id: 901, ts: 1767000100, thread: "project:lapboard", kind: "run_state", data: { project: "lapboard", state: "compute", reason: "The desktop has no headroom.", at: 1767000100 } } as AeEvent;
  it("parse into the project and its run state", () => {
    expect(runFromEvent(ev)).toEqual({ project: "lapboard", run: { state: "compute", reason: "The desktop has no headroom.", at: 1767000100 } });
    expect(runFromEvent({ ...ev, data: { ...ev.data, project: undefined } })?.project).toBe("lapboard");
    expect(runFromEvent({ ...ev, kind: "notice" })).toBeNull();
    expect(runFromEvent({ ...ev, data: { project: "lapboard", state: "nope" } })).toBeNull();
  });
  it("are internal: never a chat item", () => {
    expect(isInternal(ev)).toBe(true);
    expect(apply(emptyThread(), ev).items).toHaveLength(0);
  });
  it("update that project's thread in the list, and only it", () => {
    const run0: RunState = { state: "running", reason: "Working.", at: 1767000000 };
    const list = [
      { id: "main", kind: "main" },
      { id: "project:lapboard", kind: "project", project: "lapboard", run: run0 },
      { id: "project:enclave", kind: "project", project: "enclave" },
    ];
    const r = runFromEvent(ev)!;
    const out = withRun(list, r.project, r.run)!;
    expect(out[1].run).toEqual(r.run);
    expect(out[0]).toBe(list[0]);
    expect(out[2]).toBe(list[2]);
    expect(withRun(out, r.project, r.run)).toBe(out);
    // an older event doesn't overwrite a newer list value
    expect(withRun(out, "lapboard", { ...run0, at: 1 })).toBe(out);
    expect(withRun(list, "unknown", r.run)).toBe(list);
    expect(withRun(null, "x", r.run)).toBeNull();
  });
});

describe("RunChip", () => {
  it("renders the state with the reason as tooltip", () => {
    const html = renderToStaticMarkup(createElement(RunChip, { run: { state: "budget", reason: "Weekly Claude budget is at pace.", at: 1 } }));
    expect(html).toContain('data-tone="warn"');
    expect(html).toContain('title="Weekly Claude budget is at pace."');
    expect(html).toContain("budget");
  });
  it("renders nothing without a run field", () => {
    expect(renderToStaticMarkup(createElement(RunChip, { run: undefined }))).toBe("");
  });
});

describe("the desktop palette's project rows", () => {
  const item = (runState?: unknown): PaletteItem => ({ id: "t:project:lapboard", group: "Threads", label: "lapboard", dot: "idle", runState, run: () => {} });
  it("carry the run-state chip", () => {
    const html = renderToStaticMarkup(createElement(Palette, { items: [item({ state: "compute", reason: "No headroom.", at: 1 })], placeholder: "Jump", onClose: () => {} }));
    expect(html).toContain('data-run="compute"');
    expect(html).toContain("no compute");
  });
  it("show no chip without a run field", () => {
    const html = renderToStaticMarkup(createElement(Palette, { items: [item()], placeholder: "Jump", onClose: () => {} }));
    expect(html).toContain("lapboard");
    expect(html).not.toContain("run-chip");
  });
});
