// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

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
import dev.nullsect0r.aetheris.core.NotifyKeys

/** The two notification channels and the notifications the background check posts. */
object Notifier {
    const val CHANNEL_QUESTIONS = "questions"
    const val CHANNEL_MESSAGES = "messages"
    const val CHANNEL_MILESTONES = "milestones"
    const val CHANNEL_CONNECTION = "connection"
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
                description = "What Aetheris writes to you"
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_MILESTONES, "Milestones", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "An agent's own progress notes: releases, builds done, blockers"
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_CONNECTION, "Live connection", NotificationManager.IMPORTANCE_MIN).apply {
                description = "Shown while Keep a live connection is on"
                setShowBadge(false)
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

    fun question(ctx: Context, qid: String, thread: String, project: String?, question: String, options: List<String> = emptyList()) {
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
            .addAction(NotificationActions.answer(ctx, qid, thread, options, null, id))
            .extend(wear(NotifyKeys.question(qid)))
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

    /**
     * One pushed (or live-connection) notification: on its kind's channel, grouped by thread, tap
     * opens the thread. The event id is the notification id, so the same event never shows twice.
     */
    fun show(ctx: Context, p: PushPayload) {
        if (!canPost(ctx)) return
        val id = PushRules.notificationId(p.eventId)
        val n = NotificationCompat.Builder(ctx, PushRules.channel(p.kind))
            .setSmallIcon(R.drawable.ic_stat_aetheris)
            .setColor(ACCENT)
            .setContentTitle(p.title)
            .setContentText(p.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(p.body))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(if (p.kind == "question") NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setGroup("thread:${p.thread}")
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setContentIntent(open(ctx, p.thread, ("${p.thread}#$id").hashCode()))
            .apply {
                when {
                    p.kind == "question" && p.qid != null -> addAction(NotificationActions.answer(ctx, p.qid!!, p.thread, p.options, "ev", id))
                    p.kind == "message" -> addAction(NotificationActions.reply(ctx, p.thread, if (p.thread == "main") null else "aetheris", "ev", id))
                }
            }
            .extend(wear(p.key))
            .build()
        runCatching { NotificationManagerCompat.from(ctx).notify("ev", id, n) }
    }

    /**
     * The shared key on the watch side of a notification (core/Notify.kt): its bridge tag lets the
     * Aetheris watch app leave out ones it already showed itself; its dismissal id clears it on
     * both when dismissed on either.
     */
    private fun wear(key: String) = NotificationCompat.WearableExtender().setBridgeTag(NotifyKeys.bridgeTag(key)).setDismissalId(key)

    fun clearAll(ctx: Context) = NotificationManagerCompat.from(ctx).cancelAll()

    private const val MESSAGES_ID = 1001
}
