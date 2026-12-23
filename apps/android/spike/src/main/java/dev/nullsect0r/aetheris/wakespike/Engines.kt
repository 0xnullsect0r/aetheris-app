// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wakespike

/** A wake engine: 16 kHz mono float samples in, a detection (the keyword) out. */
interface WakeEngine {
    val name: String
    fun accept(samples: FloatArray): String?
    fun release()
    /** Extra benchmark detail. */
    fun detail(): String = ""
}

/** An engine that reports its last score (for the detection log). */
interface Scored { val score: Float }
