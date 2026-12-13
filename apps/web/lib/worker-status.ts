// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * A worker's state as every screen shows it (docs/protocol.md, `worker.state`): the thread list,
 * the thread header and the conversation read it through here so they always agree. Pure.
 */

export interface WorkerBackground {
  jobs: number;
  waiting_on: string[];
}

export interface WorkerLike {
  state?: string | null;
  activity?: string | null;
  background?: Partial<WorkerBackground> | null;
  last_activity?: number | null;
}

/** States this client knows. Anything else (a newer backend) reads as idle. */
export const KNOWN_STATES = ["running", "background", "idle", "suspended", "exited", "stopped", "new"] as const;

/** The state to show: null for no worker, an unknown value as `idle`. */
export function normalizeState(state: string | null | undefined): string | null {
  if (!state) return null;
  return (KNOWN_STATES as readonly string[]).includes(state) ? state : "idle";
}

/** Busy for counts and summaries: a turn in flight, or background work. */
export const isWorking = (state: string | null | undefined) => {
  const s = normalizeState(state);
  return s === "running" || s === "background";
};

/** Up to three short command names the worker waits on. */
export function waitingOn(w: WorkerLike | null | undefined): string[] {
  const list = w?.background?.waiting_on;
  if (!Array.isArray(list)) return [];
  return list.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()).slice(0, 3);
}

const minsAgo = (ts: number, nowS: number) => Math.max(0, Math.floor((nowS - ts) / 60));

/** What a background worker is doing: "Waiting on cargo test, gh run watch" or "Active 1 min ago". */
export function backgroundLine(w: WorkerLike | null | undefined, nowS: number): string {
  const waiting = waitingOn(w);
  if (waiting.length) return `Waiting on ${waiting.join(", ")}`;
  const activity = plainActivity(w?.activity);
  if (activity) return activity;
  const jobs = typeof w?.background?.jobs === "number" ? w.background.jobs : 0;
  if (jobs > 0) return `Waiting on ${jobs} background ${jobs === 1 ? "job" : "jobs"}`;
  if (typeof w?.last_activity === "number") {
    const m = minsAgo(w.last_activity, nowS);
    return m < 1 ? "Active just now" : `Active ${m} min ago`;
  }
  return "Background work";
}

/** The quiet line at the bottom of a conversation: "Waiting on background work: cargo test, gh run watch". */
export function backgroundFooter(w: WorkerLike | null | undefined, nowS: number): string {
  const waiting = waitingOn(w);
  return waiting.length ? `Waiting on background work: ${waiting.join(", ")}` : backgroundLine(w, nowS);
}

/** An activity line without its markdown backticks ("`Bash` pnpm test" → "Bash pnpm test"). */
export const plainActivity = (s: string | null | undefined) => (s ?? "").replace(/`/g, "").trim();

const lower = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);

/** The list row's status line, or null when the row shows its preview instead. */
export function rowLine(w: WorkerLike | null | undefined, nowS: number): string | null {
  const s = normalizeState(w?.state);
  if (s === "running") return plainActivity(w?.activity) || "Working";
  if (s === "background") return `In background · ${lower(backgroundLine(w, nowS))}`;
  return null;
}

/** The badge word: "running", "background", "idle", …; `paused` wins (the project is paused). */
export function badgeState(t: { paused?: boolean; archived?: boolean; worker?: WorkerLike | null; kind?: string }): string | null {
  if (t.archived) return "archived";
  if (t.paused) return "paused";
  return normalizeState(t.worker?.state);
}

/**
 * The conversation's working row when the worker is running but no turn of the timeline is open
 * (it started before the replay window, or turn_start was missed): header and body then agree.
 */
export function needsLiveRow(w: WorkerLike | null | undefined, hasOpenTurn: boolean): boolean {
  return normalizeState(w?.state) === "running" && !hasOpenTurn;
}
