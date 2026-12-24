// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sqrt

/**
 * End-of-speech detection for one utterance (docs/PLAN-ASSISTANT.md, decision 5 and 7.3), on 16 kHz PCM in 20 ms
 * frames: speech starts after [startFrames] loud frames, ends after [hangoverMs] of quiet, and the utterance gives up
 * after [noSpeechMs] without speech (the follow-up window) or [maxMs] of speaking. "Loud" is relative to a noise floor
 * that adapts while nobody speaks, with hysteresis: speech has to be [marginDb] over it to start, but only [keepMarginDb]
 * to go on, so the quieter end of a word or a soft-spoken phrase doesn't count as the pause that ends the request.
 * The default pause (1.3 s, a setting on the phone) lets a natural mid-sentence pause pass; 0.7 s cut Ari off. An energy detector; the plan's Silero VAD can replace [isSpeech] later (it
 * shares onnxruntime with the wake word).
 */
class Endpointer(
    private val hangoverMs: Int = DEFAULT_PAUSE_MS,
    private val noSpeechMs: Int = 7_000,
    private val maxMs: Int = 30_000,
    private val startFrames: Int = 3,
    private val marginDb: Double = 9.0,
    private val keepMarginDb: Double = 6.0,
    /** The room level when it's already known (dBFS): the wake word's hand-over audio starts mid-speech, so the first
     *  250 ms can't be used to measure the room. */
    knownFloorDb: Double? = null,
) {
    private val calibrated = knownFloorDb != null
    enum class State { WAITING, SPEAKING, DONE_SPEECH, DONE_SILENCE, DONE_MAX }

    var state = State.WAITING
        private set
    private var elapsedMs = 0
    private var waitFrom = 0
    private var quietMs = 0
    private var loudRun = 0
    private var sinceLoudMs = 0
    private val calib = ArrayList<Double>()
    /** The loudest frame so far (dBFS), for the log. */
    var peakDb = -90.0
        private set
    /** The room level it settled on (dBFS), for the log. */
    val floorDb get() = noiseDb
    private var noiseDb = knownFloorDb ?: -60.0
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
        if (db > peakDb) peakDb = db
        val loud = isSpeech(db)
        when (state) {
            State.WAITING -> {
                // The room level: the first 250 ms only measure it (speech can't start on the room's own noise
                // before the floor is known); after that it follows the quiet frames slowly, so a word doesn't raise it.
                if (!calibrated && elapsedMs <= CALIBRATE_MS) {
                    // The room's typical level: the lower quarter of these frames (speech has gaps). Not the very
                    // quietest frame: ordinary noise sits 3-5 dB above that, and then counted as "still speaking".
                    calib += db
                    noiseDb = calib.sorted()[calib.size / 4]
                    return state
                }
                if (loud) loudRun++ else { loudRun = 0; noiseDb = 0.95 * noiseDb + 0.05 * db }
                if (loudRun >= startFrames) { state = State.SPEAKING; speechStartMs = max(0, elapsedMs - startFrames * ms) }
                else if (elapsedMs - waitFrom >= noSpeechMs) state = State.DONE_SILENCE
            }
            State.SPEAKING -> {
                sinceLoudMs = if (loud) 0 else sinceLoudMs + ms
                // Soft sound keeps the mic open, but not for ever: 4 s with nothing clearly spoken is a pause.
                quietMs = if (loud || (isStillSpeech(db) && sinceLoudMs < SOFT_MAX_MS)) 0 else quietMs + ms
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

    /** Once speaking, a lower bar: still speech while clearly above the room. */
    private fun isStillSpeech(db: Double) = db > max(noiseDb + keepMarginDb, -56.0)

    companion object {
        /** The trailing pause that ends a request, ms: Settings → Voice → "Pause before it answers". */
        const val DEFAULT_PAUSE_MS = 1_300
        const val SOFT_MAX_MS = 4_000
        const val CALIBRATE_MS = 250
        val PAUSES = listOf(900 to "Short", DEFAULT_PAUSE_MS to "Normal", 2_000 to "Long")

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
