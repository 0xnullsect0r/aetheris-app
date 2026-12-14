// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
/**
 * The weekly subscription usage the brain paces (docs/protocol.md, "Usage"): carried on the main
 * thread object as `usage`. Pure helpers for the widget and the details panel.
 */
export type UsageLevel = "green" | "yellow" | "orange" | "red";

export interface UsageQueueItem { kind?: string; project?: string; why?: string; at?: number }

export interface Usage {
  enabled: boolean;
  known: boolean;
  level: UsageLevel;
  /** Week used, percent. */
  used: number | null;
  /** Pace: where usage may be by now, percent of the week's budget. */
  budget: number | null;
  day?: number | null;
  resets_at: number | null;
  source?: string | null;
  /** The Fable model's own bucket, percent. */
  fable?: number | null;
  as_of?: number | null;
  max_running: number;
  queued: number;
  queue?: UsageQueueItem[];
  priority_projects?: string[];
  priority_chosen?: boolean;
  overrides?: Record<string, number>;
  /** The level's rule for non-priority projects: keep running, or pause until green. */
  non_priority?: "run" | "pause" | string;
  /** Projects the budget paused (resume when the level allows), in priority order. */
  budget_paused?: string[];
  /** Config: the order projects get throttled in (read-only). */
  throttle_order?: string[];
  line?: string;
  error?: string | null;
}

export type UsageAction =
  | { action: "refresh" }
  | { action: "set"; percent: number }
  | { action: "override"; project: string; hours?: number }
  | { action: "clear-override"; project: string }
  | { action: "clear-queue" }
  | { action: "priorities"; projects: string[] };

/** A usage object worth showing (absent on older servers, or the governor is off). */
export function shownUsage(u: Usage | null | undefined): Usage | null {
  return u && u.enabled ? u : null;
}

export const LEVEL_WORD: Record<UsageLevel, string> = { green: "On pace", yellow: "A little ahead", orange: "Ahead of pace", red: "Over pace" };

/** "42%" or "–%" when unknown. */
export function pct(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? "–%" : `${Math.round(n)}%`;
}

/** Bar geometry, clamped to 0–100: the used fill and the pace marker. */
export function barParts(u: Pick<Usage, "used" | "budget">): { fill: number; pace: number | null } {
  const c = (n: number) => Math.max(0, Math.min(100, n));
  return { fill: u.used == null ? 0 : c(u.used), pace: u.budget == null ? null : c(u.budget) };
}

/** "Sun 7:00 AM" in the viewer's locale and zone; "" when unknown. */
export function resetsText(resetsAt: number | null | undefined, locale?: string, timeZone?: string): string {
  if (!resetsAt) return "";
  const d = new Date(resetsAt * 1000);
  const day = d.toLocaleDateString(locale ?? "en-US", { weekday: "short", timeZone });
  const time = d.toLocaleTimeString(locale ?? "en-US", { hour: "numeric", minute: "2-digit", timeZone });
  return `${day} ${time}`;
}

/** The one-line summary for the compact widget. */
export function usageSummary(u: Usage, locale?: string, timeZone?: string): string {
  const parts = [u.known ? `${pct(u.used)} of the week` : "Week usage unknown"];
  const r = resetsText(u.resets_at, locale, timeZone);
  if (r) parts.push(`resets ${r}`);
  parts.push(`up to ${u.max_running} ${u.max_running === 1 ? "agent" : "agents"}`);
  if (u.queued) parts.push(`${u.queued} queued`);
  return parts.join(" · ");
}

/** Move one key up (-1) or down (+1) in an ordered list; out-of-range moves are no-ops. */
export function moveItem(list: string[], key: string, dir: -1 | 1): string[] {
  const i = list.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const out = list.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Toggle a key in the ordered priority list: added at the end, removed in place. */
export function toggleItem(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

/** The project key of a thread id ("project:lapboard" -> "lapboard"). */
export const projectKey = (threadId: string) => (threadId.startsWith("project:") ? threadId.slice(8) : threadId);

/** The first-run priority question: due when the instance paces usage, nobody chose yet, and not snoozed. */
export function priorityQuestionDue(u: Usage | null, snoozedUntil: number, now = Date.now()): boolean {
  return !!u && u.enabled && u.priority_chosen === false && now >= snoozedUntil;
}
