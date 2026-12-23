// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant.actions

/** Results the brain reads back, phrased the way they'd be said. */
object Spoken {
    fun duration(secs: Int): String {
        val h = secs / 3600; val m = secs % 3600 / 60; val s = secs % 60
        val parts = buildList {
            if (h > 0) add(plural(h, "hour"))
            if (m > 0) add(plural(m, "minute"))
            if (s > 0) add(plural(s, "second"))
        }
        return parts.joinToString(" and ")
    }

    fun clock(h: Int, m: Int): String {
        val h12 = if (h % 12 == 0) 12 else h % 12
        return "$h12" + (if (m == 0) "" else ":%02d".format(m)) + if (h < 12) " am" else " pm"
    }

    private fun plural(n: Int, w: String) = "$n $w" + if (n == 1) "" else "s"
}

/** Pick the installed app a spoken name means: exact label, then a label that starts with it, then one containing it. */
object AppMatch {
    fun best(spoken: String, apps: List<Pair<String, String>>): Pair<String, String>? {
        val q = norm(spoken)
        if (q.isEmpty()) return null
        return apps.firstOrNull { norm(it.first) == q }
            ?: apps.filter { norm(it.first).startsWith(q) }.minByOrNull { it.first.length }
            ?: apps.filter { norm(it.first).contains(q) }.minByOrNull { it.first.length }
            ?: apps.filter { q.contains(norm(it.first)) && norm(it.first).length >= 3 }.maxByOrNull { it.first.length }
    }

    private fun norm(s: String) = s.lowercase().replace(Regex("[^a-z0-9]"), "")
}
