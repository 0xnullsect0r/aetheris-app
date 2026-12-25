// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.service.voice.VoiceInteractionSession
import android.view.View
import androidx.compose.ui.platform.ComposeView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.lifecycle.setViewTreeViewModelStoreOwner
import androidx.savedstate.SavedStateRegistry
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.ui.theme.AetherisTheme

/**
 * The assistant overlay (docs/PLAN-ASSISTANT.md, decision 2): what holding power, the assist gesture, the wake word
 * and the launcher shortcut open when Aetheris is the digital assistant. It shows over the lock screen. One
 * [Conversation] per showing.
 */
class AssistSession(ctx: Context) : VoiceInteractionSession(ctx), LifecycleOwner, SavedStateRegistryOwner, ViewModelStoreOwner {
    private val registry = LifecycleRegistry(this)
    private val saved = SavedStateRegistryController.create(this)
    private val store = ViewModelStore()
    override val lifecycle: Lifecycle get() = registry
    override val savedStateRegistry: SavedStateRegistry get() = saved.savedStateRegistry
    override val viewModelStore: ViewModelStore get() = store

    private var conversation: Conversation? = null
    private var compose: ComposeView? = null

    override fun onCreate() {
        super.onCreate()
        Repo.init(context.applicationContext)
        saved.performRestore(null)
        registry.currentState = Lifecycle.State.CREATED
    }

    override fun onCreateContentView(): View {
        window?.window?.let { w ->
            w.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            w.decorView.setViewTreeLifecycleOwner(this)
            w.decorView.setViewTreeSavedStateRegistryOwner(this)
            w.decorView.setViewTreeViewModelStoreOwner(this)
        }
        return ComposeView(context).also { v ->
            v.setViewTreeLifecycleOwner(this)
            v.setViewTreeSavedStateRegistryOwner(this)
            v.setViewTreeViewModelStoreOwner(this)
            compose = v
        }
    }

    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        AssistLog.init(context)
        AssistLog.i("overlay shown${if (args?.getBoolean("wake") == true) " (wake word)" else ""}")
        shown = true
        dev.nullsect0r.aetheris.assistant.wake.WakeWord.sessionStarted(context)
        // The overlay is a visible window: Android allows starting the microphone service now (it starts paused).
        dev.nullsect0r.aetheris.assistant.wake.WakeWord.start(context, "overlay shown")
        registry.currentState = Lifecycle.State.RESUMED
        conversation?.stop()
        val c = Conversation(context, Repo.scope, host)
        conversation = c
        compose?.setContent { AetherisTheme { AssistSheet(c) { hide() } } }
        c.start()
    }

    private var shown = false

    override fun onHide() {
        shown = false
        dev.nullsect0r.aetheris.assistant.wake.WakeWord.sessionEnded(context)
        // The bouncer hides the session. A conversation waiting for the unlock carries on without the sheet: after
        // the unlock it does what it was asked (the dialer opens) and says so, then ends.
        val c = conversation
        if (c != null && c.state.value.phase == Phase.UNLOCKING) c.detach() else c?.stop()
        conversation = null
        registry.currentState = Lifecycle.State.CREATED
        super.onHide()
    }

    override fun onDestroy() {
        // Destroyed without onHide: let the wake word listen again (cheap insurance; a no-op when already ended).
        if (shown) dev.nullsect0r.aetheris.assistant.wake.WakeWord.sessionEnded(context)
        shown = false
        conversation?.stop()
        registry.currentState = Lifecycle.State.DESTROYED
        store.clear()
        super.onDestroy()
    }

    override fun onBackPressed() { hide() }

    private val host = object : Conversation.Host {
        override val locked get() = context.getSystemService(KeyguardManager::class.java).isKeyguardLocked
        override suspend fun unlock(): Boolean = Unlock.request(context) { startAssistantActivity(it) }   // keeps the session showing
        override fun launch(intent: Intent): Boolean = runCatching {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            if (intent.`package` == context.packageName) hide()   // the hand-off: the app takes over
            true
        }.onFailure { android.util.Log.w("AetherisAssist", "launch failed: $intent", it) }.getOrDefault(false)
        override fun close() { if (conversation != null) hide() }
    }
}
