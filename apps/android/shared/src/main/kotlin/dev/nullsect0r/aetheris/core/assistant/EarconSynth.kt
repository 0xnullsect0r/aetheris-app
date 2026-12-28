// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * The assistant's cues as sound (docs/PLAN-ASSISTANT.md, M4 "Earcons"), made in code: short sine notes with a
 * soft attack and an exponential decay, a little second harmonic for warmth. No audio assets.
 */
object EarconSynth {
    const val RATE = 44_100

    enum class Cue { LISTENING, HEARD, CLOSED }

    /** One note: frequency (Hz), start and length (ms). */
    data class Note(val hz: Double, val startMs: Int, val ms: Int)

    /** Rising for listening (E5 → B5), one soft note for heard (A5), falling for closed (B5 → E5). */
    fun notes(cue: Cue): List<Note> = when (cue) {
        Cue.LISTENING -> listOf(Note(659.25, 0, 140), Note(987.77, 90, 200))
        Cue.HEARD -> listOf(Note(880.0, 0, 120))
        Cue.CLOSED -> listOf(Note(987.77, 0, 140), Note(659.25, 90, 220))
    }

    /** Mono 16-bit PCM at [RATE] for [cue], peak at most [peak] of full scale; it starts and ends at silence. */
    fun pcm(cue: Cue, peak: Double = 0.5): ShortArray {
        val ns = notes(cue)
        val total = ns.maxOf { it.startMs + it.ms } * RATE / 1000
        val buf = DoubleArray(total)
        for (n in ns) {
            val start = n.startMs * RATE / 1000
            val len = n.ms * RATE / 1000
            val attack = min(len / 4, RATE * 8 / 1000)       // 8 ms
            for (i in 0 until len) {
                if (start + i >= total) break
                val t = i.toDouble() / RATE
                val env = (if (i < attack) i.toDouble() / attack else exp(-5.0 * (i - attack) / (len - attack))) *
                    min(1.0, (len - 1 - i).toDouble() / (RATE * 4 / 1000))  // a 4 ms fade so the tail hits 0
                buf[start + i] += env * (sin(2 * PI * n.hz * t) + 0.18 * sin(4 * PI * n.hz * t))
            }
        }
        val max = buf.maxOf { kotlin.math.abs(it) }.takeIf { it > 0 } ?: 1.0
        val scale = peak.coerceIn(0.0, 1.0) * Short.MAX_VALUE / max
        return ShortArray(total) { (buf[it] * scale).roundToInt().coerceIn(-Short.MAX_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort() }
    }
}
