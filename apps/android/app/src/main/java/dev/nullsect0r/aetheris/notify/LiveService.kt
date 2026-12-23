// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.notify

import dev.nullsect0r.aetheris.BuildConfig
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import dev.nullsect0r.aetheris.MainActivity
import dev.nullsect0r.aetheris.R
import dev.nullsect0r.aetheris.core.InstanceUrl
import dev.nullsect0r.aetheris.data.Repo

/**
 * Settings → Keep a live connection (docs/push.md, for phones without a UnifiedPush distributor):
 * a foreground service that keeps the app's own event stream open and notifies with the same
 * rules as the server's push (PushRules.classify). An ongoing low-importance notification says so.
 */
class LiveService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val repo = Repo.init(applicationContext)
        if (!repo.prefs.liveConnection || !repo.prefs.paired || repo.prefs.demo) {
            stopSelf()
            return START_NOT_STICKY
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(this, Notifier.CHANNEL_CONNECTION)
            .setSmallIcon(R.drawable.ic_stat_aetheris)
            .setContentTitle("Connected to ${InstanceUrl.host(repo.prefs.instanceUrl)}")
            .setContentText("Keeping a live connection for notifications")
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(open)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build()
        ServiceCompat.startForeground(this, ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
        repo.liveNotify = true
        repo.startStream()
        return START_STICKY
    }

    override fun onDestroy() {
        val repo = Repo.init(applicationContext)
        repo.liveNotify = false
        if (!repo.foreground.value) repo.stopStream()
        super.onDestroy()
    }

    companion object {
        private const val ID = 7

        /**
         * Only the GitHub build has the live connection: Google Play requires a foreground-service
         * declaration for it, and push (UnifiedPush) covers Play installs. The play flavour's manifest
         * removes the service and its permissions (src/play/AndroidManifest.xml).
         */
        val available: Boolean get() = BuildConfig.STORE == "github"

        /** Start or stop to match the setting. */
        fun sync(ctx: Context) {
            if (!available) return
            val prefs = Repo.init(ctx).prefs
            val i = Intent(ctx, LiveService::class.java)
            if (prefs.liveConnection && prefs.paired && !prefs.demo) runCatching { ContextCompat.startForegroundService(ctx, i) }
            else ctx.stopService(i)
        }
    }
}

/** Starts the live connection after a reboot (or an app update) when it is on. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            LiveService.sync(context)
            dev.nullsect0r.aetheris.assistant.wake.WakeWord.start(context, intent.action ?: "boot")
            // After an update or a reboot Android should bind the assistant again; check that it did (it once didn't).
            val pending = goAsync()
            dev.nullsect0r.aetheris.assistant.AssistantHealth.checkSoon(context,
                if (intent.action == Intent.ACTION_BOOT_COMPLETED) "after boot" else "after an update", afterMs = 8_000) { pending.finish() }
        }
    }
}
