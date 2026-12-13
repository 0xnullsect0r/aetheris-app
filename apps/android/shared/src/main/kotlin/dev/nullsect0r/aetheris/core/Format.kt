// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

object Format {
    /** Thread list time: "now", "5 min", "3 h", "Yesterday", "Mon", "Dec 3", "Dec 3, 2025". */
    fun relative(ts: Double, nowMs: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String {
        if (ts <= 0) return ""
        val then = Instant.ofEpochMilli((ts * 1000).toLong())
        val now = Instant.ofEpochMilli(nowMs)
        val secs = (nowMs - then.toEpochMilli()) / 1000
        if (secs < 60) return "now"
        if (secs < 3600) return "${secs / 60} min"
        val d0 = then.atZone(zone).toLocalDate()
        val d1 = now.atZone(zone).toLocalDate()
        val days = ChronoUnit.DAYS.between(d0, d1)
        return when {
            days == 0L -> "${secs / 3600} h"
            days == 1L -> "Yesterday"
            days < 7 -> d0.format(DateTimeFormatter.ofPattern("EEE", Locale.getDefault()))
            d0.year == d1.year -> d0.format(DateTimeFormatter.ofPattern("MMM d", Locale.getDefault()))
            else -> d0.format(DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.getDefault()))
        }
    }

    /** "14:05" for a message's time. */
    fun clock(ts: Double, zone: ZoneId = ZoneId.systemDefault()): String =
        Instant.ofEpochMilli((ts * 1000).toLong()).atZone(zone).format(DateTimeFormatter.ofPattern("HH:mm"))
}

/** The running turn's word, Claude Code style. "Combobulating" always comes first. */
object Gerunds {
    val words = listOf(
        "Combobulating", "Pondering", "Noodling", "Percolating", "Ruminating", "Cogitating",
        "Mulling", "Tinkering", "Brewing", "Musing", "Wrangling", "Simmering", "Untangling", "Conjuring",
    )

    /** The word shown [elapsedS] seconds into a turn: a new one every [everyS] seconds. */
    fun at(elapsedS: Long, everyS: Long = 4): String = words[((elapsedS.coerceAtLeast(0) / everyS) % words.size).toInt()]
}
