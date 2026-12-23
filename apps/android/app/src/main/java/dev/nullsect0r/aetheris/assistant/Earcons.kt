// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.media.AudioManager
import android.media.ToneGenerator

/** Short cues: listening started, the turn was heard, the session closed. Tones for now; real earcons in M4. */
class Earcons {
    private var tone: ToneGenerator? = runCatching { ToneGenerator(AudioManager.STREAM_MUSIC, 35) }.getOrNull()

    fun listening() = play(ToneGenerator.TONE_PROP_BEEP, 90)
    fun heard() = play(ToneGenerator.TONE_PROP_ACK, 60)
    fun closed() = play(ToneGenerator.TONE_PROP_PROMPT, 80)

    @Synchronized private fun play(t: Int, ms: Int) { runCatching { tone?.startTone(t, ms) } }

    /** Safe to call twice, and the cues are silent after it. */
    @Synchronized fun release() { tone?.release(); tone = null }
}
