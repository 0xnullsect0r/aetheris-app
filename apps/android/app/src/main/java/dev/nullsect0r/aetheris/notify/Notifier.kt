// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)

package dev.nullsect0r.aetheris.notify

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import dev.nullsect0r.aetheris.MainActivity
import dev.nullsect0r.aetheris.R

/** The two notification channels and the notifications the background check posts. */
object Notifier {
    const val CHANNEL_QUESTIONS = "questions"
    const val CHANNEL_MESSAGES = "messages"
    const val EXTRA_THREAD = "dev.nullsect0r.aetheris.THREAD"
    private const val ACCENT = 0xFF4AA8F5.toInt()

    fun createChannels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_QUESTIONS, "Worker questions", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "A worker is waiting for your answer"
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_MESSAGES, "Messages from Aetheris", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "New replies in your main conversation"
            },
        )
    }

    fun canPost(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun open(ctx: Context, thread: String, req: Int): PendingIntent {
        val i = Intent(ctx, MainActivity::class.java)
            .putExtra(EXTRA_THREAD, thread)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    fun question(ctx: Context, qid: String, thread: String, project: String?, question: String) {
        if (!canPost(ctx)) return
        val id = ("q:$qid").hashCode()
        val n = NotificationCompat.Builder(ctx, CHANNEL_QUESTIONS)
            .setSmallIcon(R.drawable.ic_stat_aetheris)
            .setColor(ACCENT)
            .setContentTitle(if (project.isNullOrBlank()) "A worker has a question" else "$project has a question")
            .setContentText(question)
            .setStyle(NotificationCompat.BigTextStyle().bigText(question))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(open(ctx, thread, id))
            .build()
        runCatching { NotificationManagerCompat.from(ctx).notify(id, n) }
    }

    /** New assistant replies in main: one notification, updated with the latest. */
    fun messages(ctx: Context, name: String, texts: List<String>) {
        if (!canPost(ctx) || texts.isEmpty()) return
        val style = NotificationCompat.InboxStyle()
        texts.takeLast(5).forEach { style.addLine(it.lineSequence().firstOrNull().orEmpty()) }
        val latest = texts.last()
        val n = NotificationCompat.Builder(ctx, CHANNEL_MESSAGES)
            .setSmallIcon(R.drawable.ic_stat_aetheris)
            .setColor(ACCENT)
            .setContentTitle(name)
            .setContentText(latest)
            .setStyle(if (texts.size == 1) NotificationCompat.BigTextStyle().bigText(latest) else style.setSummaryText("${texts.size} new"))
            .setNumber(texts.size)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(open(ctx, "main", 1))
            .build()
        runCatching { NotificationManagerCompat.from(ctx).notify(MESSAGES_ID, n) }
    }

    fun clearAll(ctx: Context) = NotificationManagerCompat.from(ctx).cancelAll()

    private const val MESSAGES_ID = 1001
}
