// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * The prompt box's per-thread history, as in a shell: ↑ recalls older messages, ↓ walks back to
 * newer ones and finally to the draft that was there before. Pure; the component stores
 * `entries` (oldest first) per thread.
 */

export const HISTORY_MAX = 50;

export interface HistoryCursor {
  /** Index into entries while browsing, null when editing the draft. */
  index: number | null;
  /** The draft the owner had before pressing ↑. */
  draft: string;
}

export const freshCursor = (): HistoryCursor => ({ index: null, draft: "" });

/** Adds a sent message (blank and immediate repeats are skipped), keeping the newest `max`. */
export function pushHistory(entries: string[], text: string, max = HISTORY_MAX): string[] {
  const t = text.trim();
  if (!t || entries.at(-1) === t) return entries;
  return [...entries, t].slice(-max);
}

/** ↑: the previous entry, or null when there is nothing older. */
export function historyUp(entries: string[], c: HistoryCursor, current: string): { cursor: HistoryCursor; text: string } | null {
  if (!entries.length) return null;
  if (c.index == null) return { cursor: { index: entries.length - 1, draft: current }, text: entries[entries.length - 1] };
  if (c.index === 0) return null;
  return { cursor: { ...c, index: c.index - 1 }, text: entries[c.index - 1] };
}

/** ↓: the next entry, then the saved draft; null when not browsing. */
export function historyDown(entries: string[], c: HistoryCursor): { cursor: HistoryCursor; text: string } | null {
  if (c.index == null) return null;
  if (c.index >= entries.length - 1) return { cursor: freshCursor(), text: c.draft };
  return { cursor: { ...c, index: c.index + 1 }, text: entries[c.index + 1] };
}

/** Parses stored history defensively (localStorage may hold anything). */
export function readHistory(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-HISTORY_MAX) : [];
  } catch {
    return [];
  }
}
