// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import dev.nullsect0r.aetheris.core.assistant.EarconSynth
import dev.nullsect0r.aetheris.core.assistant.EarconSynth.Cue
import dev.nullsect0r.aetheris.data.Repo

/**
 * Short chimes: listening started (rising), the turn was heard (one soft note), the session closed (falling).
 * Synthesized once ([EarconSynth]) and played as static AudioTracks on the assistant's usage. Off with
 * Settings → Voice → Sounds.
 */
class Earcons {
    private val tracks = HashMap<Cue, AudioTrack>()
    private var released = false

    fun listening() = play(Cue.LISTENING)
    fun heard() = play(Cue.HEARD)
    fun closed() = play(Cue.CLOSED)

    @Synchronized private fun play(cue: Cue) {
        if (released || !Repo.prefs.assistantSounds) return
        runCatching {
            val t = tracks.getOrPut(cue) { build(EarconSynth.pcm(cue, peak = 0.35)) }
            t.stop(); t.reloadStaticData(); t.play()
        }.onFailure { AssistLog.w("earcon failed", it) }
    }

    private fun build(pcm: ShortArray): AudioTrack {
        val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        val fmt = AudioFormat.Builder().setSampleRate(EarconSynth.RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
        val t = AudioTrack.Builder().setAudioAttributes(attrs).setAudioFormat(fmt).setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(pcm.size * 2).build()
        t.write(pcm, 0, pcm.size)
        return t
    }

    /** Safe to call twice, and the cues are silent after it. */
    @Synchronized fun release() { released = true; tracks.values.forEach { runCatching { it.release() } }; tracks.clear() }
}
