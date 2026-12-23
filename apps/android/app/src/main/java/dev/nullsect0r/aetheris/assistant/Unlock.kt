// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

/**
 * "Unlock to continue" for the assistant (docs/PLAN-ASSISTANT.md, "Lock screen"): an invisible activity shown over the
 * lock screen asks for the bouncer with requestDismissKeyguard and reports whether Ari unlocked.
 */
object Unlock {
    @Volatile private var pending: CompletableDeferred<Boolean>? = null

    suspend fun request(ctx: Context, start: (Intent) -> Unit): Boolean {
        if (!ctx.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return true
        pending?.complete(false)
        val d = CompletableDeferred<Boolean>().also { pending = it }
        runCatching { start(Intent(ctx, UnlockActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.onFailure { return false }
        return withTimeoutOrNull(60_000) { d.await() } ?: false
    }

    internal fun done(ok: Boolean) { pending?.complete(ok); pending = null }
}

class UnlockActivity : Activity() {
    private var asked = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
    }

    // Asked once the window has focus, after the keyguard's occlude animation: asked earlier (onCreate, onResume),
    // that animation withdraws the bouncer at once and the request is cancelled.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) ask()
    }

    override fun onResume() {
        super.onResume()
        window.decorView.postDelayed({ ask() }, 600)   // in case focus never comes
    }

    private fun ask() {
        if (asked || isFinishing) return
        asked = true
        val km = getSystemService(KeyguardManager::class.java)
        if (!km.isKeyguardLocked) { Unlock.done(true); finish(); return }
        km.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            // Stays a moment after success so the assistant, now behind it, may still start the app it was asked for.
            override fun onDismissSucceeded() { Unlock.done(true); window.decorView.postDelayed({ finish() }, 1500) }
            override fun onDismissCancelled() { Unlock.done(false); finish() }
            override fun onDismissError() { Unlock.done(false); finish() }
        })
    }

    override fun onDestroy() {
        if (!isChangingConfigurations) Unlock.done(false)   // no-op once answered
        super.onDestroy()
    }
}
