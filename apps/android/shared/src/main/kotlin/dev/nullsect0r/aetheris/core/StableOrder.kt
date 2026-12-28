// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
package dev.nullsect0r.aetheris.core

/**
 * The thread list re-sorts by activity on every status tick; a LazyColumn anchors its scroll to the first visible
 * item's key, so a re-sort moved the list under your thumb while you scrolled. While the list is scrolled away from
 * the top the screen keeps the order it had (`frozen`): rows still update in place, rows that are gone drop out, a
 * new row goes right after the row it follows in the live order. Back at the top the live order applies. Pure.
 */
object StableOrder {
    fun <T> keep(live: List<T>, key: (T) -> String, frozen: List<String>?): List<T> {
        if (frozen == null) return live
        val byKey = live.associateBy(key)
        val out = frozen.filter { it in byKey }.toMutableList()
        val placed = out.toHashSet()
        var prev: String? = null
        for (t in live) {
            val k = key(t)
            if (k !in placed) {
                out.add(if (prev == null) 0 else out.indexOf(prev) + 1, k)
                placed.add(k)
            }
            prev = k
        }
        return out.map { byKey.getValue(it) }
    }
}
