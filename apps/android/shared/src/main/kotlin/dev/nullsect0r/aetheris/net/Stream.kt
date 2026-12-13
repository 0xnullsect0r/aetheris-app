// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.net

import dev.nullsect0r.aetheris.core.Backoff
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.SseParser
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import okhttp3.Call
import okhttp3.OkHttpClient
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.random.Random

/** What the stream reports besides events. */
sealed interface StreamSignal {
    data object Connected : StreamSignal
    data class Disconnected(val error: Throwable?, val retryInMs: Long) : StreamSignal
    /**
     * More than 2000 events were missed: reload threads and open threads. [id]: the newest event
     * id the reset frame carries (the resume point from now on).
     */
    data class Reset(val id: Long?) : StreamSignal
}

/**
 * GET /api/a/stream, kept open: reconnects with backoff and resumes from the last persisted event
 * id (Last-Event-ID / since=). Runs until its coroutine is cancelled; blocking reads, so call it
 * on Dispatchers.IO.
 */
class EventStream(private val api: () -> Api, private var since: Long?) {
    @Volatile private var call: Call? = null
    val lastId: Long? get() = since

    suspend fun run(onEvent: (Event) -> Unit, onSignal: (StreamSignal) -> Unit) {
        var attempt = 0
        while (currentCoroutineContext().isActive) {
            var error: Throwable? = null
            try {
                readOnce(Api.streamClient, onEvent) { attempt = 0; onSignal(StreamSignal.Connected) }.let { reset -> if (reset) onSignal(StreamSignal.Reset(since)) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                error = e
                if (e.unauthorized) { onSignal(StreamSignal.Disconnected(e, -1)); return }
            } catch (e: IOException) {
                error = e
            }
            currentCoroutineContext().ensureActive()
            val wait = Backoff.delayMs(attempt++, Random.nextDouble())
            onSignal(StreamSignal.Disconnected(error, wait))
            delay(wait)
        }
    }

    fun cancel() { call?.cancel() }

    /**
     * One connection until it ends. Returns true when the server sent `reset` (the caller
     * reloads; the resume point is cleared so the next connection starts from now).
     */
    private suspend fun readOnce(client: OkHttpClient, onEvent: (Event) -> Unit, onOpen: () -> Unit): Boolean {
        val c = client.newCall(api().streamRequest(since))
        call = c
        c.execute().use { res ->
            if (!res.isSuccessful) throw Api.error(res.code, res.body?.string().orEmpty())
            onOpen()
            val src = res.body?.source() ?: return false
            val parser = SseParser()
            parser.resumeFrom(since?.toString())
            while (currentCoroutineContext().isActive) {
                val line = src.readUtf8Line() ?: break
                val ev = parser.line(line) ?: continue
                // The reset frame carries id: = the newest event; resuming from it does not reset again.
                if (ev.event == "reset") { since = ev.id?.toLongOrNull() ?: Event.parse(ev.data)?.id; return true }
                val e = Event.parse(ev.data) ?: continue
                onEvent(e)
                parser.lastEventId?.toLongOrNull()?.let { since = it }
            }
        }
        return false
    }

    companion object {
        /**
         * The background check: connect once with since=, collect the replayed persisted events,
         * and stop after [idleMs] of quiet (the replay arrives at once; then only pings and live
         * events) or [maxMs] in all. Returns the events, and the reset frame's id when the server sent `reset` instead (-1 without one).
         */
        fun drain(api: Api, since: Long?, idleMs: Long = 4000, maxMs: Long = 25_000): Pair<List<Event>, Long?> {
            val client = Api.client.newBuilder().readTimeout(idleMs, TimeUnit.MILLISECONDS).callTimeout(maxMs, TimeUnit.MILLISECONDS).build()
            val out = ArrayList<Event>()
            val parser = SseParser()
            try {
                client.newCall(api.streamRequest(since)).execute().use { res ->
                    if (!res.isSuccessful) throw Api.error(res.code, res.body?.string().orEmpty())
                    val src = res.body?.source() ?: return out to null
                    while (true) {
                        val line = src.readUtf8Line() ?: break
                        if (line.startsWith(":") && out.isNotEmpty()) break // first ping after the replay
                        val ev = parser.line(line) ?: continue
                        if (ev.event == "reset") return out to (ev.id?.toLongOrNull() ?: Event.parse(ev.data)?.id ?: -1L)
                        Event.parse(ev.data)?.takeIf { it.id != null }?.let { out += it }
                    }
                }
            } catch (e: java.io.InterruptedIOException) {
                // quiet for idleMs, or maxMs reached: the replay is over
            }
            return out to null
        }
    }
}
