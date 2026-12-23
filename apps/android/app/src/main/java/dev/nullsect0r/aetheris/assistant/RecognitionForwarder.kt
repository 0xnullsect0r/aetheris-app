// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.SpeechRecognizer

/**
 * The recognition service the assistant role requires (docs/PLAN-ASSISTANT.md, decision 1). Choosing an assistant
 * also makes its recognizer the phone's default one, so instead of a stub this forwards every request to another
 * installed recognizer (Google's on a Pixel): apps that use SpeechRecognizer keep working with Aetheris as the
 * assistant.
 */
class RecognitionForwarder : RecognitionService() {
    private var rec: SpeechRecognizer? = null

    private fun target(): ComponentName? {
        val all = packageManager.queryIntentServices(Intent(SERVICE_INTERFACE), 0)
            .map { ComponentName(it.serviceInfo.packageName, it.serviceInfo.name) }
            .filter { it.packageName != packageName }
        return all.firstOrNull { it.packageName == "com.google.android.tts" }
            ?: all.firstOrNull { it.packageName == "com.google.android.as" }
            ?: all.firstOrNull { it.packageName == "com.google.android.googlequicksearchbox" }
            ?: all.firstOrNull()
    }

    override fun onStartListening(intent: Intent, cb: Callback) {
        rec?.destroy()
        val t = target()
        if (t == null) { cb.error(SpeechRecognizer.ERROR_CLIENT); return }
        val r = SpeechRecognizer.createSpeechRecognizer(this, t)
        rec = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = cb.readyForSpeech(params ?: Bundle())
            override fun onBeginningOfSpeech() = cb.beginningOfSpeech()
            override fun onRmsChanged(rmsdB: Float) = cb.rmsChanged(rmsdB)
            override fun onBufferReceived(buffer: ByteArray?) { buffer?.let { cb.bufferReceived(it) } }
            override fun onEndOfSpeech() = cb.endOfSpeech()
            override fun onError(error: Int) = cb.error(error)
            override fun onResults(results: Bundle?) = cb.results(results ?: Bundle())
            override fun onPartialResults(partialResults: Bundle?) = cb.partialResults(partialResults ?: Bundle())
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        r.startListening(intent)
    }

    override fun onStopListening(cb: Callback) { rec?.stopListening() }

    override fun onCancel(cb: Callback) { rec?.cancel() }

    override fun onDestroy() { rec?.destroy(); rec = null; super.onDestroy() }
}
