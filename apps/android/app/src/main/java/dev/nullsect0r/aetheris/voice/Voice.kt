// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.voice

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import dev.nullsect0r.aetheris.data.Repo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Voice replies (Settings → Voice replies, off by default): POST /api/a/tts for a reply and play
 * the audio. One at a time; a new reply replaces the one playing.
 */
object VoicePlayer {
    /** True while fetching or playing. */
    val playing = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    private var player: MediaPlayer? = null
    private var job: Job? = null

    /** Markdown and code are not read aloud. */
    fun speakable(text: String): String = text
        .replace(Regex("```[\\s\\S]*?(```|$)"), " ")
        .replace(Regex("`([^`]*)`"), "$1")
        .replace(Regex("\\[([^\\]]*)]\\([^)]*\\)"), "$1")
        .replace(Regex("[*_#>~]+"), "")
        .replace(Regex("\\s+"), " ")
        .trim()
        .take(4000)

    fun speak(ctx: Context, text: String) {
        val say = speakable(text)
        if (say.isEmpty()) return
        stop()
        playing.value = true
        error.value = null
        job = Repo.scope.launch {
            try {
                val (bytes, type) = withContext(Dispatchers.IO) { Repo.api().tts(say) }
                val f = File(ctx.cacheDir, if (type.contains("ogg")) "reply.ogg" else "reply.mp3")
                withContext(Dispatchers.IO) { f.writeBytes(bytes) }
                withContext(Dispatchers.Main) {
                    val mp = MediaPlayer()
                    mp.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    mp.setDataSource(f.absolutePath)
                    mp.setOnCompletionListener { stop() }
                    mp.setOnErrorListener { _, _, _ -> stop(); true }
                    mp.prepare()
                    mp.start()
                    player = mp
                }
            } catch (e: Exception) {
                error.value = Repo.describe(e)
                playing.value = false
            }
        }
    }

    fun stop() {
        job?.cancel()
        job = null
        runCatching { player?.stop() }
        runCatching { player?.release() }
        player = null
        playing.value = false
    }
}

/**
 * Read aloud (a message's long-press menu): the instance's voice when voice replies are on
 * (POST /api/a/tts, [VoicePlayer]); otherwise the phone's own text-to-speech.
 */
object ReadAloud {
    val speaking = MutableStateFlow(false)
    private var tts: android.speech.tts.TextToSpeech? = null
    private var ready = false
    private var queued: String? = null

    fun read(ctx: Context, markdown: String) {
        if (Repo.settings.value.voiceReplies) { stopLocal(); VoicePlayer.speak(ctx, markdown); return }
        VoicePlayer.stop()
        val say = VoicePlayer.speakable(markdown)
        if (say.isEmpty()) return
        speaking.value = true
        val t = tts
        if (t != null && ready) { t.speak(say, android.speech.tts.TextToSpeech.QUEUE_FLUSH, null, "read"); return }
        queued = say
        if (t != null) return
        tts = android.speech.tts.TextToSpeech(ctx.applicationContext) { status ->
            val engine = tts ?: return@TextToSpeech
            if (status != android.speech.tts.TextToSpeech.SUCCESS) {
                VoicePlayer.error.value = "No text-to-speech on this phone"
                speaking.value = false; engine.shutdown(); tts = null
                return@TextToSpeech
            }
            ready = true
            engine.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
                override fun onStart(id: String?) { speaking.value = true }
                override fun onDone(id: String?) { speaking.value = false }
                @Deprecated("Deprecated in Java")
                override fun onError(id: String?) { speaking.value = false }
            })
            queued?.let { engine.speak(it, android.speech.tts.TextToSpeech.QUEUE_FLUSH, null, "read") }
            queued = null
        }
    }

    private fun stopLocal() {
        queued = null
        runCatching { tts?.stop() }
        speaking.value = false
    }

    fun stop() { stopLocal(); VoicePlayer.stop() }

    fun shutdown() {
        stop()
        runCatching { tts?.shutdown() }
        tts = null
        ready = false
    }
}

/** Dictation into the composer with the phone's speech recogniser (Settings → Dictation). */
class Dictation(private val ctx: Context, private val onText: (partial: String, final: Boolean) -> Unit, private val onEnd: (error: String?) -> Unit) {
    private var rec: SpeechRecognizer? = null

    val available: Boolean get() = SpeechRecognizer.isRecognitionAvailable(ctx)

    fun start() {
        stop()
        val r = SpeechRecognizer.createSpeechRecognizer(ctx)
        rec = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
            override fun onPartialResults(partialResults: Bundle?) {
                partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let { onText(it, false) }
            }
            override fun onResults(results: Bundle?) {
                results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let { onText(it, true) }
                onEnd(null)
            }
            override fun onError(error: Int) {
                onEnd(
                    when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> null
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission is off"
                        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Dictation needs a connection"
                        else -> "Dictation stopped (error $error)"
                    },
                )
            }
        })
        r.startListening(
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true),
        )
    }

    fun stop() {
        rec?.let { runCatching { it.stopListening() }; runCatching { it.destroy() } }
        rec = null
    }
}
