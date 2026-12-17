// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

/**
 * The brain's background inputs (worker events, host events) in a conversation: one readable line for the
 * collapsed row, and consecutive identical ones folded into one with a count. Same rules as the web
 * (apps/web/lib/workspace.ts: systemPreview, groupRepeats).
 */
object SystemEvents {
    private val bullet = Regex("""^[-*•]\s+\S""")
    private val instruction = Regex("""^(verify|check|reply|ask|answer|tell|do not|don't|never|use|call|if |when |project that says)""", RegexOption.IGNORE_CASE)
    private val event = Regex(
        """\b(agent|worker|thread)('s)?\b.*\b(sent|asked|reports?|finished|exited|stopped|is waiting|waits|failed|went|came)\b|\b(is back|is down|went down|failed|unreachable|restarted|took over)\b""",
        RegexOption.IGNORE_CASE,
    )

    /** The bullet that says what happened (an agent's note, a host event), not the brain's instructions. */
    fun preview(text: String, max: Int = 140): String {
        val bullets = text.lines().map { it.trim() }.filter { bullet.containsMatchIn(it) }.map { it.replaceFirst(Regex("""^[-*•]\s+"""), "") }
        val pick = bullets.firstOrNull { event.containsMatchIn(it) && !instruction.containsMatchIn(it) }
            ?: bullets.firstOrNull { !instruction.containsMatchIn(it) } ?: bullets.firstOrNull()
        val s = (pick ?: text.replaceFirst(Regex("""^\s*\(system:[^)]*\)\s*""", RegexOption.IGNORE_CASE), "")).replace(Regex("""\s+"""), " ").trim()
        return if (s.length > max) s.take(max - 1).trimEnd() + "…" else s
    }

    /** A thread list's last-message preview: a background input reads "Worker events · <what happened>". */
    fun listPreview(preview: String?): String? =
        preview?.let { if (Regex("""^\s*\(system:""", RegexOption.IGNORE_CASE).containsMatchIn(it)) "Worker events · ${preview(it)}" else it }

    /** A run of identical messages folded into its latest one. */
    data class Repeated(val count: Int, val firstTs: Double)

    /** Consecutive items whose [textOf] is equal (non-null) become the latest one with a [Repeated]. */
    fun <T> group(items: List<T>, textOf: (T) -> String?, tsOf: (T) -> Double): List<Pair<T, Repeated?>> {
        val out = ArrayList<Pair<T, Repeated?>>(items.size)
        for (it in items) {
            val t = textOf(it)?.trim()
            val prev = out.lastOrNull()
            val pt = prev?.let { p -> textOf(p.first)?.trim() }
            if (t != null && pt != null && t == pt) {
                val r = prev.second ?: Repeated(1, tsOf(prev.first))
                out[out.size - 1] = it to Repeated(r.count + 1, r.firstTs)
            } else out += it to null
        }
        return out
    }

    /** "×3 · 18:10–18:42" (one time when they share the minute), else the time. */
    fun stamp(ts: Double, repeat: Repeated?, clock: (Double) -> String): String {
        if (repeat == null) return clock(ts)
        val a = clock(repeat.firstTs)
        val b = clock(ts)
        return "×${repeat.count} · " + if (a == b) b else "$a–$b"
    }
}
