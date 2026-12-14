// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * The command palette's fuzzy match: the query's characters in order (case-insensitive), scored
 * so that a prefix, word starts and runs of consecutive characters beat scattered hits. Pure.
 */

export interface FuzzyHit {
  score: number;
  /** Indices of `text` that matched, for highlighting. */
  indices: number[];
}

const isBoundary = (text: string, i: number) => i === 0 || /[\s\-_/:.·()[\]]/.test(text[i - 1]) || (/[a-z]/.test(text[i - 1]) && /[A-Z]/.test(text[i]));

/** Null when `query` is not a subsequence of `text`. An empty query matches everything with score 0. */
export function fuzzy(query: string, text: string): FuzzyHit | null {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return { score: 0, indices: [] };
  const t = text.toLowerCase();
  // Exact substring: the best possible kind of hit, scored by where it starts.
  const at = t.indexOf(q);
  if (at >= 0) {
    const indices = Array.from({ length: q.length }, (_, k) => at + k);
    return { score: 1000 - at * 2 + (isBoundary(text, at) ? 200 : 0) + (at === 0 ? 300 : 0) - (t.length - q.length) * 0.5, indices };
  }
  return walk(q, text, t, true) ?? walk(q, text, t, false);
}

/**
 * The query as a subsequence of `t`. With `jump`, a non-consecutive character prefers a later
 * word start (that can strand later characters, so the caller retries without it).
 */
function walk(q: string, text: string, t: string, jump: boolean): FuzzyHit | null {
  const indices: number[] = [];
  let score = 0;
  let from = 0;
  let prev = -2;
  for (const ch of q) {
    if (ch === " ") continue;
    let i = t.indexOf(ch, from);
    if (i < 0) return null;
    if (jump && i !== prev + 1) {
      let j = i;
      while (j >= 0 && !isBoundary(text, j)) j = t.indexOf(ch, j + 1);
      if (j >= 0) i = j;
    }
    if (i === prev + 1) score += 15;
    if (isBoundary(text, i)) score += 10;
    if (i === 0) score += 20;
    score -= Math.min(10, i - prev - 1);
    indices.push(i);
    prev = i;
    from = i + 1;
  }
  return { score: score - t.length * 0.1, indices };
}

/** Items that match, best first (ties keep their order). `key` gives the text to match. */
export function rank<T>(items: T[], query: string, key: (item: T) => string): { item: T; hit: FuzzyHit }[] {
  const out: { item: T; hit: FuzzyHit; i: number }[] = [];
  items.forEach((item, i) => {
    const hit = fuzzy(query, key(item));
    if (hit) out.push({ item, hit, i });
  });
  out.sort((a, b) => b.hit.score - a.hit.score || a.i - b.i);
  return out.map(({ item, hit }) => ({ item, hit }));
}
