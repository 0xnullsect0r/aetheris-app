// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Live lists (the rail, the Workers list) re-sort by activity on every status tick. Moving a keyed DOM node that
 * holds focus (the row you clicked) makes React re-focus it and reset its ancestors' scrollTop: the list jumped back
 * while you scrolled. So rows stay in a stable DOM order (by key) and show the live order through CSS `order` in a
 * flex column: nodes never move, the scroll position and focus stay. Pure.
 */
export function stableOrder<T>(items: readonly T[], key: (t: T) => string): { item: T; key: string; order: number }[] {
  return items
    .map((item, order) => ({ item, key: key(item), order }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.order - b.order));
}
