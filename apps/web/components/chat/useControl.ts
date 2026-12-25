// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { postJson } from "@/components/api";
import { applyControlEvent, parseControl, type ControlState } from "@/lib/control";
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
  hold: (action: "stop" | "resume", reason?: string) => Promise<{ ok: boolean; error?: string }>;
  /** Asks which agents a bulk stop would end (the 409's would_stop), without stopping anything. */
  previewStopAll: () => Promise<{ ok: boolean; ids: string[]; error?: string }>;
  stopAll: () => Promise<{ ok: boolean; text?: string; error?: string }>;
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
      if (!r.ok) return;   // keep the last known state through a blip
      setState(parseControl(await r.json()));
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

  const hold = useCallback((action: "stop" | "resume", reason?: string) => run(`hold:${action}`, async () => {
    const r = await postJson("/api/a/control/hold", { action, ...(reason?.trim() ? { reason: reason.trim() } : {}) });
    if (r.ok && r.data.hold) setState((s) => applyControlEvent(s, { hold: r.data.hold }));
    void refresh();
    return r.ok ? { ok: true } : { ok: false, error: err(r.data) };
  }), [run, refresh]);

  const previewStopAll = useCallback(() => run("preview", async () => {
    const r = await postJson("/api/a/control/stop-agents", {});
    const ids = Array.isArray(r.data.would_stop) ? r.data.would_stop.filter((x): x is string => typeof x === "string") : [];
    if (r.status === 409 || r.ok) return { ok: true, ids };
    return { ok: false, ids: [], error: err(r.data) };
  }), [run]);

  const stopAll = useCallback(() => run("stop-agents", async () => {
    const r = await postJson("/api/a/control/stop-agents", { confirm: true });
    void refresh();
    return r.ok ? { ok: true, text: String(r.data.text ?? "") } : { ok: false, error: err(r.data) };
  }), [run, refresh]);

  const readNow = useCallback(() => run("read-now", async () => {
    const r = await postJson("/api/a/control/read-now", {});
    void refresh();
    return r.ok ? { ok: true, text: String(r.data.text ?? "") } : { ok: false, error: err(r.data) };
  }), [run, refresh]);

  return { state, available: enabled && available, ack, busy, hold, previewStopAll, stopAll, readNow, refresh };
}

export const ControlContext = createContext<Controls | null>(null);
export const useControls = () => useContext(ControlContext);
