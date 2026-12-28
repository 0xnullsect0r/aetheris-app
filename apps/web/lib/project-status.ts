// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { parseRun } from "@/lib/run-state";
import { plainActivity, waitingOn, type WorkerLike } from "@/lib/worker-status";

/**
 * A project's ONE status tag (docs/protocol.md, "Project status"): every screen on the web and on Android shows only
 * this, so no two indicators can disagree. A project is either archived (approved) or actively running; anything else
 * the data says (idle, suspended, waiting, a violation, no worker) is an alert. The same rules are in Android
 * (core/ProjectStatus.kt) and both run the shared cases in spec/project-status-cases.json.
 *
 * Precedence: archived (the archived flag: approved) › blocked (paused, held, compute, budget) › working (a turn in
 * flight) › alert (the run state says archived without the flag, a violation, a suspended worker) › restarting (starting, a worker that exited) › between turns (the brain says running, the worker
 * idles or waits on background work) › needs answer (open questions while nothing is in flight) › alert.
 */
export type StatusKind = "working" | "between" | "restarting" | "blocked" | "archived" | "alert";
export type StatusTone = "ok" | "info" | "warn" | "muted" | "danger";
export interface ProjectStatus {
  kind: StatusKind;
  /** The tag's short label: "working", "between turns", "restarting", "blocked · budget", "archived", "alert · idle". */
  label: string;
  /** What a tap shows: why, in one or two plain sentences. */
  detail: string;
  tone: StatusTone;
}

export interface StatusInput {
  archived?: boolean | null;
  paused?: boolean | null;
  pending_questions?: number | null;
  worker?: WorkerLike | null;
  run?: unknown;
}

const TONE: Record<StatusKind, StatusTone> = { working: "ok", between: "info", restarting: "info", blocked: "warn", archived: "muted", alert: "danger" };
const BLOCKERS: Record<string, string> = { paused: "paused", held: "on hold", compute: "no compute", budget: "budget" };

const make = (kind: StatusKind, label: string, detail: string): ProjectStatus => ({ kind, label, detail, tone: TONE[kind] });
const q = (n: number) => (n > 0 ? ` ${n} open ${n === 1 ? "question" : "questions"} for you.` : "");

export function projectStatus(t: StatusInput): ProjectStatus {
  const run = parseRun(t.run);
  const reason = run?.reason ?? "";
  const w = t.worker ?? null;
  const ws = w?.state ?? null;
  const questions = typeof t.pending_questions === "number" && t.pending_questions > 0 ? t.pending_questions : 0;
  const say = (s: string) => `${s}${q(questions)}`.trim();

  if (t.archived) return make("archived", "archived", "Done, and archived with your approval.");
  const blocker = t.paused ? "paused" : run && BLOCKERS[run.state] ? run.state : null;
  if (blocker) return make("blocked", `blocked · ${BLOCKERS[blocker]}`, say(reason || (blocker === "paused" ? "You paused this project." : `Blocked: ${BLOCKERS[blocker]}.`)));
  if (ws === "running") return make("working", "working", say(plainActivity(w?.activity) || "A turn is in flight."));
  // the loop counts it done, but it isn't archived (approved): neither resting nor running
  if (run?.state === "archived") return make("alert", "alert · not archived", say("The brain counts it done and archived, but it isn't archived (approved) here: approve the archive or give it a next step."));
  if (run?.state === "violation") return make("alert", "alert · not running", say(reason || "Not running and no valid reason applies; the loop is fixing it."));
  if (ws === "suspended") return make("alert", "alert · suspended", say(reason ? `The worker is suspended. ${reason}` : "The worker is suspended; it should be running or archived."));
  if (run?.state === "starting" || ((ws === "exited" || ws === "stopped" || ws === "new") && run?.state === "running")) {
    return make("restarting", "restarting", say(reason || "The loop is starting the next step."));
  }
  if (run?.state === "running" && (ws === "idle" || ws === "background" || !ws)) {
    if (questions) return make("blocked", "blocked · your answer", `Waiting for your answer:${q(questions)}`);
    const waiting = waitingOn(w);
    return make("between", "between turns", reason || (waiting.length ? `Between turns, waiting on ${waiting.join(", ")}.` : "Between turns; the next one starts soon."));
  }
  if (questions) return make("blocked", "blocked · your answer", `Waiting for your answer:${q(questions)}`);
  // nothing says it runs: the data claims a resting state, which no longer exists
  const what = ws === "background" ? "waiting" : ws && ws !== "running" ? ws : "no worker";
  return make("alert", `alert · ${what}`, `The brain reports ${what === "no worker" ? "no worker" : `the worker ${what}`} and no run state; a project should be running or archived.`);
}

const ORDER: StatusKind[] = ["working", "between", "restarting", "blocked", "alert"];
const COUNT_WORD: Record<StatusKind, string> = { working: "working", between: "between turns", restarting: "restarting", blocked: "blocked", archived: "archived", alert: "alert" };

/** The status bar's counts: active (not archived) projects by their one status, non-zero kinds only, in a fixed order. */
export function statusCounts(projects: StatusInput[]): { kind: StatusKind; n: number; word: string }[] {
  const n = new Map<StatusKind, number>();
  for (const p of projects) {
    const k = projectStatus(p).kind;
    if (k !== "archived") n.set(k, (n.get(k) ?? 0) + 1);
  }
  return ORDER.filter((k) => n.get(k)).map((k) => ({ kind: k, n: n.get(k)!, word: COUNT_WORD[k] }));
}
