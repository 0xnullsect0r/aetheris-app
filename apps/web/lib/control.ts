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
  /** The brain's live "still working" lines, by lane key (event-only, never in GET control; see applyControlEvent). */
  status: Record<string, StatusLine>;
}
/** One lane's `control.status`: `at` is when it last updated (ms, for the stale guard). */
export interface StatusLine {
  text: string;
  elapsed: number;
  activity: string;
  background: boolean;
  at: number;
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
    status: {},
  };
}

/**
 * A `control` event on thread `main` (`{hold}`, `{inbox: {pending, busy}}` and/or `{status: {key, text, elapsed,
 * activity, background}}` / `{status: {key, clear: true}}`) folded into the state.
 */
export function applyControlEvent(s: ControlState | null, data: unknown, now = Date.now()): ControlState {
  const base = s ?? parseControl({});
  const d = obj(data);
  const out: ControlState = { hold: base.hold, main: { ...base.main }, agents: base.agents, status: base.status ?? {} };
  if ("hold" in d) out.hold = parseHold(d.hold);
  if ("inbox" in d) {
    const i = obj(d.inbox);
    if ("pending" in i) out.main.pending = Math.max(0, Math.floor(num(i.pending)));
    if ("busy" in i) out.main.busy = i.busy === true;
  }
  const st = obj(d.status);
  const key = str(st.key);
  if (key) {
    const { [key]: _old, ...rest } = out.status;
    out.status = st.clear === true || !str(st.text).trim() ? rest
      : { ...rest, [key]: { text: str(st.text).trim(), elapsed: Math.max(0, Math.floor(num(st.elapsed))), activity: str(st.activity), background: st.background === true, at: now } };
  }
  return out;
}

/** A status line with no update for this long is dropped (a lost clear). */
export const STATUS_STALE_MS = 120_000;

/** The state without the given status lines: all of them (a `turn_end` on main), or only stale ones (`now` given). */
export function dropStatus(s: ControlState | null, now?: number): ControlState | null {
  if (!s || !Object.keys(s.status ?? {}).length) return s;
  const keep = now == null ? {} : Object.fromEntries(Object.entries(s.status).filter(([, v]) => now - v.at < STATUS_STALE_MS));
  return Object.keys(keep).length === Object.keys(s.status).length ? s : { ...s, status: keep };
}

/** What the status line shows: the newest owner-lane text, and the background lanes' texts (quieter). */
export function statusText(s: ControlState | null, now = Date.now()): { main: string | null; background: string[] } {
  const live = Object.values(s?.status ?? {}).filter((v) => now - v.at < STATUS_STALE_MS).sort((a, b) => b.at - a.at);
  return { main: live.find((v) => !v.background)?.text ?? null, background: live.filter((v) => v.background).map((v) => v.text) };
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

/**
 * What a stop that got a real "no" says. The body may be anything (a proxy's HTML 500, an empty 401): `data.error`
 * only when the server sent one, else plain words for the status, never a bare "That didn't work."
 */
export function stopErrorText(status: number, data: Record<string, unknown>): string {
  if (status === 401) return "You're signed out, so nothing was stopped. Sign in again, then Stop.";
  if (status === 403) return typeof data.error === "string" && data.error.trim() ? `Not allowed: ${data.error.trim()}. Nothing was stopped.` : "Not allowed to stop from here. Nothing was stopped.";
  if (typeof data.text === "string" && data.text.trim()) return data.text.trim();
  if (typeof data.error === "string" && data.error.trim()) return data.error.trim();
  if (status === 0) return "Couldn't reach the server. Nothing was stopped.";
  if (status >= 500) return `The server answered ${status}. Nothing was confirmed stopped.`;
  return "That didn't work.";
}

export type StopSend = (signal: AbortSignal) => Promise<{ ok: boolean; status: number; data: Record<string, unknown> }>;
export type StopOutcome =
  | { kind: "answer"; ok: boolean; status: number; data: Record<string, unknown> }
  | { kind: "gave-up"; status: number }
  | { kind: "confirmed" }   // the event stream showed the stop took effect while a retry was pending
  | { kind: "cancelled" };  // the page went away (or the caller aborted): no more attempts

/**
 * POST a stop; when it can't get through (unreachable, timed out, 502/504) say so via onRetry and try again every
 * STOP_RETRY_MS, up to STOP_RETRIES attempts. Stops are safe to repeat. The loop ends early, with no further request,
 * when `signal` aborts (the page unmounted: the in-flight request is aborted too) or when `done()` says the stop
 * already took effect (a hold event arrived on the stream while the retry was waiting). Pure: tests pass a fake send
 * and sleep.
 */
export async function stopWithRetry(what: "stop" | "stop-agents", send: StopSend, opts: {
  signal?: AbortSignal; onRetry?: (text: string) => void; done?: () => boolean; sleep?: (ms: number, signal: AbortSignal) => Promise<void>; retries?: number; retryMs?: number;
} = {}): Promise<StopOutcome> {
  const signal = opts.signal ?? new AbortController().signal;
  const max = opts.retries ?? STOP_RETRIES;
  const sleep = opts.sleep ?? abortableSleep;
  for (let attempt = 1; ; attempt++) {
    if (signal.aborted) return { kind: "cancelled" };
    const r = await send(signal);
    if (signal.aborted) return { kind: "cancelled" };
    if (!retryableStop(r.status)) return { kind: "answer", ...r };
    if (opts.done?.()) return { kind: "confirmed" };
    if (attempt >= max) return { kind: "gave-up", status: r.status };
    opts.onRetry?.(stopRetryText(what, r.status, attempt, max));
    await sleep(opts.retryMs ?? STOP_RETRY_MS, signal);
    if (signal.aborted) return { kind: "cancelled" };
    if (opts.done?.()) return { kind: "confirmed" };
  }
}

/** setTimeout that resolves early (and clears its timer) when `signal` aborts. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(() => (signal.removeEventListener("abort", stop), resolve()), ms);
    const stop = () => (clearTimeout(t), resolve());
    signal.addEventListener("abort", stop, { once: true });
  });
}

/**
 * One stop per target at a time: a second Stop for a target whose stop is still pending (a double click, the header's
 * button and the inspector's both) joins it, gets its result and its retry notes, instead of sending a second stop and
 * starting a second retry loop. The entry is removed when the stop settles.
 */
export function joinStop<T>(pending: Map<string, { result: Promise<T>; listeners: Set<(t: string) => void> }>, key: string, onRetry: ((t: string) => void) | undefined, start: (notify: (t: string) => void) => Promise<T>): Promise<T> {
  const cur = pending.get(key);
  if (cur) {
    if (onRetry) cur.listeners.add(onRetry);
    return cur.result;
  }
  const listeners = new Set<(t: string) => void>(onRetry ? [onRetry] : []);
  const result = start((t) => listeners.forEach((f) => f(t))).finally(() => {
    if (pending.get(key)?.result === result) pending.delete(key);
  });
  pending.set(key, { result, listeners });
  return result;
}
