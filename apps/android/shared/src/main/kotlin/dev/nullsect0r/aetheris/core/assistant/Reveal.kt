// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

import kotlin.math.ceil

/**
 * The reply types out as it is spoken (Ari, 2026-12-23): how much of a sentence to show when [fraction] of its audio
 * has played, always ending on a whole word (no half words flickering). Paced by playback position for the server's
 * voice, and by the phone voice's own word callbacks otherwise.
 */
object Reveal {
    fun upTo(text: String, fraction: Double): String {
        if (fraction <= 0.0 || text.isEmpty()) return ""
        if (fraction >= 1.0) return text
        var n = ceil(text.length * fraction).toInt().coerceIn(0, text.length)
        while (n < text.length && !text[n].isWhitespace()) n++   // finish the word being said
        return text.substring(0, n).trimEnd()
    }

    /** A range the phone's voice reports in the text it was given (respelled names) as a fraction of that text. */
    fun fraction(spokenEnd: Int, spokenLength: Int): Double = if (spokenLength <= 0) 1.0 else spokenEnd.toDouble() / spokenLength
}
