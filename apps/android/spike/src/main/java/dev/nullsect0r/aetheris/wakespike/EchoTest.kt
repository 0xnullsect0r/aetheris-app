// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wakespike

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import dev.nullsect0r.aetheris.core.assistant.Endpointer
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Can the assistant listen while it talks (barge-in, docs/PLAN-ASSISTANT.md decision 7)? The phone speaks a sentence
 * through its speaker while recording, three ways: the plain mic, the voice-communication mic with the echo canceller,
 * and that in communication mode with call-style playback. For each: the room level before, the level while it
 * speaks, and whether the assistant's speech detector would fire (it must not when quiet, must when Ari talks over it).
 */
class EchoTest(private val ctx: Context) {
    private data class Mode(val name: String, val source: Int, val aec: Boolean, val usage: Int, val comm: Boolean)

    private val modes = listOf(
        Mode("plain mic", MediaRecorder.AudioSource.MIC, false, AudioAttributes.USAGE_ASSISTANT, false),
        Mode("voice-comm + AEC", MediaRecorder.AudioSource.VOICE_COMMUNICATION, true, AudioAttributes.USAGE_ASSISTANT, false),
        Mode("comm mode + AEC", MediaRecorder.AudioSource.VOICE_COMMUNICATION, true, AudioAttributes.USAGE_VOICE_COMMUNICATION, true),
    )

    fun run(talk: Boolean): String {
        val (pcm, rate) = speech()
        val am = ctx.getSystemService(AudioManager::class.java)
        val sb = StringBuilder("${java.util.Date()} ${if (talk) "TALK" else "QUIET"} media vol ${am.getStreamVolume(AudioManager.STREAM_MUSIC)}/${am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)}, AEC available ${AcousticEchoCanceler.isAvailable()}\n")
        for (m in modes) {
            sb.append(one(m, pcm, rate, am)).append('\n')
            Thread.sleep(800)
        }
        return sb.toString()
    }

    @SuppressLint("MissingPermission")
    private fun one(m: Mode, pcm: ShortArray, rate: Int, am: AudioManager): String {
        val oldMode = am.mode
        if (m.comm) am.mode = AudioManager.MODE_IN_COMMUNICATION
        val rec = AudioRecord(m.source, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, 32000)
        val aec = if (m.aec) AcousticEchoCanceler.create(rec.audioSessionId)?.apply { enabled = true } else null
        val got = ShortArray(16000 * 20)
        var size = 0
        rec.startRecording()
        val frame = ShortArray(320)
        // 1 s of room before it speaks
        while (size < 16000) { val n = rec.read(frame, 0, 320); if (n > 0) { System.arraycopy(frame, 0, got, size, n); size += n } }
        val track = AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder().setUsage(m.usage).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setAudioFormat(AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(pcm.size * 2).build()
        track.write(pcm, 0, pcm.size)
        val playFrom = size
        track.play()
        val playSamples = pcm.size.toLong() * 16000 / rate
        while (size < playFrom + playSamples && size + 320 <= got.size) {
            val n = rec.read(frame, 0, 320); if (n > 0) { System.arraycopy(frame, 0, got, size, n); size += n }
        }
        track.stop(); track.release()
        rec.stop(); rec.release(); aec?.release()
        am.mode = oldMode
        // Levels, and what the speech detector does: fed the room second first (to learn the noise floor), then playback.
        val room = Endpointer.levelDb(got.copyOfRange(0, 16000))
        val during = Endpointer.levelDb(got.copyOfRange(playFrom, size))
        val ep = Endpointer(noSpeechMs = 60_000, maxMs = 60_000)
        var firedAt = -1
        var i = 0
        while (i + 320 <= size) {
            val st = ep.frame(got.copyOfRange(i, i + 320))
            if (i >= playFrom && firedAt < 0 && st != Endpointer.State.WAITING) firedAt = (i - playFrom) / 16
            i += 320
        }
        File(ctx.cacheDir, "echo-${m.name.replace(Regex("[^a-z]"), "")}.pcm").writeBytes(ByteArray(size * 2) { k -> (got[k / 2].toInt() shr (8 * (k % 2))).toByte() })
        return "  ${m.name}: room ${"%.0f".format(room)} dB, while speaking ${"%.0f".format(during)} dB (+${"%.0f".format(during - room)}), detector ${if (firedAt >= 0) "FIRED at $firedAt ms" else "quiet"}"
    }

    /** About 8 s of the phone's own TTS voice, as 16-bit PCM and its rate. */
    private fun speech(): Pair<ShortArray, Int> {
        val f = File(ctx.cacheDir, "echo-say.wav")
        if (!f.exists()) {
            val ready = CountDownLatch(1)
            val done = CountDownLatch(1)
            var tts: TextToSpeech? = null
            thread { tts = TextToSpeech(ctx) { ready.countDown() } }
            ready.await(10, TimeUnit.SECONDS)
            val t = tts ?: error("no TTS")
            t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {}
                override fun onDone(id: String?) { done.countDown() }
                @Deprecated("Deprecated in Java") override fun onError(id: String?) { done.countDown() }
            })
            t.synthesizeToFile("Here is the weather for today. It will be mild and dry, around twelve degrees, with a light breeze from the west. Tomorrow looks much the same, with some sun in the afternoon.", null, f, "echo")
            done.await(20, TimeUnit.SECONDS)
            t.shutdown()
        }
        val b = f.readBytes()
        val rate = (b[24].toInt() and 0xff) or ((b[25].toInt() and 0xff) shl 8) or ((b[26].toInt() and 0xff) shl 16)
        var off = 12
        while (off + 8 < b.size && String(b, off, 4) != "data") off += 8 + ((b[off + 4].toInt() and 0xff) or ((b[off + 5].toInt() and 0xff) shl 8) or ((b[off + 6].toInt() and 0xff) shl 16))
        off += 8
        val n = (b.size - off) / 2
        return ShortArray(n) { k -> ((b[off + 2 * k].toInt() and 0xff) or (b[off + 2 * k + 1].toInt() shl 8)).toShort() } to rate
    }
}
