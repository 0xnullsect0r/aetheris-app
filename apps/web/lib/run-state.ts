// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Why a project is or isn't running (docs/protocol.md, "Run state"): each project thread in the list may carry
 * `run: {state, reason, at}`, and the stream's `run_state` event (thread "project:<key>", data {project, state, reason,
 * at}) updates it live. Older backends send neither: nothing is shown then.
 */
export const RUN_STATES = ["running", "archived", "paused", "held", "compute", "budget", "starting", "violation", "approval", "scheduled"] as const;
export type RunStateName = (typeof RUN_STATES)[number];
export interface RunState {
  state: RunStateName;
  /** One plain sentence: why. */
  reason: string;
  /** Unix seconds. */
  at: number;
}

const WORDS: Record<RunStateName, string> = {
  running: "running",
  starting: "starting",
  compute: "no compute",
  budget: "budget",
  paused: "paused",
  held: "held",
  archived: "archived",
  violation: "violation",
  approval: "awaiting approval",
  scheduled: "scheduled",
};

/** The chip's colour group: running green, starting blue, compute/budget amber, paused/held grey, archived muted, violation red. */
export type RunTone = "ok" | "info" | "warn" | "idle" | "muted" | "danger";
const TONES: Record<RunStateName, RunTone> = {
  running: "ok",
  starting: "info",
  compute: "warn",
  budget: "warn",
  paused: "idle",
  held: "idle",
  archived: "muted",
  violation: "danger",
  approval: "info",
  scheduled: "info",
};

export const runWord = (s: RunStateName) => WORDS[s];
export const runTone = (s: RunStateName) => TONES[s];

/** A thread's `run` field, or null when absent or malformed (an unknown state is ignored, not guessed). */
export function parseRun(x: unknown): RunState | null {
  if (!x || typeof x !== "object") return null;
  const r = x as Record<string, unknown>;
  if (typeof r.state !== "string" || !(RUN_STATES as readonly string[]).includes(r.state)) return null;
  return {
    state: r.state as RunStateName,
    reason: typeof r.reason === "string" ? r.reason.trim() : "",
    at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : 0,
  };
}

/** A `run_state` event: the project key and its new run state, or null for anything else. */
export function runFromEvent(e: { kind: string; thread?: string; data?: Record<string, unknown> | null }): { project: string; run: RunState } | null {
  if (e.kind !== "run_state") return null;
  const d = e.data ?? {};
  const project = typeof d.project === "string" && d.project ? d.project : e.thread?.startsWith("project:") ? e.thread.slice(8) : "";
  const run = parseRun(d);
  return project && run ? { project, run } : null;
}

/** The thread list with that project's run state replaced (the same array when no thread matched or nothing changed). */
export function withRun<T extends { id: string; kind: string; project?: string; run?: RunState | null; status?: unknown }>(threads: T[] | null, project: string, run: RunState): T[] | null {
  if (!threads) return threads;
  let changed = false;
  const out = threads.map((t) => {
    if (t.kind !== "project" || (t.id !== `project:${project}` && t.project !== project)) return t;
    const cur = t.run;
    if (cur && cur.state === run.state && cur.reason === run.reason && cur.at === run.at) return t;
    // an event older than what the list already holds doesn't win
    if (cur && cur.at > run.at) return t;
    changed = true;
    // the backend's status was computed from the old run state: drop it until the list is read again (the same rules
    // run locally meanwhile, lib/project-status.ts)
    return { ...t, run, status: undefined };
  });
  return changed ? out : threads;
}
