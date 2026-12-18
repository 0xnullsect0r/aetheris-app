// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * The desktop workspace's view of a thread, the way Claude Code's terminal prints it:
 * "⏺ Bash(git status)" with "└" output previews, Read/Update/Write with paths, sub-agents nested,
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

/** The "└" summary when the output itself is not the interesting part ("Read 42 lines"). */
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
      if (seen.has(a.id) || (a.mime && !a.mime.startsWith("image/"))) continue;   // documents aren't images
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

/** One line for a collapsed system/worker-events input: the bullet that says what happened (an agent's note, a
 *  host or worker event) rather than the brain's instructions around it; else the first bullet; else the text
 *  without a leading "(system: …)" note. */
export function systemPreview(text: string, max = 140): string {
  const bullets = text.split("\n").map((l) => l.trim()).filter((l) => /^[-*•]\s+\S/.test(l)).map((l) => l.replace(/^[-*•]\s+/, ""));
  const instruction = /^(verify|check|reply|ask|answer|tell|do not|don't|never|use|call|if |when |project that says)/i;
  const event = /\b(agent|worker|thread)('s)?\b.*\b(sent|asked|reports?|finished|exited|stopped|is waiting|waits|failed|went|came)\b|\b(is back|is down|went down|failed|unreachable|restarted|took over)\b/i;
  const pick = bullets.find((b) => event.test(b) && !instruction.test(b)) ?? bullets.find((b) => !instruction.test(b)) ?? bullets[0];
  let s = pick ?? text.replace(/^\s*\(system:[^)]*\)\s*/i, "");
  s = s.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

/** A system message standing for `count` consecutive identical ones (the first at `firstTs`). */
export interface Repeated { count: number; firstTs: number }

/** Consecutive system / worker-events messages with the same text become one (the latest), with a repeat count,
 *  so a host event re-sent every few minutes doesn't bury the conversation. Anything else is untouched. */
export function groupRepeats<T extends { type: string }>(items: T[], textOf: (it: T) => string | null, tsOf: (it: T) => number): { item: T; repeat?: Repeated }[] {
  const out: { item: T; repeat?: Repeated }[] = [];
  for (const it of items) {
    const t = textOf(it);
    const prev = out.at(-1);
    const pt = prev ? textOf(prev.item) : null;
    if (t != null && pt != null && t.trim() === pt.trim()) {
      const r = prev!.repeat ?? { count: 1, firstTs: tsOf(prev!.item) };
      out[out.length - 1] = { item: it, repeat: { count: r.count + 1, firstTs: r.firstTs } };
    } else out.push({ item: it });
  }
  return out;
}

/** For groupRepeats over a thread's items: the text of a system message item (else null), and an item's time. */
export const sysText = (it: Item): string | null => (it.type === "message" && it.message.role === "system" ? it.message.text : null);
export const itemTs = (it: Item): number => (it.type === "message" ? it.message.ts : it.type === "turn" ? it.turn.started : it.type === "question" ? it.question.ts : it.notice.ts);

/** A message matching a search: where it is and a snippet around the match. */
export interface MessageHit { thread: string; key: string; ts: number; who: string; snippet: string }

/** Case-insensitive substring search over the messages of loaded threads (user, assistant and turn replies),
 *  newest first. The snippet is the matching line, trimmed around the match. */
export function searchMessages(states: Record<string, { items: Item[] } | undefined>, query: string, limit = 8): MessageHit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 3) return [];
  const hits: MessageHit[] = [];
  for (const [thread, st] of Object.entries(states)) {
    for (const it of st?.items ?? []) {
      const msgs: { m: Message; key: string }[] =
        it.type === "message" ? [{ m: it.message, key: it.key }] : it.type === "turn" ? it.messages.map((m) => ({ m, key: it.key })) : [];
      for (const { m, key } of msgs) {
        if (m.role === "system") continue;
        // Matched and shown without markdown markers, so "re-synced the brand" finds "re-synced **the** brand".
        const flat = m.text.replace(/```[\s\S]*?```/g, (c) => c.replace(/```\w*/g, " ")).replace(/[*_`#>|]+/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ");
        if (!flat.toLowerCase().includes(q)) continue;
        const j = flat.toLowerCase().indexOf(q);
        // A short lead-in so the match itself stays visible in a one-line row.
        const from = Math.max(0, j - 14);
        const snippet = (from > 0 ? "…" : "") + flat.slice(from, j + q.length + 70).trim() + (j + q.length + 70 < flat.length ? "…" : "");
        hits.push({ thread, key, ts: m.ts, who: m.role === "user" ? "you" : m.source === "worker" ? "worker" : "Aetheris", snippet });
      }
    }
  }
  return hits.sort((a, b) => b.ts - a.ts).slice(0, limit);
}

/** "×3 · 6:10 PM–6:42 PM" for a folded run of repeats (one time when they share the minute), else the time. */
export function repeatStamp(ts: number, repeat: Repeated | undefined, clock: (t: number) => string): string {
  if (!repeat) return clock(ts);
  const a = clock(repeat.firstTs);
  const b = clock(ts);
  return `×${repeat.count} · ${a === b ? b : `${a}–${b}`}`;
}

/** Panel widths of the desktop workspace (px), within limits that keep the transcript readable. */
export const PANEL = { rail: { min: 200, max: 480, def: 256 }, insp: { min: 280, max: 720, def: 384 }, centerMin: 480 } as const;

/** Clamps a dragged panel width: its own limits, and never squeezing the centre below PANEL.centerMin. */
export function clampPanel(which: "rail" | "insp", px: number, viewport: number, other: number): number {
  const lim = PANEL[which];
  const room = viewport - other - PANEL.centerMin;
  return Math.round(Math.max(lim.min, Math.min(lim.max, room, px)));
}

/** The key of the transcript item that holds message event `eventId` (a message, or the turn it replied in). */
export function itemKeyForEvent(items: Item[], eventId: number): string | null {
  for (const it of items) {
    if (it.type === "message" && it.message.id === eventId) return it.key;
    if (it.type === "turn" && it.messages.some((m) => m.id === eventId)) return it.key;
  }
  return null;
}

/** A one-line snippet of `text` around the first match of `q` (markdown markers dropped). */
export function snippetAround(text: string, q: string): string {
  const flat = text.replace(/```[\s\S]*?```/g, (c) => c.replace(/```\w*/g, " ")).replace(/[*_`#>|]+/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ");
  const j = Math.max(0, flat.toLowerCase().indexOf(q.trim().toLowerCase()));
  const from = Math.max(0, j - 14);
  return (from > 0 ? "…" : "") + flat.slice(from, j + q.length + 70).trim() + (j + q.length + 70 < flat.length ? "…" : "");
}
