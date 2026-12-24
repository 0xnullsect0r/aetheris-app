// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.Manifest
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.ui.theme.AetherisTheme

/**
 * The same conversation without the overlay (docs/PLAN-ASSISTANT.md, decision 10): the launcher shortcut "Talk to
 * Aetheris", ACTION_ASSIST / ACTION_VOICE_COMMAND, and Settings → Try the assistant. When Aetheris is the phone's
 * assistant it hands over to the system overlay; otherwise it shows the sheet itself.
 */
class AssistActivity : ComponentActivity() {
    private var conversation: Conversation? = null

    private val askMic = registerForActivityResult(ActivityResultContracts.RequestPermission()) { begin() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        getSystemService(android.app.NotificationManager::class.java).cancel(7304)   // the wake word's "tap to talk"
        Repo.init(applicationContext)
        // Prefer the real overlay (it works the same everywhere, over the lock screen too) when Aetheris holds the
        // assistant role.
        AssistLog.init(this)
        val active = AetherisVoiceService.isActive(this)
        if (active && AetherisVoiceService.show()) { AssistLog.i("assist activity: handed to the assistant overlay"); finish(); return }
        AssistLog.i("assist activity: own sheet (selected $active, service bound ${AetherisVoiceService.instance != null})")
        if (active) AssistantHealth.check(this)   // selected but not bound: the stale state, logged
        if (locked) { setShowWhenLocked(true); setTurnScreenOn(true) }
        dev.nullsect0r.aetheris.assistant.wake.WakeWord.sessionStarted(this)   // the wake word lets go of the microphone
        ownSheet = true
        enableEdgeToEdge()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) begin()
        else askMic.launch(Manifest.permission.RECORD_AUDIO)
    }

    private val locked get() = getSystemService(KeyguardManager::class.java).isKeyguardLocked

    private fun begin() {
        if (conversation != null || isFinishing) return
        val c = Conversation(this, Repo.scope, host)
        conversation = c
        setContent { AetherisTheme { AssistSheet(c) { finish() } } }
        c.start()
    }

    private var ownSheet = false

    override fun onDestroy() {
        conversation?.stop()
        conversation = null
        if (ownSheet) dev.nullsect0r.aetheris.assistant.wake.WakeWord.sessionEnded(this)
        super.onDestroy()
    }

    private val host = object : Conversation.Host {
        override val locked get() = this@AssistActivity.locked
        override suspend fun unlock(): Boolean = Unlock.request(this@AssistActivity) { startActivity(it) }
        override fun launch(intent: Intent): Boolean = runCatching {
            startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            if (intent.`package` == packageName) finish()
            true
        }.getOrDefault(false)
        override fun close() { finish() }
    }
}
