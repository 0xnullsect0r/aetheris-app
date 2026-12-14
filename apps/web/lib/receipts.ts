// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Message receipts and the no-reply nudge (docs/protocol.md, "Client behaviour: receipts"),
 * computed only from the event stream and the clock. Pure: every render recomputes from
 * timestamps, so app background/foreground and thread switching need no running timers.
 * apps/android/shared/.../core/Receipts.kt is the same rules.
 *
 *   Sending… → Sent (echo by client_id) → Seen (a turn started after the echo) → nothing (replied)
 *   POST failed: "Not sent · Retry"
 *   Sent, no turn and no reply for 45 s (main) / 90 s (project, unless the worker is busy): "No reply yet"
 *   Seen, but the turn has had no events for 120 s: "No reply yet" (the turn stalled)
 *   The turn ended without a reply: "Finished without a reply"
 */

import type { Item } from "@/lib/timeline";

export const NO_REPLY_MAIN_S = 45;
export const NO_REPLY_PROJECT_S = 90;
/** A turn with no new events for this long is stalled. */
export const STALL_S = 120;
/** …unless it waits on a tool call still running (a long build): then this long. */
export const STALL_TOOL_S = 600;

export type ReceiptEntry =
  /** One of the owner's own messages. */
  | { type: "out"; key: string; ts: number; pending?: boolean; failed?: boolean }
  /** The input of a background turn (a `system` message): the next turn is its, not the owner's. */
  | { type: "input"; ts: number }
  | { type: "turn"; id: string; ts: number; lastTs: number; ended: boolean; openTool?: boolean }
  /** An assistant message (not a delivery with urgency) or a question to the owner. */
  | { type: "reply"; ts: number; turn?: string };

export type ReceiptState = "sending" | "sent" | "seen" | "failed" | "no_reply" | "stalled" | "finished";

export interface Receipt {
  key: string;
  state: ReceiptState;
  /** "Sent", "No reply yet", … */
  text: string;
  retry: boolean;
  resend: boolean;
  /** "Ask Aetheris" (project threads). */
  ask: boolean;
}

export interface ReceiptOptions {
  project: boolean;
  /** The project's worker is running or in the background (no nudge for a not-yet-seen message). */
  workerBusy: boolean;
  now: number;
}

const TEXT: Record<ReceiptState, string> = {
  sending: "Sending…",
  sent: "Sent",
  seen: "Seen",
  failed: "Not sent",
  no_reply: "No reply yet",
  stalled: "No reply yet",
  finished: "Finished without a reply",
};

const make = (key: string, state: ReceiptState, project: boolean): Receipt => ({
  key,
  state,
  text: TEXT[state],
  retry: state === "failed",
  resend: state === "no_reply" || state === "stalled" || state === "finished",
  ask: project && (state === "no_reply" || state === "stalled"),
});

/** How long a turn has been silent, and the limit after which it counts as stalled. */
export function turnIdle(t: { lastTs: number; openTool?: boolean }, now: number): { idle: number; limit: number; stalled: boolean } {
  const idle = Math.max(0, now - t.lastTs);
  const limit = t.openTool ? STALL_TOOL_S : STALL_S;
  return { idle, limit, stalled: idle >= limit };
}

/** The running turn's line when it stalled: "Stalled · no activity for 2 min", else null. */
export function stallText(t: { lastTs: number; openTool?: boolean }, now: number): string | null {
  const s = turnIdle(t, now);
  return s.stalled ? `Stalled · no activity for ${Math.max(1, Math.floor(s.idle / 60))} min` : null;
}

/** "Ask Aetheris" from a project thread: the text sent to main. */
export const askText = (project: string, text: string) => `No reply from ${project} to: ${text.replace(/\s+/g, " ").trim().slice(0, 80)}`;

/**
 * The receipts to show: every failed message, and the newest outgoing message's state (none once
 * replied). `nextAt` is when a shown state changes by itself (render again then), or null.
 */
export function computeReceipts(entries: ReceiptEntry[], o: ReceiptOptions): { receipts: Receipt[]; nextAt: number | null } {
  const outs = entries.filter((e): e is Extract<ReceiptEntry, { type: "out" }> => e.type === "out");
  const receipts: Receipt[] = outs.filter((m) => m.failed).map((m) => make(m.key, "failed", o.project));
  // Pending sends carry the local clock; they are newer than anything echoed.
  const latest = [...outs].sort((a, b) => Number(!!a.pending) - Number(!!b.pending) || a.ts - b.ts).at(-1);
  if (!latest || latest.failed) return { receipts, nextAt: null };
  if (latest.pending) return { receipts: [...receipts, make(latest.key, "sending", o.project)], nextAt: null };

  // What happened after the echo, in time order.
  const after = entries.filter((e) => e.type !== "out" && e.ts >= latest.ts).sort((a, b) => a.ts - b.ts);
  const mine = new Set<string>();
  const turns: Extract<ReceiptEntry, { type: "turn" }>[] = [];
  let input = false;
  for (const e of after) {
    if (e.type === "input") input = true;
    else if (e.type === "turn") {
      if (input) input = false; // that background turn answers its own input
      else {
        mine.add(e.id);
        turns.push(e);
      }
    }
  }
  const starts = new Map(entries.filter((e) => e.type === "turn").map((e) => [(e as { id: string }).id, e.ts]));
  const replied = after.some((e) => e.type === "reply" && (!e.turn || !starts.has(e.turn) || mine.has(e.turn)));
  if (replied) return { receipts, nextAt: null };

  const add = (state: ReceiptState, nextAt: number | null = null) => ({ receipts: [...receipts, make(latest.key, state, o.project)], nextAt });
  const turn = turns.at(-1);
  if (turn) {
    if (turn.ended) return add("finished");
    const s = turnIdle(turn, o.now);
    return s.stalled ? add("stalled") : add("seen", turn.lastTs + s.limit);
  }
  if (o.project && o.workerBusy) return add("sent");
  const due = latest.ts + (o.project ? NO_REPLY_PROJECT_S : NO_REPLY_MAIN_S);
  return o.now >= due ? add("no_reply") : add("sent", due);
}

/** A thread's timeline (lib/timeline.ts) → receipt entries. */
export function entriesOf(items: Item[]): ReceiptEntry[] {
  const out: ReceiptEntry[] = [];
  for (const it of items) {
    if (it.type === "message") {
      const m = it.message;
      if (m.role === "user" && m.source !== "aetheris") out.push({ type: "out", key: m.key, ts: m.ts, pending: m.pending, failed: m.failed });
      else if (m.role === "system") out.push({ type: "input", ts: m.ts });
      else if (m.role === "assistant" && !m.urgency) out.push({ type: "reply", ts: m.ts, turn: m.turn });
    } else if (it.type === "turn") {
      const t = it.turn;
      out.push({ type: "turn", id: t.id, ts: t.started, lastTs: t.lastTs, ended: !!t.end, openTool: t.steps.some((s) => s.type === "tool" && !s.result) });
      for (const m of it.messages) if (!m.urgency) out.push({ type: "reply", ts: m.ts, turn: t.id });
    } else if (it.type === "question") out.push({ type: "reply", ts: it.question.ts });
  }
  return out;
}
