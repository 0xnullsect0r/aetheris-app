// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.app.NotificationManager
import android.app.PendingIntent
import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.core.app.NotificationCompat
import dev.nullsect0r.aetheris.R
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.notify.Notifier
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/**
 * Is Aetheris really the phone's assistant? The role can be held and the service selected while Android never binds
 * it again (seen on 2026-12-23 after an update: holding power vibrated and nothing opened, until Ari chose another
 * assistant and Aetheris again). The service lives in this process, so "selected but not bound for a while" is
 * visible here. An app can't re-select itself; this logs it and asks the owner to choose Aetheris again.
 */
object AssistantHealth {
    enum class State { NOT_CHOSEN, OK, STALE }

    /** The last state seen (Settings shows a fix-it notice when STALE). */
    val state = MutableStateFlow(State.OK)

    private const val NOTE_ID = 7301

    /** Chosen (role held or selected) but Android hasn't bound the service: stale. */
    fun classify(held: Boolean, selected: Boolean, bound: Boolean): State = when {
        !held && !selected -> State.NOT_CHOSEN
        bound -> State.OK
        else -> State.STALE
    }

    fun check(ctx: Context): State {
        val held = runCatching { ctx.getSystemService(RoleManager::class.java)?.isRoleHeld(RoleManager.ROLE_ASSISTANT) == true }.getOrDefault(false)
        val selected = AetherisVoiceService.isActive(ctx)
        val bound = AetherisVoiceService.instance != null
        val s = classify(held, selected, bound)
        state.value = s
        AssistLog.init(ctx)
        AssistLog.i("assistant health: $s (role held $held, selected $selected, service bound $bound)")
        return s
    }

    /**
     * Check after Android has had time to bind the service (it binds the active assistant at boot, after an update,
     * and when our process starts): if it's still unbound, say so in a notification.
     */
    fun checkSoon(ctx: Context, why: String, afterMs: Long = 20_000, done: () -> Unit = {}) {
        val app = ctx.applicationContext
        Repo.init(app)
        Repo.scope.launch {
            try {
                delay(afterMs)
                AssistLog.init(app)
                AssistLog.i("assistant health check ($why)")
                if (check(app) == State.STALE) notifyStale(app) else app.getSystemService(NotificationManager::class.java).cancel(NOTE_ID)
            } finally { done() }
        }
    }

    /** The phone's own page for choosing the assistant (Digital assistant app on a Pixel). */
    fun pickerIntent(): Intent = Intent(Settings.ACTION_VOICE_INPUT_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    private fun notifyStale(ctx: Context) {
        if (!Notifier.canPost(ctx)) return
        Notifier.createChannels(ctx)
        val pi = PendingIntent.getActivity(ctx, NOTE_ID, pickerIntent(), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(ctx, Notifier.CHANNEL_MESSAGES)
            .setSmallIcon(R.drawable.ic_stat_aetheris)
            .setContentTitle("Holding power won't open Aetheris")
            .setContentText("Android lost track of Aetheris as your assistant. Tap, choose another assistant, then Aetheris again.")
            .setStyle(NotificationCompat.BigTextStyle().bigText("Android lost track of Aetheris as your assistant (this can happen after an update). Tap here, choose another digital assistant app, then choose Aetheris again."))
            .setContentIntent(pi).setAutoCancel(true)
            .build()
        runCatching { ctx.getSystemService(NotificationManager::class.java).notify(NOTE_ID, n) }
    }
}
