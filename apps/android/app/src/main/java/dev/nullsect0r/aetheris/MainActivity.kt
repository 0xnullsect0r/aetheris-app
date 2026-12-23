// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris

import android.content.Intent
import android.net.Uri
import androidx.core.content.IntentCompat
import dev.nullsect0r.aetheris.core.Uploads
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import dev.nullsect0r.aetheris.core.PairLinks
import dev.nullsect0r.aetheris.notify.Notifier
import dev.nullsect0r.aetheris.ui.AppEvents
import dev.nullsect0r.aetheris.ui.AppRoot
import dev.nullsect0r.aetheris.ui.theme.AetherisTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Dark only: light-on-dark system bars whatever the phone's own theme is.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) handle(intent)
        setContent { AetherisTheme { AppRoot() } }
        // Is Android still running Aetheris as the assistant? (Logged; a notification and a Settings notice if not.)
        if (savedInstanceState == null) dev.nullsect0r.aetheris.assistant.AssistantHealth.checkSoon(this, "app opened", afterMs = 10_000)
        // From the foreground Android always lets the microphone service start (it may refuse from the background).
        dev.nullsect0r.aetheris.assistant.wake.WakeWord.start(this, "app opened")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent?) {
        intent ?: return
        // Images shared into the app: AppRoot asks which thread they go to.
        if (intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE) {
            val uris = if (intent.action == Intent.ACTION_SEND) listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            else IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            if (uris.isNotEmpty()) AppEvents.shared.value = uris.take(Uploads.MAX_PER_MESSAGE)
        }
        // aetheris://thread/<id> (the eDEX-DE launcher's hand-off) and aetheris://open?thread=<id> (the watch).
        if (intent.action == Intent.ACTION_VIEW && intent.data?.scheme == "aetheris" && intent.data?.host in setOf("thread", "open")) {
            dev.nullsect0r.aetheris.core.DeepLinks.thread(intent.dataString)?.let { AppEvents.openThread.value = it }
            return
        }
        if (intent.action == Intent.ACTION_VIEW) {
            intent.dataString?.let(PairLinks::parse)?.let { AppEvents.pairLink.value = it }
        }
        intent.getStringExtra(Notifier.EXTRA_THREAD)?.let { AppEvents.openThread.value = it }
    }
}
