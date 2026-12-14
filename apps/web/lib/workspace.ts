// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * The desktop workspace's view of a thread, the way Claude Code's terminal prints it:
 * "⏺ Bash(git status)" with "⎿" output previews, Read/Update/Write with paths, sub-agents nested,
 * assistant text in between in time order. Plus the status bar's counts and the inspector's image
 * gallery. Pure: lib/timeline.ts holds the state, this only reads it.
 */

import { nestSteps, toolLine, type Attachment, type Item, type Message, type Step, type ToolStep, type Turn } from "@/lib/timeline";
import { normalizeState } from "@/lib/worker-status";

const str = (v: unknown) => (typeof v === "string" ? v : "");
const firstLine = (s: string, max = 160) => {
  const l = s.split("\n")[0];
  return l.length > max ? `${l.slice(0, max - 1)}…` : l;
};

/** "Bash" + "git status", "Read" + "src/a.ts", "Update" + "src/a.ts", … */
export function toolTitle(s: ToolStep): { name: string; arg: string } {
  const i = (s.input ?? {}) as Record<string, unknown>;
  const path = str(i.file_path) || str(i.notebook_path) || str(i.path);
  if (s.kind === "bash" || s.name === "Bash") return { name: "Bash", arg: firstLine(str(i.command) || s.summary) };
  switch (s.name) {
    case "Read":
      return { name: "Read", arg: path || s.summary };
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return { name: "Update", arg: path || s.summary };
    case "Write":
      return { name: "Write", arg: path || s.summary };
    case "Grep": {
      const p = str(i.pattern);
      const where = str(i.path) || str(i.glob);
      return { name: "Search", arg: p ? `pattern: "${p}"${where ? `, path: "${where}"` : ""}` : s.summary };
    }
    case "Glob":
      return { name: "Search", arg: str(i.pattern) ? `pattern: "${str(i.pattern)}"` : s.summary };
    case "Task":
    case "Agent":
      return { name: "Task", arg: firstLine(str(i.description) || str(i.prompt) || s.summary) };
    case "WebFetch":
      return { name: "Fetch", arg: str(i.url) || s.summary };
    case "WebSearch":
      return { name: "Web Search", arg: str(i.query) ? `"${str(i.query)}"` : s.summary };
    case "TodoWrite":
      return { name: "Update Todos", arg: "" };
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(s.name);
  if (mcp) return { name: `${mcp[1]} - ${mcp[2]}`, arg: firstLine(toolLine(s)) };
  return { name: s.name, arg: firstLine(toolLine(s)) };
}

/** The first `n` lines of an output and how many more there are. Trailing blank lines dropped. */
export function outputPreview(output: string, n = 4): { lines: string[]; more: number } {
  const all = output.replace(/\s+$/, "").split("\n");
  if (all.length === 1 && all[0] === "") return { lines: [], more: 0 };
  return { lines: all.slice(0, n), more: Math.max(0, all.length - n) };
}

export interface DiffLine {
  sign: "-" | "+";
  text: string;
}

/** An Edit / MultiEdit call as removed and added lines (its input, no file needed). */
export function editDiff(s: ToolStep): DiffLine[] | null {
  const i = (s.input ?? {}) as Record<string, unknown>;
  const edits = Array.isArray(i.edits) ? (i.edits as Record<string, unknown>[]) : [i];
  const out: DiffLine[] = [];
  for (const e of edits) {
    if (typeof e?.old_string !== "string" || typeof e?.new_string !== "string") continue;
    for (const t of e.old_string.split("\n")) out.push({ sign: "-", text: t });
    for (const t of e.new_string.split("\n")) out.push({ sign: "+", text: t });
  }
  return out.length ? out : null;
}

/** The "⎿" summary when the output itself is not the interesting part ("Read 42 lines"). */
export function resultSummary(s: ToolStep): string | null {
  if (!s.result) return null;
  if (s.result.isError) return null;
  const lines = s.result.output ? s.result.output.replace(/\s+$/, "").split("\n").length : 0;
  if (s.name === "Read") return `Read ${lines} ${lines === 1 ? "line" : "lines"}`;
  if (s.name === "Write") {
    const c = str(((s.input ?? {}) as Record<string, unknown>).content);
    const n = c ? c.split("\n").length : 0;
    return n ? `Wrote ${n} ${n === 1 ? "line" : "lines"}` : "Wrote the file";
  }
  if (s.name === "Edit" || s.name === "MultiEdit") {
    const d = editDiff(s);
    if (!d) return "Updated";
    const add = d.filter((x) => x.sign === "+").length;
    const rem = d.length - add;
    return `Updated with ${add} ${add === 1 ? "addition" : "additions"} and ${rem} ${rem === 1 ? "removal" : "removals"}`;
  }
  if (s.name === "Grep" || s.name === "Glob") return `Found ${lines} ${lines === 1 ? "line" : "lines"}`;
  return null;
}

export type FlowEntry =
  | { type: "step"; step: Step; children: Step[]; ts: number }
  | { type: "message"; message: Message; ts: number };

/** A turn's steps (sub-agent calls nested under theirs) and its messages, in time order. */
export function turnFlow(turn: Turn, messages: Message[]): FlowEntry[] {
  const steps: FlowEntry[] = nestSteps(turn.steps).map((n) => ({ type: "step", step: n.step, children: n.children, ts: n.step.ts }));
  const msgs: FlowEntry[] = messages.map((m) => ({ type: "message", message: m, ts: m.ts }));
  // Same timestamp: an assistant message comes as thinking, then text, then tool calls.
  const rank = (e: FlowEntry) => (e.type === "message" ? 1 : e.step.type === "thinking" ? 0 : 2);
  return [...steps, ...msgs].map((e, i) => ({ e, i })).sort((a, b) => a.e.ts - b.e.ts || rank(a.e) - rank(b.e) || a.i - b.i).map((x) => x.e);
}

/** Finds a tool call anywhere in a thread. */
export function findStep(items: Item[], callId: string): { step: ToolStep; turn: Turn } | null {
  for (const it of items) {
    if (it.type !== "turn") continue;
    const s = it.turn.steps.find((x): x is ToolStep => x.type === "tool" && x.callId === callId);
    if (s) return { step: s, turn: it.turn };
  }
  return null;
}

export interface Counts {
  running: number;
  background: number;
  idle: number;
  other: number;
  questions: number;
}

/** The status bar: workers by state (archived projects left out) and open questions. */
export function workerCounts(threads: { kind: string; archived?: boolean; worker?: { state?: string | null } | null; pending_questions?: number }[]): Counts {
  const c: Counts = { running: 0, background: 0, idle: 0, other: 0, questions: 0 };
  for (const t of threads) {
    if (t.kind === "project") c.questions += t.pending_questions ?? 0;
    if (t.archived || !t.worker) continue;
    const s = normalizeState(t.worker.state);
    if (s === "running") c.running++;
    else if (s === "background") c.background++;
    else if (s === "idle") c.idle++;
    else c.other++;
  }
  return c;
}

/** Every image of a thread (messages, turn replies, tool results), oldest first, no duplicates. */
export function threadImages(items: Item[]): { attachment: Attachment; ts: number; from: string }[] {
  const out: { attachment: Attachment; ts: number; from: string }[] = [];
  const seen = new Set<string>();
  const add = (list: Attachment[] | undefined, ts: number, from: string) => {
    for (const a of list ?? []) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      out.push({ attachment: a, ts, from });
    }
  };
  for (const it of items) {
    if (it.type === "message") add(it.message.attachments, it.message.ts, it.message.role === "user" ? "You" : it.message.source || it.message.role);
    else if (it.type === "turn") {
      for (const st of it.turn.steps) if (st.type === "tool") add(st.result?.attachments, st.ts, st.name);
      for (const m of it.messages) add(m.attachments, m.ts, m.source || "assistant");
    }
  }
  return out;
}

/** Open (unanswered) questions of a thread, oldest first. */
export const openQuestions = (items: Item[]) => items.flatMap((it) => (it.type === "question" && it.question.answer == null ? [it.question] : []));

/** One line for a collapsed system/worker-events input: the first bullet (what actually happened) rather than
 *  the brain's instructions around it; else the text without a leading "(system: …)" note. */
export function systemPreview(text: string, max = 140): string {
  const bullet = text.split("\n").map((l) => l.trim()).find((l) => /^[-*•]\s+\S/.test(l));
  let s = bullet ? bullet.replace(/^[-*•]\s+/, "") : text.replace(/^\s*\(system:[^)]*\)\s*/i, "");
  s = s.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}
