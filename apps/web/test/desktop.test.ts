// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { fuzzy, rank } from "@/lib/fuzzy";
import { clampPanel, groupRepeats, itemKeyForEvent, PANEL, searchMessages, snippetAround, systemPreview } from "@/lib/workspace";
import { freshCursor, historyDown, historyUp, pushHistory, readHistory } from "@/lib/history";
import { completeSlash, parseSlash, SLASH_COMMANDS, slashMenu } from "@/lib/slash";
import { apply, emptyThread, type AeEvent, type ToolStep } from "@/lib/timeline";
import { editDiff, findStep, openQuestions, outputPreview, resultSummary, threadImages, toolTitle, turnFlow, workerCounts } from "@/lib/workspace";

describe("fuzzy", () => {
  it("matches subsequences case-insensitively and returns indices", () => {
    expect(fuzzy("lpb", "lapboard")?.indices).toEqual([0, 2, 3]);
    expect(fuzzy("LAP", "lapboard")?.indices).toEqual([0, 1, 2]);
    expect(fuzzy("xyz", "lapboard")).toBeNull();
    expect(fuzzy("", "anything")).toEqual({ score: 0, indices: [] });
  });

  it("ranks prefixes and word starts above scattered hits", () => {
    const items = ["infra", "aetheris-app", "route-planner", "Interrupt the worker", "Toggle inspector"];
    expect(rank(items, "app", (x) => x)[0].item).toBe("aetheris-app");
    expect(rank(items, "rp", (x) => x)[0].item).toBe("route-planner");
    expect(rank(items, "in", (x) => x).map((r) => r.item).slice(0, 2)).toEqual(["infra", "Interrupt the worker"]);
  });

  it("falls back when preferring a word start would strand the rest of the query", () => {
    expect(fuzzy("bdx", "abcdx-bd")).not.toBeNull();
  });

  it("keeps the input order for ties", () => {
    expect(rank(["b", "a", "c"], "", (x) => x).map((r) => r.item)).toEqual(["b", "a", "c"]);
  });
});

describe("slash commands", () => {
  it("parses known commands with their argument", () => {
    expect(parseSlash("/pause")).toEqual({ kind: "command", name: "pause", arg: "" });
    expect(parseSlash("  /ask  is the build green?  ")).toEqual({ kind: "command", name: "ask", arg: "is the build green?" });
    expect(parseSlash("/Interrupt")).toEqual({ kind: "command", name: "interrupt", arg: "" });
  });

  it("treats paths, plain text and // as text", () => {
    expect(parseSlash("/home/ari/x is broken")).toEqual({ kind: "text", text: "/home/ari/x is broken" });
    expect(parseSlash("hello /pause")).toEqual({ kind: "text", text: "hello /pause" });
    expect(parseSlash("//compact now")).toEqual({ kind: "text", text: "/compact now" });
  });

  it("reports unknown commands and project-only commands outside projects", () => {
    expect(parseSlash("/compact")).toEqual({ kind: "unknown", name: "compact" });
    expect(parseSlash("/pause", false)).toEqual({ kind: "unknown", name: "pause" });
    expect(parseSlash("/help", false)).toEqual({ kind: "command", name: "help", arg: "" });
  });

  it("offers a menu while typing the name: prefix hits first", () => {
    expect(slashMenu("/", true).length).toBe(SLASH_COMMANDS.length);
    expect(slashMenu("/pa", true).map((c) => c.name)).toEqual(["pause"]);
    expect(slashMenu("/arc", true).map((c) => c.name)).toEqual(["archive", "unarchive"]);
    expect(slashMenu("/", false).map((c) => c.name)).toEqual(["clear-draft", "help"]);
    expect(slashMenu("/ask ", true)).toEqual([]);
    expect(slashMenu("//", true)).toEqual([]);
    expect(slashMenu("hi", true)).toEqual([]);
    expect(completeSlash(SLASH_COMMANDS.find((c) => c.name === "ask")!)).toBe("/ask ");
    expect(completeSlash(SLASH_COMMANDS.find((c) => c.name === "pause")!)).toBe("/pause");
  });
});

describe("prompt history", () => {
  it("skips blanks and immediate repeats and keeps the newest", () => {
    let h: string[] = [];
    for (const t of ["a", "a", " ", "b", "a"]) h = pushHistory(h, t);
    expect(h).toEqual(["a", "b", "a"]);
    expect(pushHistory(["1", "2", "3"], "4", 3)).toEqual(["2", "3", "4"]);
  });

  it("walks up to the oldest and back down to the saved draft", () => {
    const e = ["first", "second"];
    const u1 = historyUp(e, freshCursor(), "my draft")!;
    expect(u1.text).toBe("second");
    const u2 = historyUp(e, u1.cursor, u1.text)!;
    expect(u2.text).toBe("first");
    expect(historyUp(e, u2.cursor, u2.text)).toBeNull();
    const d1 = historyDown(e, u2.cursor)!;
    expect(d1.text).toBe("second");
    const d2 = historyDown(e, d1.cursor)!;
    expect(d2.text).toBe("my draft");
    expect(d2.cursor.index).toBeNull();
    expect(historyDown(e, d2.cursor)).toBeNull();
    expect(historyUp([], freshCursor(), "")).toBeNull();
  });

  it("reads stored history defensively", () => {
    expect(readHistory(null)).toEqual([]);
    expect(readHistory("{bad")).toEqual([]);
    expect(readHistory(JSON.stringify(["a", 2, "b"]))).toEqual(["a", "b"]);
  });
});

const tool = (name: string, input: Record<string, unknown>, extra: Partial<ToolStep> = {}): ToolStep => ({ type: "tool", callId: "c", name, kind: name === "Bash" ? "bash" : "tool", summary: "", input, parent: null, ts: 0, ...extra });

describe("workspace view", () => {
  it("titles tools the way Claude Code does", () => {
    expect(toolTitle(tool("Bash", { command: "git status\ngit log" }))).toEqual({ name: "Bash", arg: "git status" });
    expect(toolTitle(tool("Read", { file_path: "src/a.ts" }))).toEqual({ name: "Read", arg: "src/a.ts" });
    expect(toolTitle(tool("Edit", { file_path: "src/a.ts" }))).toEqual({ name: "Update", arg: "src/a.ts" });
    expect(toolTitle(tool("Grep", { pattern: "TODO", path: "lib" }))).toEqual({ name: "Search", arg: 'pattern: "TODO", path: "lib"' });
    expect(toolTitle(tool("Task", { description: "Review the diff" }))).toEqual({ name: "Task", arg: "Review the diff" });
    expect(toolTitle(tool("mcp__aetheris__ask_human", { question: "?" }, { summary: "asks Ari" }))).toEqual({ name: "aetheris - ask_human", arg: "asks Ari" });
    expect(toolTitle(tool("workers", { action: "list" }, { summary: "workers list" }))).toEqual({ name: "workers", arg: "workers list" });
  });

  it("previews the first lines of an output", () => {
    expect(outputPreview("a\nb\nc\nd\ne\nf\n\n", 4)).toEqual({ lines: ["a", "b", "c", "d"], more: 2 });
    expect(outputPreview("one")).toEqual({ lines: ["one"], more: 0 });
    expect(outputPreview("")).toEqual({ lines: [], more: 0 });
  });

  it("turns an Edit into a diff and a summary line", () => {
    const e = tool("Edit", { file_path: "a.ts", old_string: "x = 1", new_string: "x = 2\ny = 3" }, { result: { output: "ok", isError: false, truncated: false, attachments: [] } });
    expect(editDiff(e)).toEqual([{ sign: "-", text: "x = 1" }, { sign: "+", text: "x = 2" }, { sign: "+", text: "y = 3" }]);
    expect(resultSummary(e)).toBe("Updated with 2 additions and 1 removal");
    expect(resultSummary(tool("Read", {}, { result: { output: "1\n2\n3\n", isError: false, truncated: false, attachments: [] } }))).toBe("Read 3 lines");
    expect(resultSummary(tool("Bash", {}, { result: { output: "x", isError: false, truncated: false, attachments: [] } }))).toBeNull();
  });

  const ev = (kind: string, data: Record<string, unknown>, ts: number, id: number, turn?: string): AeEvent => ({ id, ts, thread: "p", kind, turn, data });

  it("orders a turn's steps and messages by time, nesting sub-agent calls", () => {
    let s = emptyThread();
    const img = { id: "att_1", name: "s.png", mime: "image/png", size: 1, width: null, height: null };
    for (const e of [
      ev("turn_start", {}, 1, 1, "t"),
      ev("thinking", { text: "hmm", seconds: 1 }, 2, 2, "t"),
      ev("message", { role: "assistant", text: "On it" }, 3, 3, "t"),
      ev("tool_call", { call_id: "a", name: "Task", kind: "agent", input: { description: "sub" } }, 4, 4, "t"),
      ev("tool_call", { call_id: "b", name: "Read", kind: "tool", input: { file_path: "x" }, parent: "a" }, 5, 5, "t"),
      ev("tool_result", { call_id: "b", output: "1\n2", attachments: [img] }, 6, 6, "t"),
      ev("message", { role: "assistant", text: "Done" }, 7, 7, "t"),
      ev("question", { qid: "q1", question: "Ok?", options: ["Yes"] }, 8, 8),
    ]) s = apply(s, e);
    const it = s.items.find((x) => x.type === "turn");
    if (it?.type !== "turn") throw new Error("no turn");
    const flow = turnFlow(it.turn, it.messages);
    expect(flow.map((f) => (f.type === "message" ? f.message.text : f.step.type))).toEqual(["thinking", "On it", "tool", "Done"]);
    const task = flow[2];
    expect(task.type === "step" && task.children.length).toBe(1);
    expect(findStep(s.items, "b")?.step.name).toBe("Read");
    expect(findStep(s.items, "zzz")).toBeNull();
    expect(threadImages(s.items).map((x) => x.attachment.id)).toEqual(["att_1"]);
    expect(openQuestions(s.items).map((q) => q.qid)).toEqual(["q1"]);
  });

  it("orders same-timestamp entries as thinking, text, then tool calls", () => {
    let s = emptyThread();
    for (const e of [
      ev("turn_start", {}, 1, 1, "t"),
      ev("tool_call", { call_id: "a", name: "Read", kind: "tool", input: {} }, 2, 2, "t"),
      ev("message", { role: "assistant", text: "Looking" }, 2, 3, "t"),
      ev("thinking", { text: "hmm", seconds: 1 }, 2, 4, "t"),
    ]) s = apply(s, e);
    const it = s.items.find((x) => x.type === "turn");
    if (it?.type !== "turn") throw new Error("no turn");
    expect(turnFlow(it.turn, it.messages).map((f) => (f.type === "message" ? "text" : f.step.type))).toEqual(["thinking", "text", "tool"]);
  });

  it("counts workers by state, leaving archived projects out", () => {
    const c = workerCounts([
      { kind: "main", worker: null, pending_questions: 3 },
      { kind: "project", worker: { state: "running" }, pending_questions: 1 },
      { kind: "project", worker: { state: "background" } },
      { kind: "project", worker: { state: "idle" } },
      { kind: "project", worker: { state: "suspended" }, pending_questions: 1 },
      { kind: "project", archived: true, worker: { state: "running" } },
    ]);
    expect(c).toEqual({ running: 1, background: 1, idle: 1, other: 1, questions: 2 });
  });
});

describe("systemPreview", () => {
  it("prefers the first bullet over the brain's instructions", () => {
    const t = "(system: worker events, not a message from Ari.) You just checked on the workers and found:\n\n- the Blindspot thread's agent sent a MILESTONE: v0.1.9 is out\n- another";
    expect(systemPreview(t)).toBe("the Blindspot thread's agent sent a MILESTONE: v0.1.9 is out");
  });
  it("drops a leading system note and truncates", () => {
    expect(systemPreview("(system: note) Quiet period ended.")).toBe("Quiet period ended.");
    expect(systemPreview("x".repeat(200), 10)).toBe("xxxxxxxxx…");
  });
});

describe("systemPreview picks the event, not the instruction", () => {
  it("skips the brain's instructions", () => {
    const t = "(system: worker events.) Check these:\n- Project that says DONE: verify it (repo, live site, CI) before believing it.\n- the connected-riding thread's agent sent a MILESTONE: findings so far";
    expect(systemPreview(t)).toBe("the connected-riding thread's agent sent a MILESTONE: findings so far");
  });
  it("host events count as events", () => {
    expect(systemPreview("(system: x)\n- AriPC is back, but copying the standby's work back to it failed")).toBe("AriPC is back, but copying the standby's work back to it failed");
  });
});

describe("groupRepeats", () => {
  type It = { type: string; text?: string; ts: number };
  const sys = (text: string, ts: number): It => ({ type: "sys", text, ts });
  const other = (ts: number): It => ({ type: "turn", ts });
  const g = (xs: It[]) => groupRepeats(xs, (x) => (x.type === "sys" ? x.text! : null), (x) => x.ts);
  it("folds consecutive identical system messages into the latest, with a count", () => {
    const r = g([sys("a", 1), sys("a", 2), sys("a ", 3), other(4), sys("a", 5)]);
    expect(r.map((x) => [x.item.ts, x.repeat?.count ?? 1, x.repeat?.firstTs])).toEqual([[3, 3, 1], [4, 1, undefined], [5, 1, undefined]]);
  });
  it("leaves different texts alone", () => {
    expect(g([sys("a", 1), sys("b", 2)]).length).toBe(2);
  });
});

describe("searchMessages", () => {
  const msg = (key: string, text: string, ts: number, role: "user" | "assistant" | "system" = "assistant") =>
    ({ type: "message", key, message: { key, ts, role, text, source: "aetheris", attachments: [] } }) as never;
  it("finds messages across threads, newest first, skipping system inputs", () => {
    const states = {
      main: { items: [msg("a", "The Play review passed for v0.4.3", 10), msg("s", "(system:) play review", 30, "system")] },
      "project:lapboard": { items: [msg("b", "waiting on the play review again", 20, "user")] },
    };
    const r = searchMessages(states, "PLAY REVIEW");
    expect(r.map((h) => [h.thread, h.key, h.who])).toEqual([["project:lapboard", "b", "you"], ["main", "a", "Aetheris"]]);
    expect(r[1].snippet).toContain("Play review passed");
    expect(searchMessages(states, "pl")).toEqual([]);
  });
});

describe("clampPanel", () => {
  it("keeps panels within their limits and the centre at least 480 px", () => {
    expect(clampPanel("rail", 100, 1600, 384)).toBe(PANEL.rail.min);
    expect(clampPanel("rail", 900, 2560, 384)).toBe(PANEL.rail.max);
    expect(clampPanel("insp", 700, 1200, 256)).toBe(1200 - 256 - 480);
    expect(clampPanel("insp", 333.4, 1600, 256)).toBe(333);
  });
});

describe("older search hits", () => {
  it("finds the item holding an event, standalone or inside its turn", () => {
    const items = [
      { type: "message", key: "m:5", message: { id: 5 } },
      { type: "turn", key: "turn:t1", messages: [{ id: 9 }] },
    ] as never;
    expect(itemKeyForEvent(items, 5)).toBe("m:5");
    expect(itemKeyForEvent(items, 9)).toBe("turn:t1");
    expect(itemKeyForEvent(items, 7)).toBe(null);
  });
  it("snips around the match without markdown", () => {
    expect(snippetAround("Long intro text here, then **the Play review** passed.", "play review")).toBe("…ere, then the Play review passed.");
  });
});
