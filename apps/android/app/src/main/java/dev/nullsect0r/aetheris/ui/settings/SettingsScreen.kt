// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.settings

import android.widget.Toast
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import dev.nullsect0r.aetheris.notify.LiveService
import dev.nullsect0r.aetheris.notify.Push
import dev.nullsect0r.aetheris.ui.theme.Square
import dev.nullsect0r.aetheris.ui.theme.TextAction
import kotlinx.coroutines.launch
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import dev.nullsect0r.aetheris.ui.AppIcon
import dev.nullsect0r.aetheris.ui.AppIcons
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.nullsect0r.aetheris.BuildConfig
import dev.nullsect0r.aetheris.StoreLinks
import dev.nullsect0r.aetheris.WatchSetup
import dev.nullsect0r.aetheris.core.InstanceUrl
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.BackendInfo
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.ConfirmDialog
import dev.nullsect0r.aetheris.ui.theme.Hairline
import dev.nullsect0r.aetheris.ui.theme.IconAction
import dev.nullsect0r.aetheris.ui.theme.InfoRow
import dev.nullsect0r.aetheris.ui.theme.LabelRule
import dev.nullsect0r.aetheris.ui.theme.Mark
import dev.nullsect0r.aetheris.ui.theme.Notice
import dev.nullsect0r.aetheris.ui.theme.SecondaryButton
import dev.nullsect0r.aetheris.ui.theme.SwitchRow
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun SettingsScreen(onBack: () -> Unit) {
    val ctx = LocalContext.current
    val s by Repo.settings.collectAsState()
    val authLost by Repo.authLost.collectAsState()
    val prefs = Repo.prefs
    var backend by remember { mutableStateOf<BackendInfo?>(null) }
    var confirmUnpair by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        Repo.refreshSettings()
        backend = runCatching { withContext(Dispatchers.IO) { Repo.api().info() } }.getOrNull()
    }
    if (confirmUnpair) ConfirmDialog(
        "Unpair this phone?",
        "The app forgets ${prefs.instanceName} and its token. Remove the device on the website too, under Settings → Phones.",
        "Unpair", { Repo.unpair() }, { confirmUnpair = false },
    )

    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconAction(AeIcons.Back, "Back", onBack)
            Text("Settings", style = AeType.name, color = Ae.c.bone)
        }
        Hairline(color = Ae.c.lineStrong)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 20.dp)) {
            if (authLost) {
                Notice("This phone was removed from the instance. Unpair, then pair again with a new code.", error = true)
                Spacer(Modifier.height(16.dp))
            }
            val demo by Repo.demo.collectAsState()
            LabelRule("Instance")
            Spacer(Modifier.height(8.dp))
            if (demo) {
                Text(
                    "This is the demo: everything runs on this phone with scripted data. Settings are kept only here, until you exit the demo.",
                    style = AeType.small, color = Ae.c.paper,
                )
                Spacer(Modifier.height(12.dp))
                SecondaryButton("Exit demo", { Repo.exitDemo() }, Modifier.fillMaxWidth())
            } else {
            InfoRow("Name", backend?.name ?: prefs.instanceName)
            InfoRow("Address", InstanceUrl.host(prefs.instanceUrl), mono = true)
            // Three separately versioned parts: this app (About, below), the website that paired it, and the
            // orchestrator ("server") behind it. A bare "Version 0.2.0" read as the app's own version.
            var webVersion by remember { mutableStateOf<String?>(null) }
            LaunchedEffect(prefs.instanceUrl) {
                webVersion = runCatching { withContext(Dispatchers.IO) { dev.nullsect0r.aetheris.net.Api(prefs.instanceUrl).instance().version } }.getOrNull()
            }
            webVersion?.let { InfoRow("Website", it.removePrefix("v"), mono = true) }
            backend?.version?.let { InfoRow("Orchestrator", it, mono = true) }
            backend?.owner?.let { InfoRow("Owner", it) }
            InfoRow("This device", prefs.deviceName.ifBlank { "This phone" })
            Spacer(Modifier.height(12.dp))
            SecondaryButton("Unpair this phone", { confirmUnpair = true }, Modifier.fillMaxWidth(), danger = true, icon = AeIcons.Unlink)
            if (WatchSetup.available) WatchRow()
            CompanionCodeRow()
            }

            Spacer(Modifier.height(32.dp))
            LabelRule("Voice")
            SwitchRow(
                "Voice replies",
                if (demo) "Not available in the demo (it needs your instance's voice)."
                else if (backend?.voice?.tts == false) "Voice is off on your instance, so there's nothing to play."
                else "Read new replies aloud in the open thread, in your instance's voice.",
                s.voiceReplies, { Repo.updateSettings(s.copy(voiceReplies = it)) },
            )
            SwitchRow("Dictation", "A mic button in the composer, using this phone's speech recognition.", s.dictation, { Repo.updateSettings(s.copy(dictation = it)) })
            AssistantSettings(demo)

            Spacer(Modifier.height(24.dp))
            LabelRule("Chat")
            SwitchRow("Show thinking by default", "Open a running turn's thinking as it streams.", s.showThinking, { Repo.updateSettings(s.copy(showThinking = it)) })
            Spacer(Modifier.height(24.dp))
            LabelRule("Notifications")
            if (!demo) NotificationDelivery()
            SwitchRow("Worker questions", "When an agent asks you something.", s.notifyQuestions, { Repo.updateSettings(s.copy(notifyQuestions = it)) })
            SwitchRow("Messages", "What Aetheris writes to you, in any thread.", s.notifyMessages, { Repo.updateSettings(s.copy(notifyMessages = it)) })
            SwitchRow("Milestones", "An agent's own progress notes: releases, builds done, blockers.", s.notifyMilestones, { Repo.updateSettings(s.copy(notifyMilestones = it)) })
            Text(if (demo) "In the demo these stay on this phone." else "These settings are kept on your instance and shared with the website.", style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(top = 4.dp))

            Spacer(Modifier.height(32.dp))
            LabelRule("App icon")
            Spacer(Modifier.height(8.dp))
            var icon by remember { mutableStateOf(AppIcons.current(ctx)) }
            Column(Modifier.selectableGroup()) {
                AppIcon.entries.forEach { choice ->
                    IconChoice(choice, selected = icon == choice) {
                        if (icon != choice) {
                            icon = choice
                            AppIcons.set(ctx, choice)
                            Toast.makeText(ctx, "The new icon appears when you leave the app.", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
            Text(
                "Both follow themed icons on Android 13 and later.",
                style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(top = 4.dp),
            )

            Spacer(Modifier.height(32.dp))
            LabelRule("Home-screen widget")
            Spacer(Modifier.height(8.dp))
            Text(
                "Open questions, the newest one (tap to answer) and the agents working. Resize it for more.",
                style = AeType.small, color = Ae.c.paper,
            )
            val widgets = remember { android.appwidget.AppWidgetManager.getInstance(ctx) }
            if (widgets.isRequestPinAppWidgetSupported) {
                Spacer(Modifier.height(12.dp))
                SecondaryButton("Add to home screen", {
                    widgets.requestPinAppWidget(android.content.ComponentName(ctx, dev.nullsect0r.aetheris.widget.AetherisWidgetReceiver::class.java), null, null)
                }, Modifier.fillMaxWidth())
            } else Text("Add it from your home screen's widget list.", style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(top = 4.dp))

            Spacer(Modifier.height(32.dp))
            LabelRule("About")
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Mark(32.dp)
                Spacer(Modifier.width(12.dp))
                Column {
                    Text("Aetheris", style = AeType.name, color = Ae.c.bone)
                    Text("Version ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) · ${BuildConfig.STORE}", style = AeType.monoSmall, color = Ae.c.label)
                }
            }
            Spacer(Modifier.height(12.dp))
            Text(
                "Aetheris is free software under the GNU Affero General Public License v3 (AGPL-3.0-or-later).",
                style = AeType.small, color = Ae.c.paper,
            )
            Spacer(Modifier.height(8.dp))
            // GitHub build: "Update available: <version>" or "Check for updates" (nothing in the Play build).
            dev.nullsect0r.aetheris.update.StoreUpdates.AboutRow()
            LinkRow("Source code", AeIcons.External) { StoreLinks.open(ctx, StoreLinks.SOURCE) }
            LinkRow("License (GNU AGPL-3.0)", AeIcons.External) { StoreLinks.open(ctx, StoreLinks.LICENSE) }
            if (!demo) LinkRow("Privacy", AeIcons.External) { StoreLinks.open(ctx, StoreLinks.privacy(prefs.instanceUrl)) }
            if (BuildConfig.STORE == "play") LinkRow("Rate on Google Play", AeIcons.External) { StoreLinks.open(ctx, StoreLinks.playListing()) }
            else LinkRow("Releases", AeIcons.External) { StoreLinks.open(ctx, StoreLinks.releases()) }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun LinkRow(text: String, icon: ImageVector, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) { onClick() },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, style = AeType.body, color = Ae.c.accentBright, modifier = Modifier.weight(1f))
        Icon(icon, null, Modifier.size(18.dp), tint = Ae.c.label)
    }
}

/** One app icon option: a preview of the icon as the launcher draws it, its name and a radio. */
@Composable
private fun IconChoice(choice: AppIcon, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 72.dp)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(56.dp).border(1.dp, if (selected) Ae.c.accentBright else Ae.c.line).padding(1.dp)
                .clipToBounds().background(Color(choice.background)),
            contentAlignment = Alignment.Center,
        ) {
            // Adaptive (Default): the launcher shows the middle 72 of the 108 dp, so draw the foreground
            // 1.5 × the tile. Line is a plain full-size icon: draw it as it is.
            if (choice == AppIcon.LINE) Image(painterResource(choice.foreground), null, Modifier.size(48.dp))
            else Image(painterResource(choice.foreground), null, Modifier.requiredSize(81.dp))
        }
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(choice.title + if (choice == AppIcon.DEFAULT) " (default)" else "", style = AeType.bodyStrong, color = Ae.c.bone)
            Text(choice.detail, style = AeType.small, color = Ae.c.paper)
        }
        RadioButton(selected, null, colors = RadioButtonDefaults.colors(selectedColor = Ae.c.accentBright, unselectedColor = Ae.c.lineStrong))
    }
}

/** Push (UnifiedPush distributor), Keep a live connection, and a test (docs/push.md). */
@Composable
private fun NotificationDelivery() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val push by Push.state.collectAsState()
    var live by remember { mutableStateOf(Repo.prefs.liveConnection) }
    var picker by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { Push.refresh(ctx) }
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    fun ensurePermission() {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    val on = push.registered
    val status = when {
        push.busy -> "Registering…"
        on -> "On, through ${Push.label(ctx, push.distributor)}. New things arrive within seconds."
        push.error != null -> "Not working: ${push.error}"
        else -> "Off. Needs a UnifiedPush distributor app such as ntfy."
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button) {
            ensurePermission()
            val ds = Push.distributors(ctx)
            if (!on && ds.size == 1) Push.enable(ctx, ds.single()) else picker = true
        }.padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text("Push", style = AeType.bodyStrong, color = Ae.c.bone)
            Text(status, style = AeType.small, color = if (push.error != null && !on) Ae.c.danger else Ae.c.paper)
        }
        Text(if (on) Push.label(ctx, push.distributor) else "Off", style = AeType.control, color = Ae.c.accentBright)
    }
    if (picker) {
        val ds = remember { Push.distributors(ctx) }
        AlertDialog(
            onDismissRequest = { picker = false },
            shape = Square, containerColor = Ae.c.ink2, modifier = Modifier.border(1.dp, Ae.c.lineStrong),
            title = { Text("Push", style = AeType.title(20.sp), color = Ae.c.bone) },
            text = {
                Column {
                    if (ds.isEmpty()) {
                        Text(
                            "Push needs a UnifiedPush distributor: an app that keeps one connection to a push server for all your apps. " +
                                "ntfy is free and open source. Install it, then come back here.",
                            style = AeType.small, color = Ae.c.paper,
                        )
                    } else {
                        Text("Which app delivers the notifications?", style = AeType.small, color = Ae.c.paper)
                        ds.forEach { d ->
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(selected = on && push.distributor == d, role = Role.RadioButton) {
                                    picker = false; Push.enable(ctx, d)
                                },
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                RadioButton(on && push.distributor == d, null, colors = RadioButtonDefaults.colors(selectedColor = Ae.c.accentBright, unselectedColor = Ae.c.lineStrong))
                                Spacer(Modifier.width(12.dp))
                                Text(Push.label(ctx, d), style = AeType.body, color = Ae.c.bone)
                            }
                        }
                    }
                }
            },
            confirmButton = {
                if (ds.isEmpty()) TextAction("Get ntfy", { picker = false; StoreLinks.open(ctx, listOf("market://details?id=io.heckel.ntfy", "https://f-droid.org/packages/io.heckel.ntfy/")) })
                else if (on) TextAction("Turn off", { picker = false; Push.disable(ctx) }, color = Ae.c.danger)
            },
            dismissButton = { TextAction("Close", { picker = false }, color = Ae.c.paper) },
        )
    }
    if (LiveService.available) SwitchRow(
        "Keep a live connection",
        "Without push: a small always-on service keeps the app's own connection open (an ongoing notification; a little more battery). Otherwise the app checks about every 15 minutes.",
        live,
        { v ->
            ensurePermission()
            live = v
            Repo.prefs.liveConnection = v
            LiveService.sync(ctx)
        },
    )
    if (on) TextAction("Send a test notification", {
        scope.launch {
            Push.test()
                .onSuccess { n -> Toast.makeText(ctx, if (n > 0) "Sent. It should arrive in a few seconds." else "The instance has no push endpoint for this phone yet.", Toast.LENGTH_SHORT).show() }
                .onFailure { Toast.makeText(ctx, "Couldn't send: ${Repo.describe(it)}", Toast.LENGTH_SHORT).show() }
        }
    })
}

/** Settings → Set up watch (Play build): pairs the watch as its own device and sends it over. */
@Composable
private fun WatchRow() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<String?>(null) }
    var watches by remember { mutableStateOf<List<String>>(emptyList()) }
    LaunchedEffect(Unit) { watches = WatchSetup.watches(ctx) }
    Spacer(Modifier.height(16.dp))
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(enabled = !busy, role = Role.Button) {
            busy = true; result = null
            scope.launch {
                WatchSetup.setUp(ctx)
                    .onSuccess { result = "Sent to ${it.joinToString()}. Open Aetheris on the watch." }
                    .onFailure { result = it.message ?: Repo.describe(it) }
                busy = false
            }
        }.padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text("Set up watch", style = AeType.bodyStrong, color = Ae.c.bone)
            Text(
                result ?: if (watches.isEmpty()) "No watch connected. Pair your Wear OS watch with this phone first."
                else "Pairs ${watches.joinToString()} as its own device, removable on the website.",
                style = AeType.small, color = Ae.c.paper,
            )
        }
        Text(if (busy) "…" else "Set up", style = AeType.control, color = Ae.c.accentBright)
    }
}

/**
 * Settings → Pairing code for another device: POST /api/device/pair-code, shown big, for a watch
 * (or another phone) that pairs itself by code; the path when the Data Layer can't be used
 * (a Play phone app with a sideloaded watch app have different signing keys).
 */
@Composable
private fun CompanionCodeRow() {
    val scope = rememberCoroutineScope()
    var code by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    Spacer(Modifier.height(8.dp))
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(enabled = !busy, role = Role.Button) {
            busy = true; error = null
            scope.launch {
                runCatching { withContext(Dispatchers.IO) { dev.nullsect0r.aetheris.net.Api(Repo.prefs.instanceUrl, Repo.prefs.token).pairCode("Watch") } }
                    .onSuccess { code = it }
                    .onFailure { error = if ((it as? dev.nullsect0r.aetheris.net.ApiError)?.code == 404) "Your instance is too old for this. Use the website: Settings → Phones." else Repo.describe(it) }
                busy = false
            }
        }.padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text("Pairing code for another device", style = AeType.bodyStrong, color = Ae.c.bone)
            Text(error ?: "For a watch or phone that pairs with a code. It becomes its own device.", style = AeType.small, color = if (error != null) Ae.c.danger else Ae.c.paper)
        }
        Text(if (busy) "…" else "Show", style = AeType.control, color = Ae.c.accentBright)
    }
    code?.let { c ->
        AlertDialog(
            onDismissRequest = { code = null },
            shape = Square, containerColor = Ae.c.ink2, modifier = Modifier.border(1.dp, Ae.c.lineStrong),
            title = { Text("Pairing code", style = AeType.title(20.sp), color = Ae.c.bone) },
            text = {
                Column {
                    Text(c.take(4) + " " + c.drop(4), style = AeType.title(40.sp).copy(letterSpacing = 4.sp), color = Ae.c.accentBright,
                        modifier = Modifier.semantics { contentDescription = "Code " + c.toList().joinToString(" ") })
                    Spacer(Modifier.height(12.dp))
                    Text("On the watch: Pair with a code. Single use; it lasts 10 minutes.", style = AeType.small, color = Ae.c.paper)
                }
            },
            confirmButton = { TextAction("Done", { code = null }) },
        )
    }
}
