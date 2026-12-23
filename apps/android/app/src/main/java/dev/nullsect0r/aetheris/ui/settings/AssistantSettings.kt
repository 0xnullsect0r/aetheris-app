// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.settings

import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
    Spacer(Modifier.height(16.dp))
    Text("Voice assistant", style = AeType.bodyStrong, color = Ae.c.bone)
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
