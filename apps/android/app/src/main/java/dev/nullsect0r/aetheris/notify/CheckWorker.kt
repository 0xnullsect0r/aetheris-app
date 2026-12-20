// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.notify

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.ApiError
import dev.nullsect0r.aetheris.net.EventStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/**
 * Every 15 minutes while the app is in the background: read the stream since the last event the
 * app has seen and notify about new worker questions and Aetheris's replies in main. In the
 * foreground it does nothing (the open app shows them itself).
 */
class CheckWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val repo = Repo.init(applicationContext)
        val prefs = repo.prefs
        // The demo has no instance: nothing to check, and no network at all.
        // The last resort: nothing to do when push or the live connection already notify.
        if (!prefs.paired || prefs.demo || repo.foreground.value || prefs.pushEndpoint.isNotEmpty() || (prefs.liveConnection && LiveService.available)) return@withContext Result.success()
        val since = prefs.lastSeenId
        try {
            val api = dev.nullsect0r.aetheris.net.Api(prefs.instanceUrl, prefs.token)
            if (since < 0) {
                // Never connected: start from now.
                api.threads().mapNotNull { it.last?.eventId }.maxOrNull()?.let { prefs.lastSeenId = it }
                return@withContext Result.success()
            }
            val (events, reset) = EventStream.drain(api, since)
            if (repo.foreground.value) return@withContext Result.success()
            if (reset != null) {
                (reset.takeIf { it >= 0 } ?: api.threads().mapNotNull { it.last?.eventId }.maxOrNull())?.let { prefs.lastSeenId = it }
                return@withContext Result.success()
            }
            // The owner is active on another client (web, desktop): they've seen it there; just move on.
            val held = dev.nullsect0r.aetheris.core.Presence.holds(runCatching { api.presenceState() }.getOrNull(), System.currentTimeMillis() / 1000)
            if (held) {
                events.mapNotNull { it.id }.maxOrNull()?.let { if (it > prefs.lastSeenId) prefs.lastSeenId = it }
                return@withContext Result.success()
            }
            val picked = Picker.pick(events, prefs.settings.notifyQuestions)
            picked.questions.forEach { q ->
                Notifier.question(applicationContext, q.str("qid") ?: "", q.thread, q.str("project"), q.str("question") ?: "", q.strings("options"))
            }
            Notifier.messages(applicationContext, prefs.instanceName, picked.replies.map { it.str("text") ?: "" })
            events.mapNotNull { it.id }.maxOrNull()?.let { if (it > prefs.lastSeenId) prefs.lastSeenId = it }
            Result.success()
        } catch (e: ApiError) {
            if (e.unauthorized) Result.success() else Result.retry()
        } catch (e: Exception) {
            Result.retry()
        }
    }

    /** What deserves a notification among the missed events (pure, unit-tested). */
    object Picker {
        data class Picked(val questions: List<Event>, val replies: List<Event>)

        fun pick(events: List<Event>, notifyQuestions: Boolean): Picked {
            val answered = events.filter { it.kind == "question_answered" }.mapNotNull { it.str("qid") }.toSet()
            // A question is sent to its project thread and to main with the same qid: notify once,
            // opening the project thread.
            val questions = if (!notifyQuestions) emptyList() else
                events.filter { it.kind == "question" && it.str("qid") != null && it.str("qid") !in answered }
                    .sortedBy { if (it.thread == "main") 1 else 0 }
                    .distinctBy { it.str("qid") }
                    .sortedBy { it.id ?: 0 }
            val replies = events.filter { it.kind == "message" && it.thread == "main" && it.str("role") == "assistant" && !it.str("text").isNullOrBlank() }
            return Picked(questions, replies)
        }
    }

    companion object {
        private const val NAME = "aetheris-check"

        fun schedule(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<CheckWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, req)
        }

        fun cancel(ctx: Context) = WorkManager.getInstance(ctx).cancelUniqueWork(NAME)
    }
}
