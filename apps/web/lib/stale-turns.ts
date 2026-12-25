// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

import { liveCounts, type Item, type ThreadState, type Turn } from "@/lib/timeline";
import { isWorking } from "@/lib/worker-status";

/** How long an open turn of an agent that isn't working may stay quiet before it reads as ended. */
export const STALE_TURN_S = 90;

/**
 * Whether an agent's open turn is really over. The backend can leave a turn open: its turn_start goes out before the
 * worker starts (a start that waits for capacity, then fails), and a restart, a kill or a reattach doesn't always send
 * the turn_end. The list then rightly says "stopped" or "suspended" while the thread kept showing "working" (Ari,
 * 2026-12-24). An open turn is over when a later turn of the same agent has ended, or when the agent isn't working
 * and the turn has been quiet for STALE_TURN_S.
 */
export function turnIsStale(t: Turn, turns: Turn[], workerState: string | null | undefined, nowS: number): boolean {
  if (t.end) return false;
  // a project thread holds Aetheris's turns as well as the worker's: only the same actor's later turn counts
  if (turns.some((o) => o !== t && o.actor === t.actor && o.end && o.started > t.started)) return true;
  // the worker's state says nothing about Aetheris's own turns
  return t.actor !== "aetheris" && !isWorking(workerState) && nowS - t.lastTs > STALE_TURN_S;
}

/**
 * The thread as an agent's thread shows it: stale open turns (turnIsStale) get an "interrupted" end, so they stop
 * spinning, count as not running and offer no Interrupt. The original state is untouched (and returned as is when
 * nothing is stale). Only for agents (project threads): the main conversation runs turns side by side.
 */
export function settleTurns(s: ThreadState | undefined, workerState: string | null | undefined, nowS: number): ThreadState | undefined {
  if (!s) return s;
  const all = Object.values(s.turns);
  const stale = all.filter((t) => turnIsStale(t, all, workerState, nowS));
  if (!stale.length) return s;
  const done = new Map<string, Turn>();
  for (const t of stale) {
    const { toolCalls, bashCalls } = liveCounts(t);
    done.set(t.id, {
      ...t,
      liveText: "",
      liveThinking: "",
      end: { seconds: Math.max(0, Math.round(t.lastTs - t.started)), thinkingSeconds: 0, toolCalls, bashCalls, status: "interrupted" },
    });
  }
  const turns = { ...s.turns };
  for (const [id, t] of done) turns[id] = t;
  const items = s.items.map((i): Item => (i.type === "turn" && done.has(i.turn.id) ? { ...i, turn: done.get(i.turn.id)! } : i));
  return { ...s, turns, items };
}
