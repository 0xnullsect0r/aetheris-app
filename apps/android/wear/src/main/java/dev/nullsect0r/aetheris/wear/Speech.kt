// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import kotlinx.coroutines.flow.MutableStateFlow

/** Read aloud on the watch: the system's text-to-speech, one message at a time. */
object WearSpeech {
    /** True while reading. */
    val speaking = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    private var tts: TextToSpeech? = null
    private var ready = false
    private var queued: String? = null

    fun speak(ctx: Context, text: String) {
        val say = text.replace(Regex("\\[code]|\\[table]"), "").replace(Regex("\\s+"), " ").trim().take(3900)
        if (say.isEmpty()) return
        error.value = null
        speaking.value = true
        val t = tts
        if (t != null && ready) { say(t, say); return }
        queued = say
        if (t != null) return
        // No engine at all (some watches, the emulator): say so rather than wait for nothing.
        val engines = ctx.packageManager.queryIntentServices(android.content.Intent(TextToSpeech.Engine.INTENT_ACTION_TTS_SERVICE), 0)
        if (engines.isEmpty()) { fail("No text-to-speech on this watch"); return }
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ if (!ready && tts != null) { fail("Text-to-speech didn't start"); runCatching { tts?.shutdown() }; tts = null } }, 6000)
        tts = TextToSpeech(ctx.applicationContext) { status ->
            val engine = tts ?: return@TextToSpeech
            if (status != TextToSpeech.SUCCESS) {
                error.value = "No text-to-speech on this watch"
                speaking.value = false
                engine.shutdown(); tts = null
                return@TextToSpeech
            }
            ready = true
            engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) { speaking.value = true }
                override fun onDone(id: String?) { speaking.value = false }
                @Deprecated("Deprecated in Java")
                override fun onError(id: String?) { speaking.value = false }
                override fun onError(id: String?, code: Int) { speaking.value = false; error.value = "Couldn't read it aloud" }
            })
            queued?.let { say(engine, it) }
            queued = null
        }
    }

    private fun fail(why: String) {
        queued = null
        error.value = why
        speaking.value = false
    }

    private fun say(t: TextToSpeech, text: String) {
        t.speak(text, TextToSpeech.QUEUE_FLUSH, null, "aetheris-" + text.hashCode())
    }

    fun stop() {
        queued = null
        runCatching { tts?.stop() }
        speaking.value = false
    }

    /** The app left the screen: free the engine. */
    fun shutdown() {
        stop()
        runCatching { tts?.shutdown() }
        tts = null
        ready = false
    }
}
