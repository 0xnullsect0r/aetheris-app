// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sqrt

/**
 * End-of-speech detection for one utterance (docs/PLAN-ASSISTANT.md, decision 5 and 7.3), on 16 kHz PCM in 20 ms
 * frames: speech starts after [startFrames] loud frames, ends after [hangoverMs] of quiet, and the utterance gives up
 * after [noSpeechMs] without speech (the follow-up window) or [maxMs] in total. "Loud" is relative to a noise floor
 * that adapts while nobody speaks. An energy detector; the plan's Silero VAD can replace [isSpeech] later (it
 * shares onnxruntime with the wake word).
 */
class Endpointer(
    private val hangoverMs: Int = 700,
    private val noSpeechMs: Int = 7_000,
    private val maxMs: Int = 15_000,
    private val startFrames: Int = 3,
    private val marginDb: Double = 9.0,
) {
    enum class State { WAITING, SPEAKING, DONE_SPEECH, DONE_SILENCE, DONE_MAX }

    var state = State.WAITING
        private set
    private var elapsedMs = 0
    private var waitFrom = 0
    private var quietMs = 0
    private var loudRun = 0
    private var noiseDb = -60.0
    /** Milliseconds of audio before the speech started (to trim the clip). */
    var speechStartMs = -1
        private set

    val done get() = state == State.DONE_SPEECH || state == State.DONE_SILENCE || state == State.DONE_MAX

    /** One 20 ms frame (320 samples). -> the state after it. */
    fun frame(pcm: ShortArray, len: Int = pcm.size): State {
        if (done) return state
        val ms = len * 1000 / 16_000
        elapsedMs += ms
        val db = levelDb(pcm, len)
        val loud = isSpeech(db)
        when (state) {
            State.WAITING -> {
                if (loud) loudRun++ else { loudRun = 0; noiseDb = 0.95 * noiseDb + 0.05 * db }
                if (loudRun >= startFrames) { state = State.SPEAKING; speechStartMs = max(0, elapsedMs - startFrames * ms) }
                else if (elapsedMs - waitFrom >= noSpeechMs) state = State.DONE_SILENCE
            }
            State.SPEAKING -> {
                quietMs = if (loud) 0 else quietMs + ms
                if (quietMs >= hangoverMs) state = State.DONE_SPEECH
            }
            else -> {}
        }
        if (state == State.SPEAKING && elapsedMs - speechStartMs >= maxMs) state = State.DONE_MAX
        return state
    }

    /**
     * Start the no-speech window again from now (still waiting): listening for a barge-in runs while the reply
     * plays, and the follow-up window only starts when it has finished.
     */
    fun rearm() { if (state == State.WAITING) waitFrom = elapsedMs }

    /** Milliseconds of audio fed so far. */
    val fedMs get() = elapsedMs

    fun isSpeech(db: Double) = db > max(noiseDb + marginDb, -50.0)

    companion object {
        /** RMS level in dBFS. */
        fun levelDb(pcm: ShortArray, len: Int = pcm.size): Double {
            if (len == 0) return -90.0
            var sum = 0.0
            for (i in 0 until len) { val v = pcm[i] / 32768.0; sum += v * v }
            val rms = sqrt(sum / len)
            return if (rms <= 1e-9) -90.0 else 20 * log10(rms)
        }
    }
}
