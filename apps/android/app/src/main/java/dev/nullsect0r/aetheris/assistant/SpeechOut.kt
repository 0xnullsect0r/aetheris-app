// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import dev.nullsect0r.aetheris.net.Api
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.resume

/**
 * The assistant's voice (docs/PLAN-ASSISTANT.md, decision 5): each sentence chunk goes to `POST tts` with the
 * "assistant" profile (George, ElevenLabs → Kokoro on the brain) while the one before it plays. If the brain can't
 * speak, the phone's own text-to-speech takes over for the rest of the session. [stop] cuts it off (barge-in).
 */
class SpeechOut(private val ctx: Context, private val scope: CoroutineScope, private val api: () -> Api?) {
    /** Chunks queued or playing. */
    val pending = MutableStateFlow(0)
    /** The brain answered with its fallback voice, or the phone is speaking. */
    val fallbackVoice = MutableStateFlow(false)
    val speaking = MutableStateFlow(false)

    private class Clip(val file: File?, val text: String)

    private var texts = Channel<String>(Channel.UNLIMITED)
    private var jobs = listOf<Job>()
    private var player: MediaPlayer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady: Boolean? = null
    private var local = false
    private val seq = AtomicInteger()

    init { startPipeline() }

    private fun startPipeline() {
        val t = Channel<String>(Channel.UNLIMITED)
        texts = t
        val clips = Channel<Clip>(1)   // fetch one ahead of the one playing
        jobs = listOf(
            scope.launch(Dispatchers.IO) { for (s in t) clips.send(fetch(s)) },
            scope.launch(Dispatchers.Main) {
                for (c in clips) {
                    speaking.value = true
                    try { play(c) } finally { if (pending.updateAndGet { (it - 1).coerceAtLeast(0) } == 0) speaking.value = false }
                }
            },
        )
    }

    fun say(text: String) {
        if (text.isBlank()) return
        pending.update { it + 1 }
        texts.trySend(text)
    }

    /** Wait until everything queued has been spoken. */
    suspend fun drain() { pending.first { it == 0 } }

    /** Stop now and forget what was queued (barge-in, close). */
    fun stop() {
        jobs.forEach { it.cancel() }
        texts.close()
        runCatching { player?.stop() }; runCatching { player?.release() }; player = null
        runCatching { tts?.stop() }
        pending.value = 0
        speaking.value = false
        startPipeline()
    }

    fun shutdown() {
        jobs.forEach { it.cancel() }
        runCatching { player?.release() }; player = null
        runCatching { tts?.shutdown() }; tts = null
    }

    private fun fetch(text: String): Clip {
        if (local) return Clip(null, text)
        val a = api() ?: return Clip(null, text).also { local = true }
        return try {
            val audio = a.ttsProfile(text)
            fallbackVoice.value = audio.fallback
            val f = File(ctx.cacheDir, "assist-${seq.incrementAndGet() % 4}." + if (audio.type.contains("ogg")) "ogg" else "mp3")
            f.writeBytes(audio.bytes)
            Clip(f, text)
        } catch (e: Exception) {
            local = true          // the rest of this session speaks on the phone (no second wait for a dead brain)
            Clip(null, text)
        }
    }

    private suspend fun play(c: Clip) {
        if (c.file == null) { fallbackVoice.value = true; speakLocal(c.text); return }
        suspendCancellableCoroutine { cont ->
            val mp = MediaPlayer()
            player = mp
            try {
                mp.setAudioAttributes(ATTRS)
                mp.setDataSource(c.file.absolutePath)
                mp.setOnCompletionListener { if (cont.isActive) cont.resume(Unit) }
                mp.setOnErrorListener { _, _, _ -> if (cont.isActive) cont.resume(Unit); true }
                mp.prepare()
                mp.start()
            } catch (e: Exception) {
                if (cont.isActive) cont.resume(Unit)
            }
            cont.invokeOnCancellation { runCatching { mp.stop() } }
        }
        runCatching { player?.release() }
        player = null
    }

    /** The phone's text-to-speech, waiting until it has finished the utterance. */
    private suspend fun speakLocal(text: String) {
        val engine = tts ?: withContext(Dispatchers.Main) {
            suspendCancellableCoroutine { cont ->
                var created: TextToSpeech? = null
                created = TextToSpeech(ctx.applicationContext) { status ->
                    ttsReady = status == TextToSpeech.SUCCESS
                    if (cont.isActive) cont.resume(created)
                }
            }
        }?.also { tts = it }
        if (engine == null || ttsReady != true) return
        engine.setAudioAttributes(ATTRS)
        val id = "a${seq.incrementAndGet()}"
        val text = Pronounce.spoken(text)
        suspendCancellableCoroutine { cont ->
            engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {}
                override fun onDone(utteranceId: String?) { if (utteranceId == id && cont.isActive) cont.resume(Unit) }
                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) { if (utteranceId == id && cont.isActive) cont.resume(Unit) }
                override fun onStop(utteranceId: String?, interrupted: Boolean) { if (utteranceId == id && cont.isActive) cont.resume(Unit) }
            })
            if (engine.speak(text, TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS && cont.isActive) cont.resume(Unit)
            cont.invokeOnCancellation { runCatching { engine.stop() } }
        }
    }

    companion object {
        val ATTRS: AudioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
    }
}

/**
 * How the phone's own voice says words it gets wrong (the brain's voices have their own settings:
 * voice.assistant.pronounce). The owner says the name "uh-THEER-iss"; the text on the sheet stays as written.
 */
object Pronounce {
    val WORDS = mapOf("Aetheris" to "uh-THEER-iss")

    fun spoken(text: String): String = WORDS.entries.fold(text) { t, (word, said) ->
        t.replace(Regex("\\b${Regex.escape(word)}\\b", RegexOption.IGNORE_CASE), said)
    }
}
