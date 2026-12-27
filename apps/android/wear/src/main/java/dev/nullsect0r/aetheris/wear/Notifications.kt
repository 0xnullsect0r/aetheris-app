// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import androidx.wear.phone.interactions.notifications.BridgingConfig
import androidx.wear.phone.interactions.notifications.BridgingManager
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import dev.nullsect0r.aetheris.core.Answers
import dev.nullsect0r.aetheris.core.NotifyKeys
import dev.nullsect0r.aetheris.core.PushPayload
import dev.nullsect0r.aetheris.core.PushPayloads
import dev.nullsect0r.aetheris.core.ThreadStore
import dev.nullsect0r.aetheris.core.WatchNotifyPolicy
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage
import java.util.concurrent.TimeUnit

/**
 * The watch's own notifications, for when the phone isn't around (docs/wear.md): pushed to the
 * watch's own UnifiedPush endpoint if a distributor is installed on the watch, else a 15-minute
 * check for new questions. Never twice for one thing: keys are shared with the phone
 * (core/Notify.kt), and while a phone paired with the same instance is connected its bridged
 * notifications are the ones shown.
 */
object WearNotify {
    const val CHANNEL_QUESTIONS = "questions"
    const val CHANNEL_MESSAGES = "messages"
    private const val ACCENT = 0xFF4AA8F5.toInt()

    fun createChannels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL_QUESTIONS, "Worker questions", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "A worker is waiting for your answer"
        })
        nm.createNotificationChannel(NotificationChannel(CHANNEL_MESSAGES, "Messages and milestones", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "What Aetheris and the agents write to you"
        })
    }

    fun canPost(ctx: Context) = ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** Whether this watch should notify itself right now. */
    suspend fun allowed(ctx: Context): Boolean {
        val repo = WearRepo.init(ctx)
        if (!repo.paired.value || !repo.notifyOwn || repo.onScreen) return false
        val phone = PhoneLink.state(ctx, repo.url)
        if (!WatchNotifyPolicy.ownNotifications(repo.notifyOwn, phone.sameInstance, phone.connected, repo.onScreen)) return false
        // Not while the owner is active on another client (docs/protocol.md, "Presence"); unreachable = notify.
        val presence = withContext(Dispatchers.IO) { runCatching { repo.api().presenceState() }.getOrNull() }
        return !dev.nullsect0r.aetheris.core.Presence.holds(presence, System.currentTimeMillis() / 1000)
    }

    /** Posts [p] once (by its shared key), if the policy allows. */
    suspend fun offer(ctx: Context, p: PushPayload) {
        if (!canPost(ctx) || !allowed(ctx)) return
        val repo = WearRepo.init(ctx)
        if (!repo.firstTime(p.key)) return
        post(ctx, p)
        // The phone's copy of this one (if it comes back in range later) shouldn't bridge over it.
        val shown = repo.shownByWatch(p.key)
        runCatching {
            BridgingManager.fromContext(ctx).setConfig(
                BridgingConfig.Builder(ctx, true).addExcludedTags(shown.map(NotifyKeys::bridgeTag)).build(),
            )
        }
    }

    private fun post(ctx: Context, p: PushPayload) {
        val key = p.key
        val id = NotifyKeys.id(key)
        val open = Surfaces.open(ctx, p.thread, p.qid.takeIf { p.kind == "question" })
        val b = NotificationCompat.Builder(ctx, if (p.kind == "question") CHANNEL_QUESTIONS else CHANNEL_MESSAGES)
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
            .setContentIntent(open)
        if (p.kind == "question" && p.qid != null) {
            // the options in full, or the recommendation (core/Answers); never generated smart replies
            val choices = p.options.filter { it.isNotBlank() }.take(5).ifEmpty { listOf(Answers.RECOMMENDATION) }
            val input = RemoteInput.Builder(KEY_TEXT).setLabel("Answer").setChoices(choices.toTypedArray()).build()
            val i = Intent(ctx, AnswerReceiver::class.java).putExtra("qid", p.qid).putExtra("id", id)
                .putStringArrayListExtra("options", ArrayList(p.options))
            val pi = PendingIntent.getBroadcast(ctx, id, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
            b.addAction(NotificationCompat.Action.Builder(R.drawable.ic_stat_aetheris, "Answer", pi).addRemoteInput(input).setAllowGeneratedReplies(false).build())
        }
        runCatching { NotificationManagerCompat.from(ctx).notify(NotifyKeys.TAG, id, b.build()) }
    }

    fun cancelAll(ctx: Context) = runCatching { NotificationManagerCompat.from(ctx).cancelAll() }

    const val KEY_TEXT = "text"
}

/** An answer spoken or picked in a question notification on the watch. */
class AnswerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(WearNotify.KEY_TEXT)?.toString()?.trim()
        val qid = intent.getStringExtra("qid")
        if (text.isNullOrEmpty() || qid == null) return
        val repo = WearRepo.init(context.applicationContext)
        // a lone key or stray character is never an answer (core/Answers)
        val refused = Answers.problem(text, intent.getStringArrayListExtra("options") ?: arrayListOf())
        val done = goAsync()
        repo.scope.launch {
            val r = if (refused != null) Result.failure(IllegalArgumentException(refused)) else repo.answer(qid, text)
            val n = NotificationCompat.Builder(context, WearNotify.CHANNEL_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_aetheris)
                .setContentTitle(if (r.isSuccess) "Answered" else "Not sent")
                .setContentText(if (r.isSuccess) text else refused ?: repo.describe(r.exceptionOrNull()!!))
                .setSilent(true).setAutoCancel(true).setTimeoutAfter(if (r.isSuccess) 3000 else 60_000)
                .build()
            runCatching { NotificationManagerCompat.from(context).notify(NotifyKeys.TAG, intent.getIntExtra("id", 0), n) }
            done.finish()
        }
    }
}

/**
 * Is the phone app paired with this watch's instance, and connected? The Play phone app keeps a
 * Data Layer item `/aetheris/phone` {"url"} while paired (only apps with the same signing key see
 * each other's items, so a sideloaded watch with a Play phone reads nothing and notifies itself).
 */
object PhoneLink {
    const val PATH = "/aetheris/phone"

    data class State(val sameInstance: Boolean, val connected: Boolean)

    suspend fun state(ctx: Context, url: String): State = withTimeoutOrNull(4000) {
        runCatching {
            val items = Wearable.getDataClient(ctx).dataItems.await()
            val phone = try {
                items.firstOrNull { it.uri.path == PATH && WatchNotifyPolicy.sameInstance(DataMapItem.fromDataItem(it).dataMap.getString("url"), url) }
            } finally { items.release() }
            val node = phone?.uri?.host
            val connected = node != null && Wearable.getNodeClient(ctx).connectedNodes.await().any { it.id == node }
            State(phone != null, connected)
        }.getOrNull()
    } ?: State(sameInstance = false, connected = false)
}

/** UnifiedPush on the watch (when a distributor is installed on it): the watch's own endpoint. */
object WearPush {
    private const val INSTANCE = "watch"

    fun distributors(ctx: Context): List<String> = runCatching { UnifiedPush.getDistributors(ctx).filter { it != ctx.packageName } }.getOrDefault(emptyList())

    fun label(ctx: Context, pkg: String): String = runCatching {
        ctx.packageManager.getApplicationLabel(ctx.packageManager.getApplicationInfo(pkg, 0)).toString()
    }.getOrDefault(pkg)

    /** Registers with [pkg]; the endpoint arrives in [WearPushService.onNewEndpoint]. */
    fun enable(ctx: Context, pkg: String) {
        val repo = WearRepo.init(ctx)
        repo.pushError = ""
        repo.scope.launch {
            val vapid = runCatching { withContext(Dispatchers.IO) { repo.api().pushInfo().vapidPublicKey } }.getOrNull()
            withContext(Dispatchers.Main) {
                UnifiedPush.saveDistributor(ctx, pkg)
                runCatching { UnifiedPush.register(ctx, INSTANCE, "Aetheris watch", vapid) }
                    .recoverCatching { UnifiedPush.register(ctx, INSTANCE, "Aetheris watch", null) }
                    .onFailure { repo.pushError = it.message ?: "Registration failed" }
            }
        }
    }

    fun disable(ctx: Context) {
        val repo = WearRepo.init(ctx)
        val api = repo.api()
        repo.pushEndpoint = ""
        repo.scope.launch(Dispatchers.IO) { runCatching { api.deletePush() } }
        runCatching { UnifiedPush.unregister(ctx, INSTANCE) }
        runCatching { UnifiedPush.removeDistributor(ctx) }
        WatchChecks.sync(ctx)
    }

    /** With notifications on and exactly one distributor on the watch, use it without asking. */
    fun autoEnable(ctx: Context) {
        val repo = WearRepo.init(ctx)
        if (!repo.paired.value || !repo.notifyOwn || repo.pushEndpoint.isNotEmpty()) return
        distributors(ctx).singleOrNull()?.let { enable(ctx, it) }
    }
}

class WearPushService : PushService() {
    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        val repo = WearRepo.init(applicationContext)
        val p256dh = endpoint.pubKeySet?.pubKey
        val auth = endpoint.pubKeySet?.auth
        repo.scope.launch(Dispatchers.IO) {
            val err = when {
                !repo.paired.value -> "Not paired"
                p256dh == null || auth == null -> "The distributor gave no WebPush keys"
                else -> runCatching { repo.api().putPush(endpoint.url, p256dh, auth) }.exceptionOrNull()?.let { repo.describe(it) }
            }
            repo.pushEndpoint = if (err == null) endpoint.url else ""
            repo.pushError = err ?: ""
            WatchChecks.sync(applicationContext)
        }
    }

    override fun onMessage(message: PushMessage, instance: String) {
        if (!message.decrypted) return // only WebPush-encrypted payloads from the instance
        val p = PushPayloads.parse(message.content) ?: return
        val repo = WearRepo.init(applicationContext)
        repo.scope.launch { WearNotify.offer(applicationContext, p) }
        if (repo.onScreen) repo.scope.launch { repo.refresh() }
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) {
        WearRepo.init(applicationContext).apply { pushEndpoint = ""; pushError = "Registration failed (${reason.name})" }
    }

    override fun onUnregistered(instance: String) {
        WearRepo.init(applicationContext).pushEndpoint = ""
        WatchChecks.sync(applicationContext)
    }
}

/**
 * Every 15 minutes (with a network, not on low battery) while notifications are on and the watch
 * has no push endpoint: refresh the cached thread list (tile, complication, a fast start) and
 * notify questions that are new. Only threads that have a waiting question are read.
 */
class WatchCheckWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val repo = WearRepo.init(applicationContext)
        if (!repo.paired.value || repo.onScreen) return@withContext Result.success()
        repo.refresh()
        if (!repo.online.value) return@withContext Result.success()
        if (!repo.notifyOwn || repo.pushEndpoint.isNotEmpty() || !WearNotify.allowed(applicationContext)) return@withContext Result.success()
        val api = repo.api()
        // A question is in its project thread and in main: read the project's copy.
        val asking = repo.threads.value.filter { it.pendingQuestions > 0 && !it.archived }
            .let { l -> l.filter { !it.isMain }.ifEmpty { l } }.take(4)
        for (t in asking) {
            val items = runCatching { ThreadStore(t.id).apply { addPage(api.events(t.id, limit = 30).events, false) }.timeline }.getOrNull() ?: continue
            WearModel.openQuestions(items).forEach { q ->
                WearNotify.offer(applicationContext, PushPayload(
                    "question", t.id, "Question · ${q.project ?: t.title.ifBlank { PushPayloads.threadTitle(t.id) }}",
                    WearModel.plain(q.question), 0, q.qid, q.options,
                ))
            }
        }
        Result.success()
    }
}

/** Schedules or cancels the periodic check to match the settings. */
object WatchChecks {
    private const val NAME = "aetheris-watch-check"

    fun sync(ctx: Context) {
        val repo = WearRepo.init(ctx)
        val wm = runCatching { WorkManager.getInstance(ctx) }.getOrNull() ?: return
        if (repo.paired.value && repo.notifyOwn && repo.pushEndpoint.isEmpty()) {
            val req = PeriodicWorkRequestBuilder<WatchCheckWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build())
                .build()
            wm.enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, req)
        } else wm.cancelUniqueWork(NAME)
    }

    fun cancel(ctx: Context) { runCatching { WorkManager.getInstance(ctx).cancelUniqueWork(NAME) } }
}
