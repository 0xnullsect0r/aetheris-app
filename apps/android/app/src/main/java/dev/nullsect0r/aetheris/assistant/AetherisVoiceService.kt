// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService

/**
 * Aetheris as Android's digital assistant (docs/PLAN-ASSISTANT.md, decision 1). The system binds it while Aetheris
 * holds the assistant role; it opens [AssistSession] (holding power, the assist gesture, from the lock screen too).
 * The wake word (M2) starts from here.
 */
class AetherisVoiceService : VoiceInteractionService() {
    override fun onReady() {
        super.onReady()
        instance = this
        AssistLog.init(this)
        AssistLog.i("assistant service bound by Android (ready)")
        AssistantHealth.state.value = AssistantHealth.State.OK
        // Android binds the assistant at boot, after an update and when it's chosen: start listening for "Aetheris".
        dev.nullsect0r.aetheris.assistant.wake.WakeWord.start(this, "assistant service ready")
    }

    override fun onShutdown() {
        if (instance === this) instance = null
        AssistLog.i("assistant service unbound by Android (shutdown)")
        super.onShutdown()
    }

    override fun onLaunchVoiceAssistFromKeyguard() {
        showSession(Bundle(), 0)
    }

    companion object {
        @Volatile var instance: AetherisVoiceService? = null
            private set

        /** Is Aetheris the phone's digital assistant now? */
        fun isActive(ctx: Context) = isActiveService(ctx, ComponentName(ctx, AetherisVoiceService::class.java))

        /** Open the overlay through the system (the launcher shortcut, the wake word). False when not the assistant. */
        fun show(): Boolean {
            val s = instance ?: return false
            s.showSession(Bundle(), VoiceInteractionSession.SHOW_WITH_ASSIST)
            return true
        }
    }
}

class AssistSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession = AssistSession(this)
}
