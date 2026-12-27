// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

/**
 * What a question card, notification or watch sends as an answer (POST questions/<qid>/answer). Owner answers were
 * recorded as "?", "/", "K", "n" (2026-12-26): stray keys and system-generated smart replies, sent as if they were
 * answers. A tapped option sends its full text exactly; a typed answer needs real words; a lone character is never
 * sent. Mirrors the web app's lib/answers.ts.
 */
object Answers {
    /** The answer "Use the recommendation" sends for a question without options. */
    const val RECOMMENDATION = "Go with your recommendation."

    private val NUMBER = Regex("""^#?(\d{1,2})[.)]?$""")
    private val WORDISH = Regex("""[\p{L}\p{N}]""")

    /** Why a typed answer can't be sent, or null when it can. A bare option number ("2") is fine: the backend maps it. */
    fun problem(text: String, options: List<String> = emptyList()): String? {
        val t = text.trim()
        if (t.isEmpty()) return "Write an answer first."
        if (t in options) return null
        NUMBER.matchEntire(t)?.let { m -> if (options.isNotEmpty() && m.groupValues[1].toInt() in 1..options.size) return null }
        if (t.codePointCount(0, t.length) < 2 || !WORDISH.containsMatchIn(t)) {
            return if (options.isNotEmpty()) "Tap an option, or write a few words." else "Write a few words, or use the recommendation."
        }
        return null
    }

    /** The text to send for a typed answer, or null when it must not be sent. */
    fun typed(text: String, options: List<String> = emptyList()): String? = if (problem(text, options) == null) text.trim() else null

    /** The text a tapped option sends: exactly the option. */
    fun option(options: List<String>, i: Int): String? = options.getOrNull(i)?.takeIf { it.isNotBlank() }
}
