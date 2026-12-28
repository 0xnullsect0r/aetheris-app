// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { sendJson } from "@/components/api";
import { applyControlEvent, dropStatus, joinStop, parseControl, stopErrorText, stopGaveUpText, stopResult, stopWithRetry, STATUS_STALE_MS, type ControlState, type StopOutcome } from "@/lib/control";
import type { AeEvent } from "@/lib/timeline";

/**
 * The owner's controls over Aetheris (lib/control.ts, docs/protocol.md "Owner controls"). Plain fetches that don't
 * depend on the event stream: they must work while Aetheris's own turn is hung. GET control is polled every 10 s
 * (and at once when the tab shows again); `control` events on the stream update it sooner. A backend without the
 * routes answers 404: `available` is false and the controls stay hidden.
 */
export interface Controls {
  state: ControlState | null;
  available: boolean;
  /** The newest live acknowledgement ("Got it — …"), for a few seconds. */
  ack: string | null;
  busy: string | null;
  /** "stop" hard-kills Aetheris's running turn (the hold clears itself on the owner's next message); `text` is the
   * short result ("Stopped." / "Nothing was running."). */
  hold: (action: "stop" | "resume", reason?: string, onRetry?: (text: string) => void) => Promise<{ ok: boolean; text?: string; error?: string }>;
  /** Stops every live agent (confirm: true; the caller has asked the owner first). A stop that can't get through is
   * retried on its own (lib/control.ts retryableStop); onRetry gets the plain "didn't get through, trying again". */
  stopAll: (onRetry?: (text: string) => void) => Promise<{ ok: boolean; text?: string; error?: string }>;
  readNow: () => Promise<{ ok: boolean; text?: string; error?: string }>;
  refresh: () => Promise<void>;
}

type StopResult = { ok: boolean; text?: string; error?: string };

const POLL_MS = 10_000;
const ACK_MS = 8_000;

export function useControl(subscribe: ((fn: (e: AeEvent) => void) => () => void) | null, enabled = true): Controls {
  const [state, setState] = useState<ControlState | null>(null);
  const [available, setAvailable] = useState(false);
  const [ack, setAck] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const ackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/a/control", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (r.status === 404) return setAvailable(false);
      // Anything else (a 5xx while Aetheris is wedged) keeps the Stop buttons: they matter most exactly then
      // (Ari, 2026-12-26: a page loaded while the orchestrator was wedged never showed them).
      if (!r.ok) return setAvailable(true);   // keep the last known state through a blip
      // Same state as last poll: keep the old object, so the 10 s poll doesn't re-render the whole app (Ari, 2026-12-25).
      const got = parseControl(await r.json());
      // the still-working lines are event-only: GET control never has them, keep the ones we have
      setState((cur) => {
        const next = { ...got, status: cur?.status ?? {} };
        return cur && JSON.stringify(cur) === JSON.stringify(next) ? cur : next;
      });
      setAvailable(true);
    } catch {
      /* offline: keep the last state */
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const t = setInterval(() => void (!document.hidden && refresh()), POLL_MS);
    const shown = () => void (!document.hidden && refresh());
    document.addEventListener("visibilitychange", shown);
    return () => (clearInterval(t), document.removeEventListener("visibilitychange", shown));
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled || !subscribe) return;
    return subscribe((e) => {
      if (e.kind === "control" && e.thread === "main") {
        setState((s) => applyControlEvent(s, e.data));
        setAvailable(true);
        // stale guard: a still-working line with no update for 120 s (a lost clear) goes
        if (e.data && typeof e.data === "object" && "status" in e.data) {
          if (statusTimer.current) clearTimeout(statusTimer.current);
          statusTimer.current = setTimeout(() => setState((s) => dropStatus(s, Date.now())), STATUS_STALE_MS + 1_000);
        }
      } else if (e.kind === "turn_end" && e.thread === "main") {
        setState((s) => dropStatus(s));
      } else if (e.kind === "notice" && e.id == null && e.thread === "main" && typeof e.data?.text === "string") {
        setAck(e.data.text);
        if (ackTimer.current) clearTimeout(ackTimer.current);
        ackTimer.current = setTimeout(() => setAck(null), ACK_MS);
      }
    });
  }, [enabled, subscribe]);
  useEffect(() => () => {
    if (ackTimer.current) clearTimeout(ackTimer.current);
    if (statusTimer.current) clearTimeout(statusTimer.current);
  }, []);

  // The latest state for a pending stop's "did it already take effect?" check (a hold event while a retry waits).
  const stateRef = useRef<ControlState | null>(null);
  useEffect(() => void (stateRef.current = state), [state]);
  // Aborted on unmount: a pending stop's retry loop ends and its in-flight request is cancelled (no requests from a
  // page that is gone, no setState after unmount).
  const life = useRef<AbortController | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    life.current = ac;
    return () => ac.abort();
  }, []);
  // One stop per target at a time: a second Stop (a double click, the header and the panel both) joins the pending
  // one instead of starting a second retry loop.
  const pending = useRef(new Map<string, { result: Promise<StopResult>; listeners: Set<(t: string) => void> }>());

  const run = useCallback(async <T,>(name: string, f: () => Promise<T>): Promise<T> => {
    setBusy(name);
    try {
      return await f();
    } finally {
      if (!life.current?.signal.aborted) setBusy(null);
    }
  }, []);
  const err = (d: Record<string, unknown>) => String(d.error ?? "That didn't work.");

  /** Runs a stop with retries, or joins the one already pending for the same target. */
  const stopOnce = useCallback((what: "stop" | "stop-agents", body: unknown, onRetry: ((t: string) => void) | undefined, finish: (o: StopOutcome) => StopResult) => {
    const url = what === "stop" ? "/api/a/control/hold" : "/api/a/control/stop-agents";
    const h0 = stateRef.current?.hold;
    // "stop" took effect when the hold went on after we started (or was re-set: a newer `since`).
    const done = what === "stop" ? () => {
      const h = stateRef.current?.hold;
      return !!h?.active && (!h0?.active || (h.since ?? 0) > (h0.since ?? 0));
    } : undefined;
    return joinStop(pending.current, what, onRetry, (notify) => run(what === "stop" ? "hold:stop" : "stop-agents", async () => {
      const signal = life.current?.signal;
      return finish(await stopWithRetry(what, (s) => sendJson(url, body, "POST", POST_TIMEOUT_MS, s), { signal, done, onRetry: notify }));
    }));
  }, [run]);

  const hold = useCallback((action: "stop" | "resume", reason?: string, onRetry?: (text: string) => void): Promise<StopResult> => {
    const body = { action, ...(reason?.trim() ? { reason: reason.trim() } : {}) };
    if (action === "resume") return run("hold:resume", async () => {
      const r = await sendJson("/api/a/control/hold", body, "POST", POST_TIMEOUT_MS, life.current?.signal);
      if (r.ok && r.data.hold) setState((s) => applyControlEvent(s, { hold: r.data.hold }));
      void refresh();
      if (!r.ok || r.data.ok === false) return { ok: false, error: typeof r.data.text === "string" && r.data.text ? r.data.text : err(r.data) };
      return { ok: true, text: String(r.data.text ?? "") || "Resumed." };
    });
    return stopOnce("stop", body, onRetry, (o) => {
      if (o.kind === "cancelled") return { ok: false, error: "Cancelled." };
      if (o.kind === "gave-up") return { ok: false, error: stopGaveUpText("stop") };
      void refresh();
      if (o.kind === "confirmed") return { ok: true, text: "Stopped: Aetheris is on hold (an earlier try got through)." };
      if (o.ok && o.data.hold) setState((s) => applyControlEvent(s, { hold: o.data.hold }));
      // the control service answers 200 with ok: false when it could do nothing (its text says why)
      if (!o.ok || o.data.ok === false) return { ok: false, error: stopErrorText(o.status, o.data) };
      return { ok: true, text: stopResult(o.data) };
    });
  }, [run, refresh, stopOnce]);

  const stopAll = useCallback((onRetry?: (text: string) => void) => stopOnce("stop-agents", { confirm: true }, onRetry, (o) => {
    if (o.kind === "cancelled") return { ok: false, error: "Cancelled." };
    if (o.kind === "gave-up") return { ok: false, error: stopGaveUpText("stop-agents") };
    void refresh();
    if (o.kind === "confirmed") return { ok: true, text: "Stopped." };
    // ok: false = the control service killed what it could but some processes are left (its text says so)
    if (!o.ok || o.data.ok === false) return { ok: false, error: stopErrorText(o.status, o.data) };
    return { ok: true, text: String(o.data.text ?? "") };
  }), [refresh, stopOnce]);

  const readNow = useCallback(() => run("read-now", async () => {
    const r = await sendJson("/api/a/control/read-now", {}, "POST", POST_TIMEOUT_MS);
    void refresh();
    return r.ok ? { ok: true, text: String(r.data.text ?? "") } : { ok: false, error: err(r.data) };
  }), [run, refresh]);

  return { state, available: enabled && available, ack, busy, hold, stopAll, readNow, refresh };
}

/** The web server waits up to 25 s on the control service (lib/backend.ts CONTROL_TIMEOUT_MS); a little more here. */
const POST_TIMEOUT_MS = 32_000;

export const ControlContext = createContext<Controls | null>(null);
export const useControls = () => useContext(ControlContext);
