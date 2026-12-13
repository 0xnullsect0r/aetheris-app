// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.notify

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import dev.nullsect0r.aetheris.data.Repo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.util.UUID

/**
 * Answer and Reply on notifications (RemoteInput). They work from the shade and, bridged, from a
 * Wear OS watch: a question's options are offered as choices, a reply has a few quick ones.
 */
object NotificationActions {
    const val KEY = "text"
    private const val ACTION = "dev.nullsect0r.aetheris.NOTIFICATION_ACTION"
    val QUICK = arrayOf<CharSequence>("Yes", "No", "Go ahead", "Status?", "Thanks")

    private fun pending(ctx: Context, extras: Intent.() -> Unit, req: Int): PendingIntent {
        val i = Intent(ctx, NotificationActionReceiver::class.java).setAction(ACTION).apply(extras)
        // Mutable: the system fills in the RemoteInput results.
        return PendingIntent.getBroadcast(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
    }

    fun answer(ctx: Context, qid: String, thread: String, options: List<String>, tag: String?, id: Int): NotificationCompat.Action {
        val input = RemoteInput.Builder(KEY).setLabel("Answer").apply {
            if (options.isNotEmpty()) setChoices(options.take(5).toTypedArray())
        }.build()
        val pi = pending(ctx, { putExtra("kind", "answer"); putExtra("qid", qid); putExtra("thread", thread); putExtra("tag", tag); putExtra("id", id) }, ("a:$qid").hashCode())
        return NotificationCompat.Action.Builder(dev.nullsect0r.aetheris.R.drawable.ic_stat_aetheris, "Answer", pi)
            .addRemoteInput(input).setAllowGeneratedReplies(true)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).build()
    }

    fun reply(ctx: Context, thread: String, to: String?, tag: String?, id: Int): NotificationCompat.Action {
        val input = RemoteInput.Builder(KEY).setLabel("Reply").setChoices(QUICK).build()
        val pi = pending(ctx, { putExtra("kind", "reply"); putExtra("thread", thread); putExtra("to", to); putExtra("tag", tag); putExtra("id", id) }, ("r:$thread:$id").hashCode())
        return NotificationCompat.Action.Builder(dev.nullsect0r.aetheris.R.drawable.ic_stat_aetheris, "Reply", pi)
            .addRemoteInput(input).setAllowGeneratedReplies(true)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).build()
    }
}

/** Posts an Answer or Reply typed or spoken into a notification, then settles the notification. */
class NotificationActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(NotificationActions.KEY)?.toString()?.trim()
        if (text.isNullOrEmpty()) return
        val repo = Repo.init(context.applicationContext)
        val done = goAsync()
        Repo.scope.launch(Dispatchers.IO) {
            val r = runCatching {
                when (intent.getStringExtra("kind")) {
                    "answer" -> repo.api().answer(intent.getStringExtra("qid") ?: error("no question"), text)
                    else -> repo.api().send(intent.getStringExtra("thread") ?: "main", text, "c-" + UUID.randomUUID(), intent.getStringExtra("to"))
                }
            }
            // Replace the notification with a quiet confirmation (or the error), so the action's
            // spinner ends; it goes away by itself.
            val n = NotificationCompat.Builder(context, Notifier.CHANNEL_MESSAGES)
                .setSmallIcon(dev.nullsect0r.aetheris.R.drawable.ic_stat_aetheris)
                .setContentTitle(if (r.isSuccess) "Sent" else "Not sent")
                .setContentText(if (r.isSuccess) text else repo.describe(r.exceptionOrNull()!!))
                .setSilent(true).setAutoCancel(true).setTimeoutAfter(if (r.isSuccess) 4000 else 60_000)
                .build()
            val tag = intent.getStringExtra("tag")
            val id = intent.getIntExtra("id", 0)
            runCatching { NotificationManagerCompat.from(context).notify(tag, id, n) }
            // setTimeoutAfter isn't honoured for an updated notification on every launcher: clear
            // a successful one ourselves (within goAsync's time).
            if (r.isSuccess) { kotlinx.coroutines.delay(2500); runCatching { NotificationManagerCompat.from(context).cancel(tag, id) } }
            repo.requestThreads()
            done.finish()
        }
    }
}
