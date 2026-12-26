// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * The owner's controls over Aetheris itself (docs/protocol.md, "Owner controls"): hold (stop / resume Aetheris),
 * stop every agent, and read the waiting messages now. Pure: the web hook (components/chat/useControl.ts) and the
 * tests use it; the Android app follows the same rules (core/Control.kt).
 */

export interface HoldState {
  active: boolean;
  since: number | null;
  by: string;
  reason: string;
  source: "flag" | "directive" | "";
}
export interface ControlState {
  hold: HoldState;
  main: { busy: boolean; pending: number; activity: string };
  agents: { live: number; cap: number };
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export const NO_HOLD: HoldState = { active: false, since: null, by: "", reason: "", source: "" };

export function parseHold(v: unknown): HoldState {
  const h = obj(v);
  const source = str(h.source);
  return {
    active: h.active === true,
    since: typeof h.since === "number" && Number.isFinite(h.since) ? h.since : null,
    by: str(h.by),
    reason: str(h.reason),
    source: source === "flag" || source === "directive" ? source : "",
  };
}

/** GET control → the state (missing parts as "nothing going on"). */
export function parseControl(v: unknown): ControlState {
  const d = obj(v);
  const m = obj(d.main);
  const a = obj(d.agents);
  return {
    hold: parseHold(d.hold),
    main: { busy: m.busy === true, pending: Math.max(0, Math.floor(num(m.pending))), activity: str(m.activity) },
    agents: { live: Math.max(0, Math.floor(num(a.live))), cap: Math.max(0, Math.floor(num(a.cap))) },
  };
}

/** A `control` event on thread `main` (`{hold}` and/or `{inbox: {pending, busy}}`) folded into the state. */
export function applyControlEvent(s: ControlState | null, data: unknown): ControlState {
  const base = s ?? parseControl({});
  const d = obj(data);
  const out: ControlState = { hold: base.hold, main: { ...base.main }, agents: base.agents };
  if ("hold" in d) out.hold = parseHold(d.hold);
  if ("inbox" in d) {
    const i = obj(d.inbox);
    if ("pending" in i) out.main.pending = Math.max(0, Math.floor(num(i.pending)));
    if ("busy" in i) out.main.busy = i.busy === true;
  }
  return out;
}

/** "Aetheris is on hold — <reason>" (no reason: just the first part). */
export const holdText = (h: HoldState) => `Aetheris is on hold${h.reason.trim() ? ` — ${h.reason.trim()}` : ""}`;

/** "1 message waiting", "3 messages waiting"; null when nothing waits. */
export function waitingText(c: ControlState | null): string | null {
  const n = c?.main.pending ?? 0;
  return n > 0 ? `${n} ${n === 1 ? "message" : "messages"} waiting` : null;
}

/** The warning before "Stop all agents", from the 409's would_stop ids and the thread titles we know. */
export function stopAllText(ids: string[], titleOf: (id: string) => string | undefined): string {
  if (!ids.length) return "No agents are running; there is nothing to stop.";
  const names = ids.map((id) => titleOf(id) || id);
  return `This ends ${ids.length === 1 ? "1 agent" : `all ${ids.length} agents`} now: ${names.join(", ")}. Their sessions end; a new message starts them again.`;
}

/** would_stop entries may be worker ids or project names: the title of the thread they belong to. */
export function agentTitle(threads: { kind: string; title: string; project?: string; worker: { id: string } | null }[] | null, id: string): string | undefined {
  const t = threads?.find((x) => x.kind === "project" && (x.worker?.id === id || x.project === id));
  return t ? (t.worker?.id === id ? `${t.title} (${id})` : t.title) : undefined;
}

/** Whether a thread's worker can be stopped from a list row: it has a live process. */
export const stoppable = (w: { state: string } | null | undefined) => !!w && ["running", "background", "idle"].includes(w.state);

/** The agents a "Stop all agents" would end, from the thread list: live project workers, not archived. */
export function runningAgents<T extends { kind: string; archived?: boolean; worker: { state: string } | null }>(threads: T[] | null): T[] {
  return (threads ?? []).filter((t) => t.kind === "project" && !t.archived && stoppable(t.worker));
}

/**
 * The short result of "Stop Aetheris". The control service answers {ok, path: "brain"|"forced", killed: [pids],
 * restarted, text}: its `text` says honestly what happened (the orchestrator stopped itself, or its processes were
 * killed and it was restarted), and is shown as it is. The orchestrator's own route answers {killed: boolean, tools,
 * dropped}.
 */
export function stopResult(d: Record<string, unknown>): string {
  if (typeof d.text === "string" && d.text.trim()) return d.text.trim();
  if (typeof d.killed !== "boolean") return "Stopped.";   // an older backend: a hold, no kill report
  if (!d.killed) return "Nothing was running.";
  const tools = num(d.tools);
  const dropped = num(d.dropped);
  return ["Stopped.", tools ? `${tools} tool call${tools === 1 ? "" : "s"} aborted.` : "", dropped ? `${dropped} queued message${dropped === 1 ? "" : "s"} dropped.` : ""].filter(Boolean).join(" ");
}

/**
 * A Stop that couldn't get through is retried on its own (Ari, 2026-12-26: "clicked Stop and nothing happened").
 * Retried: 0 (the web server can't be reached or the request timed out), 502 (a proxy couldn't reach it) and 504 (the
 * control service was still working when the web server gave up: a repeated Stop is safe, it only re-asserts the hold
 * and the service never restarts the brain twice within 30 s). Not retried: real answers (200 with ok false, 401,
 * 409, 422) and 503 (the web server has no backend token: retrying can't help).
 */
export const STOP_RETRIES = 12;
export const STOP_RETRY_MS = 5_000;
export const retryableStop = (status: number) => status === 0 || status === 502 || status === 504;

/** What the owner sees between attempts: plain about what failed, and that it is trying again. */
export function stopRetryText(what: "stop" | "stop-agents", status: number, attempt: number, max = STOP_RETRIES): string {
  const name = what === "stop" ? "Stop Aetheris" : "Stop all agents";
  const why = status === 504 ? "the control service didn't finish in time" : status === 502 ? "the server couldn't reach Aetheris" : "couldn't reach the server";
  return `${name} didn't get through (${why}). Trying again in ${STOP_RETRY_MS / 1000} s (attempt ${attempt + 1} of ${max})…`;
}

export function stopGaveUpText(what: "stop" | "stop-agents", max = STOP_RETRIES): string {
  const name = what === "stop" ? "Stop Aetheris" : "Stop all agents";
  return `${name} did NOT get through after ${max} tries: nothing was stopped. Use the out-of-band stop: scripts/stop-aetheris on the workstation (or ssh to the VM and run .venv/bin/python -m aetheris.control_service stop).`;
}
