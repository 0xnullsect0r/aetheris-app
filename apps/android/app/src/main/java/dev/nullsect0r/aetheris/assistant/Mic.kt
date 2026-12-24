// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import dev.nullsect0r.aetheris.core.assistant.Endpointer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.IOException
import kotlin.coroutines.coroutineContext
import kotlin.math.max

/**
 * The assistant's microphone (docs/PLAN-ASSISTANT.md, decision 5): 16 kHz mono PCM in 20 ms frames, one utterance at a
 * time, ended by an [Endpointer]. With [echoCancel] it records from the voice-communication source with the platform's
 * echo canceller, so it can listen while the reply plays (barge-in).
 */
class Mic(private val ctx: Context) {
    class NoPermission : IOException("Aetheris needs the microphone")

    val allowed get() = ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    /**
     * Record one utterance. [onLevel] gets each frame's level (dBFS) for the orb; [onSpeechStart] fires once when
     * speech starts (barge-in stops the reply there). → the PCM from just before the speech started, or null when
     * nobody spoke. Cancel the coroutine to stop early.
     */
    @SuppressLint("MissingPermission")
    suspend fun record(ep: Endpointer, echoCancel: Boolean = false, onLevel: (Double) -> Unit = {}, onSpeechStart: () -> Unit = {},
                       preroll: ShortArray? = null): ShortArray? = withContext(Dispatchers.IO) {
        if (!allowed) throw NoPermission()
        fakeDir()?.let { return@withContext fake(it, ep, onLevel, onSpeechStart, preroll) }
        val src = if (echoCancel) MediaRecorder.AudioSource.VOICE_COMMUNICATION else MediaRecorder.AudioSource.VOICE_RECOGNITION
        val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = AudioRecord(src, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, max(min, RATE))
        if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); throw IOException("The microphone is busy") }
        val aec = if (echoCancel && AcousticEchoCanceler.isAvailable()) runCatching { AcousticEchoCanceler.create(rec.audioSessionId)?.apply { enabled = true } }.getOrNull() else null
        val ns = if (NoiseSuppressor.isAvailable()) runCatching { NoiseSuppressor.create(rec.audioSessionId)?.apply { enabled = true } }.getOrNull() else null
        var all = ShortArray(RATE * 4)
        var size = 0
        var dropped = 0   // samples thrown away while waiting (only the last second is kept as pre-roll)
        try {
            rec.startRecording()
            val buf = ShortArray(FRAME)
            // What the wake word heard after its name, before this microphone opened: first, so no word is lost.
            preroll?.let { pre ->
                var o = 0
                while (o + FRAME <= pre.size && !ep.done) {
                    System.arraycopy(pre, o, buf, 0, FRAME); o += FRAME
                    if (size + FRAME > all.size) all = all.copyOf(all.size * 2)
                    System.arraycopy(buf, 0, all, size, FRAME); size += FRAME
                    val before = ep.state
                    val st = ep.frame(buf, FRAME)
                    if (before == Endpointer.State.WAITING && st == Endpointer.State.SPEAKING) onSpeechStart()
                }
            }
            while (true) {
                coroutineContext.ensureActive()
                val n = rec.read(buf, 0, FRAME)
                if (n < 0) throw IOException("The microphone stopped ($n)")
                if (n == 0) continue
                if (size + n > all.size) all = all.copyOf(all.size * 2)
                System.arraycopy(buf, 0, all, size, n)
                size += n
                val before = ep.state
                val st = ep.frame(buf, n)
                onLevel(Endpointer.levelDb(buf, n))
                if (before == Endpointer.State.WAITING && st == Endpointer.State.SPEAKING) onSpeechStart()
                if (st == Endpointer.State.WAITING && size > RATE * 2) {   // keep 1 s of pre-roll
                    val keep = RATE
                    System.arraycopy(all, size - keep, all, 0, keep)
                    dropped += size - keep
                    size = keep
                }
                if (ep.done) break
            }
        } finally {
            runCatching { rec.stop() }
            rec.release()
            aec?.release(); ns?.release()
        }
        if (ep.speechStartMs < 0 || ep.state == Endpointer.State.DONE_SILENCE) return@withContext null
        val from = (ep.speechStartMs - PREROLL_MS).coerceAtLeast(0) * (RATE / 1000) - dropped
        all.copyOfRange(from.coerceIn(0, size), size)
    }

    /**
     * Debug builds only: files/fake-mic/ holds WAVs (16 kHz mono) that stand in for the microphone, one per
     * utterance, in name order, each deleted once played; then silence. The emulator has no voice to test with.
     */
    private fun fakeDir(): java.io.File? = if (!dev.nullsect0r.aetheris.BuildConfig.DEBUG) null
        else java.io.File(ctx.filesDir, "fake-mic").takeIf { it.isDirectory }

    private suspend fun fake(dir: java.io.File, ep: Endpointer, onLevel: (Double) -> Unit, onSpeechStart: () -> Unit,
                             preroll: ShortArray? = null): ShortArray? {
        val next = dir.listFiles { f -> f.name.endsWith(".wav") }?.minByOrNull { it.name }
        val file = next?.let { f -> val b = f.readBytes(); f.delete(); ShortArray((b.size - 44) / 2) { i -> ((b[44 + 2 * i].toInt() and 0xff) or (b[45 + 2 * i].toInt() shl 8)).toShort() } } ?: ShortArray(0)
        val pcm = (preroll ?: ShortArray(0)) + file   // the wake word's hand-over first, as on a phone
        val out = ArrayList<Short>()
        var at = 0
        val frame = ShortArray(FRAME)
        while (!ep.done) {
            coroutineContext.ensureActive()
            for (i in 0 until FRAME) frame[i] = if (at + i < pcm.size) pcm[at + i] else ((Math.random() - 0.5) * 20).toInt().toShort()
            at += FRAME
            frame.forEach { out += it }
            val before = ep.state
            val st = ep.frame(frame)
            onLevel(Endpointer.levelDb(frame, FRAME))
            if (before == Endpointer.State.WAITING && st == Endpointer.State.SPEAKING) onSpeechStart()
            kotlinx.coroutines.delay(20)
        }
        if (ep.speechStartMs < 0 || ep.state == Endpointer.State.DONE_SILENCE) return null
        val from = ((ep.speechStartMs - PREROLL_MS).coerceAtLeast(0) * (RATE / 1000)).coerceAtMost(out.size)
        return out.subList(from, out.size).toShortArray()
    }

    companion object {
        const val RATE = 16_000
        const val FRAME = 320
        const val PREROLL_MS = 300
    }
}
