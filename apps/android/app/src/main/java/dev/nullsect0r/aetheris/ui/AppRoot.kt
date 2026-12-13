// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)

package dev.nullsect0r.aetheris.ui

import android.net.Uri
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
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
}

object Routes {
    const val THREADS = "threads"
    const val THREAD = "thread/{id}"
    const val SETTINGS = "settings"
    fun thread(id: String) = "thread/" + Uri.encode(id)
}

@Composable
fun AppRoot() {
    val paired by Repo.paired.collectAsState()
    val link by AppEvents.pairLink.collectAsState()
    Box(Modifier.fillMaxSize().background(Ae.c.ink)) {
        if (!paired) {
            SetupScreen()
            return@Box
        }
        // A pairing link while already paired: offer to switch.
        if (link != null) {
            ConfirmDialog(
                title = "Pair with another instance?",
                text = "This phone is paired with ${Repo.prefs.instanceName}. Pairing again unpairs it first.",
                confirm = "Unpair and continue",
                onConfirm = { Repo.unpair() },
                onDismiss = { if (Repo.paired.value) AppEvents.pairLink.value = null },
            )
        }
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
                ChatScreen(id, onBack = { nav.popBackStack() })
            }
            composable(Routes.SETTINGS) {
                SettingsScreen(onBack = { nav.popBackStack() })
            }
        }
    }
}
