// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.settings

import android.Manifest
import android.app.NotificationManager
import android.app.role.RoleManager
import android.content.pm.PackageManager
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Alignment
import dev.nullsect0r.aetheris.BuildConfig
import dev.nullsect0r.aetheris.ui.theme.TextAction
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.nullsect0r.aetheris.assistant.AetherisVoiceService
import dev.nullsect0r.aetheris.assistant.AssistActivity
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.SecondaryButton

/**
 * Settings → Voice → the assistant (docs/PLAN-ASSISTANT.md, decision 1): make Aetheris the digital assistant (the role
 * request, or Settings → Default apps → Digital assistant app when the phone doesn't offer it), and try a conversation.
 */
@Composable
fun AssistantSettings(demo: Boolean) {
    val ctx = LocalContext.current
    var active by remember { mutableStateOf(AetherisVoiceService.isActive(ctx)) }
    LifecycleResumeEffect(Unit) { active = AetherisVoiceService.isActive(ctx); onPauseOrDispose {} }
    val role = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        active = AetherisVoiceService.isActive(ctx)
        if (!active) openAssistantSettings(ctx)
    }
    val health by dev.nullsect0r.aetheris.assistant.AssistantHealth.state.collectAsState()
    LifecycleResumeEffect(Unit) { dev.nullsect0r.aetheris.assistant.AssistantHealth.check(ctx); onPauseOrDispose {} }
    Spacer(Modifier.height(16.dp))
    Text("Voice assistant", style = AeType.bodyStrong, color = Ae.c.bone)
    if (!demo && health == dev.nullsect0r.aetheris.assistant.AssistantHealth.State.STALE) {
        Spacer(Modifier.height(8.dp))
        dev.nullsect0r.aetheris.ui.theme.Notice(
            "Android lost track of Aetheris as your assistant (this can happen after an update), so holding power does nothing. Choose another digital assistant app, then Aetheris again.",
            error = true, action = "Fix it", onAction = { runCatching { ctx.startActivity(dev.nullsect0r.aetheris.assistant.AssistantHealth.pickerIntent()) } },
        )
    }
    Text(
        when {
            demo -> "Not available in the demo: it talks to your instance."
            active -> "Aetheris is this phone's assistant. Hold the power button, or swipe up from a bottom corner, to talk. It works on the lock screen too."
            else -> "Talk to Aetheris hands-on: hold the power button, or swipe up from a corner, and ask. Replies are spoken in George's voice."
        },
        style = AeType.small, color = Ae.c.paper,
    )
    if (!demo) {
        Spacer(Modifier.height(12.dp))
        if (!active) SecondaryButton("Make Aetheris your assistant", {
            val rm = ctx.getSystemService(RoleManager::class.java)
            if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_ASSISTANT) && !rm.isRoleHeld(RoleManager.ROLE_ASSISTANT))
                runCatching { role.launch(rm.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT)) }.onFailure { openAssistantSettings(ctx) }
            else openAssistantSettings(ctx)
        }, Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        SecondaryButton("Talk to Aetheris", { ctx.startActivity(Intent(ctx, AssistActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }, Modifier.fillMaxWidth())
        if (dev.nullsect0r.aetheris.assistant.wake.WakeWord.available) {
            var wake by remember { mutableStateOf(dev.nullsect0r.aetheris.data.Repo.prefs.wakeWord) }
            dev.nullsect0r.aetheris.ui.theme.SwitchRow(
                "Hands-free: say “Aetheris”",
                "Listens on the phone for its name, even when locked, and opens the assistant. Nothing leaves the phone until it hears it. Uses some battery; shows a quiet notification.",
                wake, { on ->
                    wake = on; dev.nullsect0r.aetheris.data.Repo.prefs.wakeWord = on
                    if (on) dev.nullsect0r.aetheris.assistant.wake.WakeWord.start(ctx, "turned on in Settings")
                    else dev.nullsect0r.aetheris.assistant.wake.WakeWord.stop(ctx)
                },
            )
        }
        if (dev.nullsect0r.aetheris.assistant.wake.WakeWord.available) {
            val live by dev.nullsect0r.aetheris.assistant.wake.WakeWord.live.collectAsState()
            if (live.isNotEmpty()) Text("Hands-free now: $live", style = AeType.monoSmall, color = Ae.c.label)
            Spacer(Modifier.height(8.dp))
            // The near misses and hits it kept (3 s each, on the phone only), for training the next model on this voice.
            SecondaryButton("Share wake-word clips", {
                val zip = dev.nullsect0r.aetheris.assistant.wake.WakeWord.zipClips(ctx)
                if (zip == null) Toast.makeText(ctx, "No clips yet: they're kept when it hears, or nearly hears, “Aetheris”.", Toast.LENGTH_LONG).show()
                else {
                    val uri = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.packageName + ".files", zip)
                    val send = Intent(Intent.ACTION_SEND).setType("application/zip").putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    ctx.startActivity(Intent.createChooser(send, "Share wake-word clips").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
            }, Modifier.fillMaxWidth())
        }
        PauseChoice()
        PhonePermissions()
        Spacer(Modifier.height(12.dp))
        // What the assistant did and why a conversation ended, to send to Aetheris when something goes wrong.
        SecondaryButton("Share diagnostics log", {
            dev.nullsect0r.aetheris.assistant.AssistLog.init(ctx)
            val crashes = dev.nullsect0r.aetheris.CrashGuard.log(ctx).takeLast(20_000)
            val log = ((if (crashes.isNotBlank()) "== Crashes ==\n$crashes\n" else "") + "== Assistant ==\n" +
                dev.nullsect0r.aetheris.assistant.AssistLog.text().takeLast(40_000).ifBlank { "(the assistant hasn't run yet)" })
            val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_SUBJECT, "Aetheris diagnostics log").putExtra(Intent.EXTRA_TEXT, log)
            ctx.startActivity(Intent.createChooser(send, "Share diagnostics log").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }, Modifier.fillMaxWidth())
    }
}

/**
 * What the assistant may do on the phone (docs/PLAN-ASSISTANT.md, "Phone actions"): each permission is asked
 * only from here. Timers, alarms, media, apps and navigation need none.
 */
@Composable
private fun PhonePermissions() {
    val ctx = LocalContext.current
    var tick by remember { mutableStateOf(0) }
    LifecycleResumeEffect(Unit) { tick++; onPauseOrDispose {} }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { tick++ }
    fun has(p: String) = ctx.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
    @Suppress("UNUSED_EXPRESSION") tick
    Spacer(Modifier.height(16.dp))
    Text("Phone permissions", style = AeType.bodyStrong, color = Ae.c.bone)
    Text("Aetheris also needs the \"Phone actions\" switch for this phone on the website, under Settings → Devices.", style = AeType.small, color = Ae.c.paper)
    PermissionRow("Contacts", "Call and text people by name.", has(Manifest.permission.READ_CONTACTS)) { ask.launch(Manifest.permission.READ_CONTACTS) }
    PermissionRow("Calls", "Place a call you confirmed, instead of opening the dialer.", has(Manifest.permission.CALL_PHONE)) { ask.launch(Manifest.permission.CALL_PHONE) }
    if (BuildConfig.STORE == "github") PermissionRow("Texts", "Send a text you confirmed, instead of opening Messages.", has(Manifest.permission.SEND_SMS)) { ask.launch(Manifest.permission.SEND_SMS) }
    val nm = ctx.getSystemService(NotificationManager::class.java)
    PermissionRow("Do Not Disturb", "Turn Do Not Disturb on and off.", nm.isNotificationPolicyAccessGranted) {
        runCatching { ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}

/** How long a pause ends what you're saying (Endpointer): longer lets slow speech and mid-sentence pauses through. */
@Composable
private fun PauseChoice() {
    var pause by remember { mutableStateOf(dev.nullsect0r.aetheris.data.Repo.prefs.assistantPauseMs) }
    Spacer(Modifier.height(16.dp))
    Text("Pause before it answers", style = AeType.bodyStrong, color = Ae.c.bone)
    Text("How long you can pause mid-sentence before Aetheris takes it that you've finished.", style = AeType.small, color = Ae.c.paper)
    Row(Modifier.fillMaxWidth().padding(top = 8.dp)) {
        dev.nullsect0r.aetheris.core.assistant.Endpointer.PAUSES.forEach { (ms, label) ->
            val on = pause == ms
            TextAction("${if (on) "● " else ""}$label (${"%.1f".format(ms / 1000.0)} s)", {
                pause = ms; dev.nullsect0r.aetheris.data.Repo.prefs.assistantPauseMs = ms
            }, Modifier.weight(1f), color = if (on) Ae.c.accentBright else Ae.c.label)
        }
    }
}

@Composable
private fun PermissionRow(title: String, detail: String, granted: Boolean, onAllow: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = AeType.body, color = Ae.c.bone)
            Text(detail, style = AeType.small, color = Ae.c.label)
        }
        if (granted) Text("Allowed", style = AeType.monoSmall, color = Ae.c.ok)
        else TextAction("Allow", onAllow)
    }
}

/** The phone's own page for the assistant: Digital assistant app (Pixel), else Default apps. */
private fun openAssistantSettings(ctx: Context) {
    val tries = listOf(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS), Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS), Intent(Settings.ACTION_SETTINGS))
    for (i in tries) {
        if (runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) {
            Toast.makeText(ctx, "Choose Aetheris as the digital assistant app", Toast.LENGTH_LONG).show()
            return
        }
    }
}
