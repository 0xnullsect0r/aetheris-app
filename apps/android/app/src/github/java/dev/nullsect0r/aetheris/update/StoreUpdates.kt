// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.update

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.nullsect0r.aetheris.BuildConfig
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.PrimaryButton
import dev.nullsect0r.aetheris.ui.theme.SecondaryButton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** GitHub flavour: the self-updater's launch check, dialog and Settings row (src/play has the same API, empty). */
object StoreUpdates {
    const val selfUpdates = true
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    /** On app open (once per process): a quiet check, then the dialog whenever there is something to show. */
    @Composable
    fun Host() {
        val ctx = LocalContext.current
        LaunchedEffect(Unit) {
            if (!Updater.launchChecked) {
                Updater.launchChecked = true
                Updater.check(ctx, quiet = true)
            }
        }
        val st by Updater.state.collectAsState()
        // Re-read the install permission whenever the app comes back (e.g. from "Install unknown apps").
        var canInstall by remember { mutableStateOf(Updater.canInstall(ctx)) }
        val owner = LocalLifecycleOwner.current
        DisposableEffect(owner) {
            val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) canInstall = Updater.canInstall(ctx) }
            owner.lifecycle.addObserver(obs)
            onDispose { owner.lifecycle.removeObserver(obs) }
        }
        val s = st
        val title: String
        val body: String
        when (s) {
            is Updater.State.Available -> {
                title = "Update available"
                body = "Aetheris ${s.release.version} is out; you have ${BuildConfig.VERSION_NAME}. It downloads from GitHub, " +
                    "is checked against the release's SHA-256, and Android asks you to confirm the install." +
                    (if (s.release.notes.isNotBlank()) "\n\n${s.release.notes}" else "")
            }
            is Updater.State.Downloading -> { title = "Downloading ${s.release.version}"; body = "${(s.fraction * 100).toInt()}%" }
            is Updater.State.Installing -> { title = "Installing ${s.release.version}"; body = "Confirm in Android's prompt. The app restarts when it's done." }
            is Updater.State.UpToDate -> { title = "Up to date"; body = "You have the newest version, ${BuildConfig.VERSION_NAME}." }
            is Updater.State.Failed -> { title = "Update failed"; body = s.message }
            else -> return
        }
        Dialog({ if (s !is Updater.State.Downloading && s !is Updater.State.Installing) Updater.dismiss() }) {
            Column(Modifier.fillMaxWidth().background(Ae.c.ink2).border(1.dp, Ae.c.lineStrong).padding(20.dp)) {
                Text(title, style = AeType.title(20.sp), color = Ae.c.bone)
                Spacer(Modifier.height(10.dp))
                Box(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                    Text(body, style = AeType.body, color = Ae.c.paper, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                }
                if (s is Updater.State.Downloading) {
                    Spacer(Modifier.height(12.dp))
                    LinearProgressIndicator(progress = { s.fraction }, modifier = Modifier.fillMaxWidth(), color = Ae.c.accent, trackColor = Ae.c.line)
                }
                Spacer(Modifier.height(18.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    when (s) {
                        is Updater.State.Available -> {
                            if (!canInstall) {
                                Text("First allow Aetheris to install apps (Android asks once).", style = AeType.small, color = Ae.c.label)
                                PrimaryButton("Allow installs", { Updater.openInstallPermission(ctx) }, Modifier.fillMaxWidth())
                            } else PrimaryButton("Update to ${s.release.version}", { scope.launch { Updater.install(ctx, s.release) } }, Modifier.fillMaxWidth())
                            SecondaryButton("Later", { Updater.dismiss() }, Modifier.fillMaxWidth())
                        }
                        is Updater.State.Failed -> {
                            s.release?.let { r -> PrimaryButton("Try again", { scope.launch { Updater.install(ctx, r) } }, Modifier.fillMaxWidth()) }
                            SecondaryButton("Close", { Updater.dismiss() }, Modifier.fillMaxWidth())
                        }
                        is Updater.State.UpToDate -> SecondaryButton("OK", { Updater.dismiss() }, Modifier.fillMaxWidth())
                        else -> {}
                    }
                }
            }
        }
    }

    /** Settings → About: "Update available: <version>" (tap to update) or "Check for updates". */
    @Composable
    fun AboutRow() {
        val ctx = LocalContext.current
        val available by Updater.available.collectAsState()
        val st by Updater.state.collectAsState()
        val checking = st is Updater.State.Checking
        val a = available
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, enabled = !checking) {
                if (a != null) Updater.reopen() else scope.launch { Updater.check(ctx, quiet = false) }
            },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (a != null) {
                Box(Modifier.size(8.dp).background(Ae.c.accentBright))
                Spacer(Modifier.width(10.dp))
            }
            Text(
                when {
                    checking -> "Checking for updates…"
                    a != null -> "Update available: ${a.version}"
                    else -> "Check for updates"
                },
                style = AeType.body, color = Ae.c.accentBright, modifier = Modifier.weight(1f),
            )
        }
    }
}
