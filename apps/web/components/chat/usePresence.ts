// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect } from "react";

/** A tab counts as in use this long after the owner's last input in it. */
export const PRESENCE_IDLE_MS = 2 * 60_000;
/** Heartbeat interval while in use (the server holds for 3 minutes after the last one). */
export const PRESENCE_EVERY_MS = 60_000;

/**
 * Pure rule (tested): is the owner actively using this tab? Visible, focused, and touched (keys, pointer,
 * scroll, touch) within PRESENCE_IDLE_MS. A tab left open on another screen doesn't hold the phone.
 */
export function inUse(s: { visible: boolean; focused: boolean; lastInput: number; now: number }): boolean {
  return s.visible && s.focused && s.now - s.lastInput < PRESENCE_IDLE_MS;
}

/** What to send on this tick: "active" (heartbeat), "inactive" (once, on stopping), or nothing. */
export function presenceStep(using: boolean, sentActive: boolean, lastSent: number, now: number): "active" | "inactive" | null {
  if (using && (!sentActive || now - lastSent >= PRESENCE_EVERY_MS)) return "active";
  if (!using && sentActive) return "inactive";
  return null;
}

/**
 * Tells the server while the owner is using this web tab (docs/protocol.md, "Presence"): POST
 * /api/device/presence {"client": "web", "active": …} with the session cookie. While it is active, the owner's
 * phone, watch and desktop hold their notifications. Closing the tab releases at once (sendBeacon).
 */
export function usePresence() {
  useEffect(() => {
    let lastInput = Date.now();
    let sentActive = false;
    let lastSent = 0;
    const send = (active: boolean) => {
      sentActive = active;
      lastSent = Date.now();
      void fetch("/api/device/presence", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client: "web", active }), keepalive: true }).catch(() => {});
    };
    const tick = () => {
      const now = Date.now();
      const step = presenceStep(inUse({ visible: document.visibilityState === "visible", focused: document.hasFocus(), lastInput, now }), sentActive, lastSent, now);
      if (step) send(step === "active");
    };
    const input = () => {
      const was = inUse({ visible: true, focused: true, lastInput, now: Date.now() });
      lastInput = Date.now();
      if (!was || !sentActive) tick();   // coming back: tell at once, not at the next tick
    };
    const leave = () => {
      if (!sentActive) return;
      sentActive = false;
      navigator.sendBeacon?.("/api/device/presence", new Blob([JSON.stringify({ client: "web", active: false })], { type: "text/plain" }));
    };
    const events = ["keydown", "pointerdown", "pointermove", "wheel", "touchstart", "scroll"] as const;
    for (const e of events) window.addEventListener(e, input, { passive: true, capture: true });
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    window.addEventListener("blur", tick);
    window.addEventListener("pagehide", leave);
    const t = setInterval(tick, 15_000);
    tick();
    return () => {
      clearInterval(t);
      for (const e of events) window.removeEventListener(e, input, { capture: true });
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
      window.removeEventListener("blur", tick);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);
}
