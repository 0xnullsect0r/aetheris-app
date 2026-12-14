// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.UsageInfo
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt

/** The weekly usage budget's words and the priority list's edits (pure, unit-tested). */
object Usage {
    /** The usage to show: the main thread's, when the server has it and it's on. */
    fun of(threads: List<ThreadInfo>): UsageInfo? = threads.firstOrNull { it.isMain }?.usage?.takeIf { it.enabled }

    /** "42%", or "—%" when not known. */
    fun percent(u: UsageInfo): String = u.used?.takeIf { u.known }?.let { "${it.roundToInt().coerceIn(0, 999)}%" } ?: "—%"

    /** green · yellow · orange · red; anything else reads as green. */
    fun level(level: String?): String = when (level) { "yellow", "orange", "red" -> level; else -> "green" }

    fun levelWord(level: String?): String = when (level(level)) {
        "yellow" -> "A little ahead"
        "orange" -> "Ahead of pace"
        "red" -> "Over pace"
        else -> "On pace"
    }

    /** A percent as a 0..1 fraction of a bar. */
    fun fraction(pct: Double?): Float = ((pct ?: 0.0) / 100.0).coerceIn(0.0, 1.0).toFloat()

    /** "Resets Sun 7:00 AM" in the phone's zone, or null without a time. */
    fun resets(resetsAt: Double?, zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String? {
        if (resetsAt == null || resetsAt <= 0) return null
        val t = Instant.ofEpochSecond(resetsAt.toLong()).atZone(zone)
        return "Resets " + DateTimeFormatter.ofPattern("EEE h:mm a", locale).format(t)
    }

    /** "Up to 3 agents at once". */
    fun agents(n: Int): String = "Up to $n ${if (n == 1) "agent" else "agents"} at once"

    /** An override's end: "until 7:00 PM" today, else "until Mon 7:00 PM". */
    fun until(at: Double, now: Double, zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String {
        val t = Instant.ofEpochSecond(at.toLong()).atZone(zone)
        val sameDay = t.toLocalDate() == Instant.ofEpochSecond(now.toLong()).atZone(zone).toLocalDate()
        return "until " + DateTimeFormatter.ofPattern(if (sameDay) "h:mm a" else "EEE h:mm a", locale).format(t)
    }

    /** "project:lapboard" → "lapboard"; other ids → null. */
    fun key(threadId: String): String? = threadId.removePrefix("project:").takeIf { threadId.startsWith("project:") && it.isNotEmpty() }

    /** Valid set-usage input: a number 0..100. */
    fun parsePercent(s: String): Double? = s.trim().removeSuffix("%").trim().toDoubleOrNull()?.takeIf { it in 0.0..100.0 }

    // ---- the priority list: an ordered selection

    fun toggle(order: List<String>, key: String): List<String> = if (key in order) order - key else order + key

    fun moveUp(order: List<String>, key: String): List<String> {
        val i = order.indexOf(key)
        if (i <= 0) return order
        return order.toMutableList().apply { add(i - 1, removeAt(i)) }
    }

    fun moveDown(order: List<String>, key: String): List<String> {
        val i = order.indexOf(key)
        if (i < 0 || i >= order.size - 1) return order
        return order.toMutableList().apply { add(i + 1, removeAt(i)) }
    }

    /**
     * The picker's rows: the checked keys in priority order, then the rest (live projects before
     * archived ones). Keys the instance no longer lists stay, so saving doesn't silently drop them.
     */
    data class Row(val key: String, val title: String, val checked: Boolean, val archived: Boolean)

    fun rows(order: List<String>, threads: List<ThreadInfo>): List<Row> {
        val projects = threads.mapNotNull { t -> key(t.id)?.let { k -> Triple(k, t.title.ifBlank { t.project ?: k }, t.archived) } }
        val byKey = projects.associateBy { it.first }
        val checked = order.map { k -> byKey[k].let { Row(k, it?.second ?: k, true, it?.third ?: false) } }
        val rest = projects.filter { it.first !in order }.sortedBy { it.third }.map { Row(it.first, it.second, false, it.third) }
        return checked + rest
    }
}
