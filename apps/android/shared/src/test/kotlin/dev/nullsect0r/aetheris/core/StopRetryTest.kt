// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web's lib/control.ts stop-retry cases (control.test.ts), with a fake send and sleep. */
class StopRetryTest {
    private class Http(val status: Int) : Exception("HTTP $status")
    private val statusOf: (Throwable) -> Int = { (it as? Http)?.status ?: 0 }

    @Test fun retryable() {
        assertEquals(listOf(0, 502, 504), listOf(0, 200, 401, 409, 500, 502, 503, 504).filter(::retryableStop))
    }

    @Test fun texts() {
        assertEquals("Stop Aetheris didn't get through (couldn't reach the server). Trying again in 5 s (attempt 2 of 12)…", stopRetryText("stop", 0, 1))
        assertEquals("Stop all agents didn't get through (the control service didn't finish in time). Trying again in 5 s (attempt 3 of 12)…", stopRetryText("stop-agents", 504, 2))
        assertTrue(stopRetryText("stop", 502, 1).contains("the server couldn't reach Aetheris"))
        val gave = stopGaveUpText("stop")
        assertTrue(gave.startsWith("Stop Aetheris did NOT get through after 12 tries: nothing was stopped."))
        assertTrue(gave.contains("scripts/stop-aetheris"))
        assertTrue(stopGaveUpText("stop-agents", 3).startsWith("Stop all agents did NOT get through after 3 tries"))
    }

    @Test fun errorTexts() {
        val none = JsonObject(emptyMap())
        assertEquals("You're signed out, so nothing was stopped. Sign in again, then Stop.", stopErrorText(401, buildJsonObject { put("error", "x") }))
        assertEquals("Not allowed: owner only. Nothing was stopped.", stopErrorText(403, buildJsonObject { put("error", " owner only ") }))
        assertEquals("Not allowed to stop from here. Nothing was stopped.", stopErrorText(403, none))
        assertEquals("The brain is wedged.", stopErrorText(200, buildJsonObject { put("text", "The brain is wedged."); put("error", "e") }))
        assertEquals("boom", stopErrorText(500, buildJsonObject { put("error", "boom") }))
        assertEquals("Couldn't reach the server. Nothing was stopped.", stopErrorText(0, none))
        assertEquals("The server answered 500. Nothing was confirmed stopped.", stopErrorText(500, none))
        assertEquals("That didn't work.", stopErrorText(422, none))
    }

    @Test fun retriesThenAnswers() = runBlocking {
        val statuses = ArrayDeque(listOf(0, 504, 502))
        var sends = 0
        val notes = mutableListOf<String>()
        val slept = mutableListOf<Long>()
        val o = stopWithRetry("stop", { sends++; statuses.removeFirstOrNull()?.let { Result.failure(Http(it)) } ?: Result.success("Stopped.") },
            statusOf, { notes += it }, sleep = { slept += it })
        assertEquals(StopOutcome.Answer(Result.success("Stopped.")), o)
        assertEquals(4, sends)
        assertEquals(listOf(5_000L, 5_000L, 5_000L), slept)
        assertEquals(listOf(stopRetryText("stop", 0, 1), stopRetryText("stop", 504, 2), stopRetryText("stop", 502, 3)), notes)
    }

    @Test fun realNoIsNotRetried() = runBlocking {
        var sends = 0
        val o = stopWithRetry<String>("stop-agents", { sends++; Result.failure(Http(401)) }, statusOf, sleep = { error("no sleep") })
        assertEquals(1, sends)
        assertTrue(o is StopOutcome.Answer && (o.result.exceptionOrNull() as Http).status == 401)
    }

    @Test fun givesUpAfterMax() = runBlocking {
        var sends = 0
        val notes = mutableListOf<String>()
        val o = stopWithRetry<String>("stop", { sends++; Result.failure(Http(504)) }, statusOf, { notes += it }, sleep = {})
        assertEquals(StopOutcome.GaveUp(504), o)
        assertEquals(STOP_RETRIES, sends)
        assertEquals(STOP_RETRIES - 1, notes.size)
    }

    @Test fun endsEarlyWhenTheHoldShows() = runBlocking {
        var sends = 0
        var held = false
        val o = stopWithRetry<String>("stop", { sends++; Result.failure(Http(0)) }, statusOf, done = { held }, sleep = { held = true })
        assertEquals(StopOutcome.Confirmed, o)
        assertEquals(1, sends)
    }

    @Test fun cancelStopsTheLoop() = runBlocking {
        var sends = 0
        val gate = CompletableDeferred<Unit>()
        val job = launch { stopWithRetry<String>("stop", { sends++; Result.failure(Http(0)) }, statusOf, sleep = { gate.complete(Unit); kotlinx.coroutines.delay(60_000) }) }
        gate.await()
        job.cancel(); job.join()
        assertTrue(job.isCancelled)
        assertEquals(1, sends)
    }

    @Test fun secondStopJoinsThePendingOne() = runBlocking {
        coroutineScope {
            val pending = mutableMapOf<String, PendingStop<String>>()
            val release = CompletableDeferred<Unit>()
            var starts = 0
            val a = mutableListOf<String>()
            val b = mutableListOf<String>()
            val first = joinStop(pending, "stop", { a += it }, this) { notify -> starts++; yield(); notify("retrying"); release.await(); "done" }
            val second = joinStop(pending, "stop", { b += it }, this) { starts++; "second" }
            val other = joinStop(pending, "stop-agents", null, this) { starts++; "agents" }
            assertTrue(first === second)
            yield(); yield()
            release.complete(Unit)
            assertEquals("done", second.await())
            assertEquals("agents", other.await())
            assertEquals(2, starts)
            assertEquals(listOf("retrying"), a)
            assertEquals(listOf("retrying"), b)
            yield()
            assertTrue(pending.isEmpty())
            // settled: a new stop starts again
            assertEquals("again", async { joinStop(pending, "stop", null, this@coroutineScope) { "again" }.await() }.await())
        }
    }
}
