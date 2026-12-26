// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { sendJson } from "@/components/api";
import { applyControlEvent, parseControl, retryableStop, STOP_RETRIES, STOP_RETRY_MS, stopGaveUpText, stopResult, stopRetryText, type ControlState } from "@/lib/control";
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

const POLL_MS = 10_000;
const ACK_MS = 8_000;

export function useControl(subscribe: ((fn: (e: AeEvent) => void) => () => void) | null, enabled = true): Controls {
  const [state, setState] = useState<ControlState | null>(null);
  const [available, setAvailable] = useState(false);
  const [ack, setAck] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const ackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/a/control", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (r.status === 404) return setAvailable(false);
      // Anything else (a 5xx while Aetheris is wedged) keeps the Stop buttons: they matter most exactly then
      // (Ari, 2026-12-26: a page loaded while the orchestrator was wedged never showed them).
      if (!r.ok) return setAvailable(true);   // keep the last known state through a blip
      // Same state as last poll: keep the old object, so the 10 s poll doesn't re-render the whole app (Ari, 2026-12-25).
      const next = parseControl(await r.json());
      setState((cur) => (cur && JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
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
      } else if (e.kind === "notice" && e.id == null && e.thread === "main" && typeof e.data?.text === "string") {
        setAck(e.data.text);
        if (ackTimer.current) clearTimeout(ackTimer.current);
        ackTimer.current = setTimeout(() => setAck(null), ACK_MS);
      }
    });
  }, [enabled, subscribe]);
  useEffect(() => () => void (ackTimer.current && clearTimeout(ackTimer.current)), []);

  const run = useCallback(async <T,>(name: string, f: () => Promise<T>): Promise<T> => {
    setBusy(name);
    try {
      return await f();
    } finally {
      setBusy(null);
    }
  }, []);
  const err = (d: Record<string, unknown>) => String(d.error ?? "That didn't work.");

  const hold = useCallback((action: "stop" | "resume", reason?: string, onRetry?: (text: string) => void) => run(`hold:${action}`, async () => {
    const body = { action, ...(reason?.trim() ? { reason: reason.trim() } : {}) };
    const r = action === "stop" ? await stopWithRetry("stop", body, onRetry) : { ...(await sendJson("/api/a/control/hold", body, "POST", POST_TIMEOUT_MS)), gaveUp: false };
    if (r.gaveUp) return { ok: false, error: stopGaveUpText("stop") };
    if (r.ok && r.data.hold) setState((s) => applyControlEvent(s, { hold: r.data.hold }));
    void refresh();
    // the control service answers 200 with ok: false when it could do nothing (its text says why)
    if (!r.ok || r.data.ok === false) return { ok: false, error: typeof r.data.text === "string" && r.data.text ? r.data.text : err(r.data) };
    return { ok: true, text: action === "stop" ? stopResult(r.data) : String(r.data.text ?? "") || "Resumed." };
  }), [run, refresh]);

  const stopAll = useCallback((onRetry?: (text: string) => void) => run("stop-agents", async () => {
    const r = await stopWithRetry("stop-agents", { confirm: true }, onRetry);
    if (r.gaveUp) return { ok: false, error: stopGaveUpText("stop-agents") };
    void refresh();
    // ok: false with a text = the control service killed what it could but some processes are left: say so
    if (r.ok && r.data.ok === false && typeof r.data.text === "string") return { ok: false, error: r.data.text };
    return r.ok ? { ok: true, text: String(r.data.text ?? "") } : { ok: false, error: err(r.data) };
  }), [run, refresh]);

  const readNow = useCallback(() => run("read-now", async () => {
    const r = await sendJson("/api/a/control/read-now", {}, "POST", POST_TIMEOUT_MS);
    void refresh();
    return r.ok ? { ok: true, text: String(r.data.text ?? "") } : { ok: false, error: err(r.data) };
  }), [run, refresh]);

  return { state, available: enabled && available, ack, busy, hold, stopAll, readNow, refresh };
}

/** The web server waits up to 25 s on the control service (lib/backend.ts CONTROL_TIMEOUT_MS); a little more here. */
const POST_TIMEOUT_MS = 32_000;

/** POST a stop; when it can't get through (unreachable, timed out, 502/504) say so via onRetry and try again every
 * 5 s, up to STOP_RETRIES times. Stops are safe to repeat. */
async function stopWithRetry(what: "stop" | "stop-agents", body: unknown, onRetry?: (text: string) => void) {
  const url = what === "stop" ? "/api/a/control/hold" : "/api/a/control/stop-agents";
  for (let attempt = 1; ; attempt++) {
    const r = await sendJson(url, body, "POST", POST_TIMEOUT_MS);
    if (!retryableStop(r.status)) return { ...r, gaveUp: false };
    if (attempt >= STOP_RETRIES) return { ...r, gaveUp: true };
    onRetry?.(stopRetryText(what, r.status, attempt));
    await new Promise((ok) => setTimeout(ok, STOP_RETRY_MS));
  }
}

export const ControlContext = createContext<Controls | null>(null);
export const useControls = () => useContext(ControlContext);
