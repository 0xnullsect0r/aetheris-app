// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

/** A mono 16-bit PCM WAV file, the clip the assistant uploads to `POST stt` (the backend decodes it with ffmpeg). */
object Wav {
    fun encode(pcm: ShortArray, rate: Int = 16_000, len: Int = pcm.size): ByteArray {
        val data = len * 2
        val out = ByteArray(44 + data)
        fun str(at: Int, s: String) = s.forEachIndexed { i, c -> out[at + i] = c.code.toByte() }
        fun i32(at: Int, v: Int) { for (k in 0..3) out[at + k] = (v ushr (8 * k)).toByte() }
        fun i16(at: Int, v: Int) { out[at] = v.toByte(); out[at + 1] = (v ushr 8).toByte() }
        str(0, "RIFF"); i32(4, 36 + data); str(8, "WAVE")
        str(12, "fmt "); i32(16, 16); i16(20, 1); i16(22, 1); i32(24, rate); i32(28, rate * 2); i16(32, 2); i16(34, 16)
        str(36, "data"); i32(40, data)
        for (i in 0 until len) { val v = pcm[i].toInt(); out[44 + 2 * i] = v.toByte(); out[45 + 2 * i] = (v shr 8).toByte() }
        return out
    }
}
