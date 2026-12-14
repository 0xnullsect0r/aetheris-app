// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
/**
 * "Quiet": nobody is looking. The tab is hidden, or there was no pointer/key/scroll/focus input for
 * IDLE_MS. While quiet, <html data-quiet> pauses every CSS animation (globals.css) and the spinner
 * tickers slow to one update a second (idle) or stop (hidden). The app stays live (events still
 * arrive and render); it just stops repainting for show. Wakes on the next input or when the tab
 * shows again.
 */
import { useSyncExternalStore } from "react";

export const IDLE_MS = 60_000;
export type Quiet = "awake" | "idle" | "hidden";

let state: Quiet = "awake";
let timer: ReturnType<typeof setTimeout> | null = null;
let started = false;
const subs = new Set<() => void>();

function set(next: Quiet) {
  if (next === state) return;
  state = next;
  if (typeof document !== "undefined") {
    if (next === "awake") delete document.documentElement.dataset.quiet;
    else document.documentElement.dataset.quiet = next;
  }
  for (const f of subs) f();
}

function arm() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => set(document.hidden ? "hidden" : "idle"), IDLE_MS);
}

function wake() {
  if (document.hidden) return;
  set("awake");
  arm();
}

function start() {
  if (started || typeof document === "undefined") return;
  started = true;
  const opts = { passive: true, capture: true } as const;
  for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focusin"]) window.addEventListener(ev, wake, opts);
  document.addEventListener("visibilitychange", () => (document.hidden ? set("hidden") : wake()));
  if (document.hidden) set("hidden");
  else arm();
}

function subscribe(f: () => void) {
  start();
  subs.add(f);
  return () => void subs.delete(f);
}

export function useQuiet(): Quiet {
  return useSyncExternalStore(subscribe, () => state, () => "awake");
}

/** The ticker period for a wanted period: as asked while awake, 1 s while idle, off (0) while hidden. */
export function tickPeriod(wanted: number, q: Quiet): number {
  if (q === "hidden") return 0;
  if (q === "idle") return Math.max(wanted, 1000);
  return wanted;
}
