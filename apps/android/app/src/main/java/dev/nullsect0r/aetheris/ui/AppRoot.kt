// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui

import android.net.Uri
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.Hairline
import dev.nullsect0r.aetheris.ui.theme.TextAction
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.nullsect0r.aetheris.core.PairLink
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.ui.chat.ChatScreen
import dev.nullsect0r.aetheris.ui.chat.ImageViewer
import dev.nullsect0r.aetheris.ui.chat.ShareTargetDialog
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.ThreadLists
import dev.nullsect0r.aetheris.ui.settings.SettingsScreen
import dev.nullsect0r.aetheris.ui.setup.SetupScreen
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.ConfirmDialog
import dev.nullsect0r.aetheris.ui.threads.ThreadsScreen
import kotlinx.coroutines.flow.MutableStateFlow

/** Things that arrive from outside the UI: a pairing link, a notification tap. */
object AppEvents {
    val pairLink = MutableStateFlow<PairLink?>(null)
    val openThread = MutableStateFlow<String?>(null)
    /** The thread last shown (the thread list opens the folders holding it). */
    val currentThread = MutableStateFlow<String?>(null)
    /** Images shared into the app, waiting for the owner to pick a thread. */
    val shared = MutableStateFlow<List<android.net.Uri>?>(null)
    /** Images handed to a thread's composer (thread id → uris), taken by that composer. */
    val compose = MutableStateFlow<Pair<String, List<android.net.Uri>>?>(null)
    /** "Reply with quote" from a message's menu: thread id → the message's text, taken by that thread's composer. */
    val quote = MutableStateFlow<Pair<String, String>?>(null)
    /** The "Jump to thread" quick switcher is open. */
    val switcher = MutableStateFlow(false)
    /** The full-screen image viewer: a message's images and the one tapped. */
    val viewer = MutableStateFlow<Pair<List<dev.nullsect0r.aetheris.core.Attachment>, Int>?>(null)
}

object Routes {
    const val THREADS = "threads"
    const val THREAD = "thread/{id}"
    const val SETTINGS = "settings"
    fun thread(id: String) = "thread/" + Uri.encode(id)
}

@Composable
fun AppRoot() {
    val demo by Repo.demo.collectAsState()
    val viewer by AppEvents.viewer.collectAsState()
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().background(Ae.c.ink)) {
            if (demo) DemoBar()
            // Under the demo bar the screens' own status-bar padding is already taken.
            Box(Modifier.weight(1f).then(if (demo) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier)) { Screens() }
        }
        viewer?.let { (list, i) -> ImageViewer(list, i) { AppEvents.viewer.value = null } }
        // GitHub build: checks for a newer release on open and offers it (empty in the Play build).
        dev.nullsect0r.aetheris.update.StoreUpdates.Host()
    }
}

/** On every screen in demo mode: what this is, and the way out. */
@Composable
private fun DemoBar() {
    Row(
        Modifier.fillMaxWidth().background(Ae.c.ink3).statusBarsPadding().heightIn(min = 40.dp).padding(start = 16.dp, end = 4.dp)
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(7.dp).background(Ae.c.accentBright))
        Spacer(Modifier.width(10.dp))
        Text("Demo — not connected to an instance", style = AeType.monoSmall, color = Ae.c.bone, modifier = Modifier.weight(1f), maxLines = 2)
        TextAction("Exit demo", { Repo.exitDemo() })
    }
    Hairline(color = Ae.c.lineStrong)
}

@Composable
private fun Screens() {
    val paired by Repo.paired.collectAsState()
    val link by AppEvents.pairLink.collectAsState()
    Box(Modifier.fillMaxSize()) {
        if (!paired) {
            SetupScreen()
            return@Box
        }
        // A pairing link while already paired: offer to switch.
        if (link != null) {
            ConfirmDialog(
                title = "Pair with another instance?",
                text = if (Repo.prefs.demo) "This leaves the demo." else "This phone is paired with ${Repo.prefs.instanceName}. Pairing again unpairs it first.",
                confirm = "Unpair and continue",
                onConfirm = { Repo.unpair() },
                onDismiss = { if (Repo.paired.value) AppEvents.pairLink.value = null },
            )
        }
        // Images shared into the app: pick the thread, then they wait in its composer.
        val shared by AppEvents.shared.collectAsState()
        val threads by Repo.threads.collectAsState()
        shared?.let { uris ->
            val targets = ThreadLists.split(threads).let { listOfNotNull(it.main ?: ThreadInfo("main", "main", "Aetheris")) + it.projects }
            ShareTargetDialog(uris.size, targets, onPick = { id ->
                AppEvents.compose.value = id to uris
                AppEvents.shared.value = null
                AppEvents.openThread.value = id
            }, onDismiss = { AppEvents.shared.value = null })
        }
        val switching by AppEvents.switcher.collectAsState()
        if (switching) dev.nullsect0r.aetheris.ui.threads.QuickSwitcher(threads, onPick = { id ->
            AppEvents.switcher.value = false
            AppEvents.openThread.value = id
        }, onDismiss = { AppEvents.switcher.value = false })
        val nav = rememberNavController()
        val open by AppEvents.openThread.collectAsState()
        LaunchedEffect(open) {
            open?.let {
                nav.navigate(Routes.thread(it)) { popUpTo(Routes.THREADS); launchSingleTop = true }
                AppEvents.openThread.value = null
            }
        }
        NavHost(
            nav, Routes.THREADS,
            enterTransition = { fadeIn() }, exitTransition = { fadeOut() },
            popEnterTransition = { fadeIn() }, popExitTransition = { fadeOut() },
        ) {
            composable(Routes.THREADS) {
                ThreadsScreen(
                    onOpen = { nav.navigate(Routes.thread(it)) { launchSingleTop = true } },
                    onSettings = { nav.navigate(Routes.SETTINGS) { launchSingleTop = true } },
                )
            }
            composable(Routes.THREAD, arguments = listOf(navArgument("id") { type = NavType.StringType })) { e ->
                val id = e.arguments?.getString("id") ?: "main"
                LaunchedEffect(id) { AppEvents.currentThread.value = id }
                ChatScreen(id, onBack = { nav.popBackStack() })
            }
            composable(Routes.SETTINGS) {
                SettingsScreen(onBack = { nav.popBackStack() })
            }
        }
    }
}
