// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
/** A project's run state (lib/run-state.ts): the thread list's `run` field and the stream's `run_state` event. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseRun, RUN_STATES, runFromEvent, runTone, withRun, type RunState } from "@/lib/run-state";
import { apply, emptyThread, isInternal, type AeEvent } from "@/lib/timeline";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { StatusTag } from "@/components/chat/StatusTag";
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

describe("StatusTag (a project's one status)", () => {
  const html = (t: Record<string, unknown>, withDetail = false) => renderToStaticMarkup(createElement(StatusTag, { t, withDetail }));
  it("renders one tag: label, tone, and the detail as tooltip", () => {
    const h = html({ worker: { state: "idle" }, run: { state: "budget", reason: "Weekly Claude budget is at pace.", at: 1 } });
    expect(h.match(/class="status-tag"/g)).toHaveLength(1);
    expect(h).toContain('data-tone="warn"');
    expect(h).toContain('title="Weekly Claude budget is at pace."');
    expect(h).toContain("blocked · budget");
    expect(h).not.toMatch(/>idle</);
  });
  it("a running worker and a running run state make one 'working' tag, not two", () => {
    const h = html({ worker: { state: "running", activity: "`Bash` pnpm test" }, run: { state: "running", reason: "", at: 1 } });
    expect(h.match(/class="status-tag"/g)).toHaveLength(1);
    expect(h).toContain(">working<");
    expect(h).not.toContain(">running<");
  });
  it("shows the detail beside it in headers", () => {
    expect(html({ worker: { state: "suspended" } }, true)).toContain('class="status-tag__detail"');
  });
  it("turns a resting idle into an alert", () => {
    const h = html({ worker: { state: "idle" } });
    expect(h).toContain('data-tone="danger"');
    expect(h).toContain("alert · idle");
  });
});

describe("the desktop palette's project rows", () => {
  const item = (status?: Record<string, unknown>): PaletteItem => ({ id: "t:project:lapboard", group: "Threads", label: "lapboard", status, run: () => {} });
  it("carry the one status tag", () => {
    const h = renderToStaticMarkup(createElement(Palette, { items: [item({ run: { state: "compute", reason: "No headroom.", at: 1 } })], placeholder: "Jump", onClose: () => {} }));
    expect(h).toContain('data-status="blocked"');
    expect(h).toContain("blocked · no compute");
    expect(h).not.toContain("dk-dot");
  });
});

describe("no second status indicator", () => {
  it("no component renders the old run chip or a worker-state badge beside a project's tag", () => {
    const dir = path.join(__dirname, "../components");
    const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".tsx"));
    for (const f of files) {
      const src = readFileSync(path.join(dir, f), "utf8");
      expect(src, f).not.toMatch(/RunChip|run-chip/);
      for (const line of src.split("\n").filter((l) => l.includes("<StatusTag"))) expect(line, f).not.toMatch(/className="state"|stateWord\(|dk-dot/);
    }
  });
});
