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
    /**
     * The reply as far as it has been spoken: it grows only while audio plays (by playback position, or the phone
     * voice's word callbacks), so the sheet types the reply out in step with the voice and nothing shows before the
     * voice starts (it used to appear about a second early). Frozen where speech stops (barge-in, close).
     */
    val shown = MutableStateFlow("")
    private var spokenBase = ""        // the clips of this reply already spoken in full

    private class Clip(val file: File?, val text: String, val show: Boolean)

    private var texts = Channel<Pair<String, Boolean>>(Channel.UNLIMITED)
    private var jobs = listOf<Job>()
    private var player: MediaPlayer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady: Boolean? = null
    private var local = false
    private val seq = AtomicInteger()

    init { startPipeline() }

    private fun startPipeline() {
        val t = Channel<Pair<String, Boolean>>(Channel.UNLIMITED)
        texts = t
        val clips = Channel<Clip>(1)   // fetch one ahead of the one playing
        jobs = listOf(
            scope.launch(Dispatchers.IO) { for ((s, show) in t) clips.send(fetch(s, show)) },
            scope.launch(Dispatchers.Main) {
                for (c in clips) {
                    speaking.value = true
                    try { play(c) } finally { if (pending.updateAndGet { (it - 1).coerceAtLeast(0) } == 0) speaking.value = false }
                }
            },
        )
    }

    /** Queue a sentence; [show]: it becomes part of the shown reply as it is spoken (not fillers or questions). */
    fun say(text: String, show: Boolean = true) {
        if (text.isBlank()) return
        pending.update { it + 1 }
        texts.trySend(text to show)
    }

    /** A new reply begins: the shown text starts empty. */
    fun newReply() { spokenBase = ""; shown.value = "" }

    private fun reveal(c: Clip, fraction: Double) {
        if (!c.show) return
        val part = dev.nullsect0r.aetheris.core.assistant.Reveal.upTo(c.text, fraction)
        shown.value = if (spokenBase.isEmpty()) part else if (part.isEmpty()) spokenBase else "$spokenBase $part"
    }

    private fun finished(c: Clip) {
        if (!c.show) return
        spokenBase = if (spokenBase.isEmpty()) c.text else "$spokenBase ${c.text}"
        shown.value = spokenBase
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

    private fun fetch(text: String, show: Boolean): Clip {
        if (local) return Clip(null, text, show)
        val a = api() ?: return Clip(null, text, show).also { local = true }
        return try {
            val audio = a.ttsProfile(text, voice = dev.nullsect0r.aetheris.data.Repo.prefs.assistantVoice.ifBlank { null })
            fallbackVoice.value = audio.fallback
            val f = File(ctx.cacheDir, "assist-${seq.incrementAndGet() % 4}." + if (audio.type.contains("ogg")) "ogg" else "mp3")
            f.writeBytes(audio.bytes)
            Clip(f, text, show)
        } catch (e: Exception) {
            local = true          // the rest of this session speaks on the phone (no second wait for a dead brain)
            Clip(null, text, show)
        }
    }

    private suspend fun play(c: Clip) {
        if (c.file == null) { fallbackVoice.value = true; speakLocal(c); return }
        var ticker: Job? = null
        suspendCancellableCoroutine { cont ->
            val mp = MediaPlayer()
            player = mp
            try {
                mp.setAudioAttributes(ATTRS)
                mp.setDataSource(c.file.absolutePath)
                mp.setOnCompletionListener { if (cont.isActive) { finished(c); cont.resume(Unit) } }
                mp.setOnErrorListener { _, _, _ -> if (cont.isActive) { finished(c); cont.resume(Unit) }; true }
                mp.prepare()
                mp.start()
                // Type out as it plays: the share of the clip played so far, every 50 ms.
                val dur = mp.duration.coerceAtLeast(1)
                ticker = scope.launch(Dispatchers.Main) {
                    while (true) {
                        val pos = runCatching { mp.currentPosition }.getOrNull() ?: break
                        reveal(c, pos.toDouble() / dur)
                        kotlinx.coroutines.delay(50)
                    }
                }
            } catch (e: Exception) {
                if (cont.isActive) { finished(c); cont.resume(Unit) }
            }
            cont.invokeOnCancellation { runCatching { mp.stop() } }
        }
        ticker?.cancel()
        runCatching { player?.release() }
        player = null
    }

    /** The phone's text-to-speech, waiting until it has finished the utterance. */
    private suspend fun speakLocal(c: Clip) {
        val engine = tts ?: withContext(Dispatchers.Main) {
            suspendCancellableCoroutine { cont ->
                var created: TextToSpeech? = null
                created = TextToSpeech(ctx.applicationContext) { status ->
                    ttsReady = status == TextToSpeech.SUCCESS
                    if (cont.isActive) cont.resume(created)
                }
            }
        }?.also { tts = it }
        if (engine == null || ttsReady != true) { finished(c); return }
        engine.setAudioAttributes(ATTRS)
        val id = "a${seq.incrementAndGet()}"
        val text = Pronounce.spoken(c.text)
        suspendCancellableCoroutine { cont ->
            engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {}
                // The word being said right now (the engine reports ranges in the text it was given).
                override fun onRangeStart(utteranceId: String?, start: Int, end: Int, frame: Int) {
                    if (utteranceId == id) scope.launch(Dispatchers.Main) { reveal(c, dev.nullsect0r.aetheris.core.assistant.Reveal.fraction(end, text.length)) }
                }
                override fun onDone(utteranceId: String?) { if (utteranceId == id && cont.isActive) { scope.launch(Dispatchers.Main) { finished(c) }; cont.resume(Unit) } }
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
