// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.demo

import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.MessageItem
import dev.nullsect0r.aetheris.core.QuestionItem
import dev.nullsect0r.aetheris.core.ThreadStore
import dev.nullsect0r.aetheris.core.TurnItem
import dev.nullsect0r.aetheris.net.ApiError
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

private fun text(s: DemoStep, k: String = "text") = (s.data[k] as JsonPrimitive).content

class DemoScriptTest {
    private val ids = listOf("c1", "c2", "c3")
    private fun aetherisTurn() = DemoScript.turn("How is lapboard?", "aetheris", null, null, "t1", ids)

    /** Consecutive kinds with runs of deltas folded into one. */
    private fun shape(steps: List<DemoStep>) = steps.map { it.kind }.fold(mutableListOf<String>()) { acc, k ->
        if (acc.lastOrNull() != k || !k.endsWith("_delta")) acc += k
        acc
    }

    @Test fun eventSequence() {
        assertEquals(
            listOf(
                "turn_start", "threads_changed",
                "thinking_delta", "thinking", "message",
                "tool_call", "tool_result", "tool_call", "tool_result", "tool_call", "tool_result",
                "text_delta", "message", "turn_end", "threads_changed",
            ),
            shape(aetherisTurn()),
        )
    }

    @Test fun deltasAndThreadsChangedAreLiveOnly() {
        for (s in aetherisTurn()) {
            val live = s.kind.endsWith("_delta") || s.kind == "threads_changed"
            assertEquals(s.kind, !live, s.persist)
            if (s.kind != "threads_changed") assertEquals("t1", s.turn)
        }
    }

    @Test fun streamedPiecesAddUpToTheMessages() {
        val steps = aetherisTurn()
        fun joined(kind: String) = steps.filter { it.kind == kind }.joinToString("") { text(it) }
        assertEquals(DemoScript.thinking("How is lapboard?"), joined("thinking_delta"))
        assertEquals(DemoScript.reply, joined("text_delta"))
        assertEquals(DemoScript.reply, text(steps.last { it.kind == "message" }))
        assertEquals("one Bash among the three", 1, DemoScript.calls.count { it.kind == "bash" })
        assertEquals("a b c d e f g h i j k l m n o", DemoScript.chunks("a b c d e f g h i j k l m n o").joinToString(""))
    }

    @Test fun reducesToAFinishedTurnWithItsSummary() {
        val store = ThreadStore("main")
        var id = 1L
        var ts = 100.0
        for (s in aetherisTurn()) {
            ts += s.delayMs / 1000.0
            store.apply(Event(if (s.persist) id++ else null, ts, "main", s.kind, s.turn, s.data))
        }
        val turn = store.timeline.filterIsInstance<TurnItem>().single()
        assertFalse(turn.running)
        assertTrue(turn.summary(), Regex("Thought for \\d+ s, ran 2 tool calls and 1 bash script").matches(turn.summary()))
        assertEquals(listOf("c1", "c2", "c3"), turn.toolSteps.map { it.callId })
        assertTrue(turn.toolSteps.all { it.result != null })
        assertEquals(listOf(DemoScript.FIRST, DemoScript.reply), store.timeline.filterIsInstance<MessageItem>().map { it.text })
        assertTrue(store.liveTurns().isEmpty())
    }

    @Test fun workerTurnsAreTheWorkers() {
        val steps = DemoScript.turn("x", "worker", "w7c3d", "builder", "t2", ids)
        assertEquals("w7c3d", text(steps.first(), "actor"))
        assertEquals("builder w7c3d", text(steps.first(), "label"))
        assertTrue(steps.filter { it.kind == "message" }.all { text(it, "source") == "worker" })
    }
}

class DemoBackendTest {
    @Before fun start() = DemoBackend.reset()
    @After fun end() = DemoBackend.reset()

    @Test fun seededThreadsAndHistory() {
        val t = DemoBackend.threads()
        assertEquals(listOf("main", "project:lapboard", "project:infra", "project:aetheris-app", "project:route-planner", "project:old-site"), t.map { it.id })
        assertEquals(1, t.first { it.id == "project:aetheris-app" }.pendingQuestions)
        assertTrue(t.first { it.id == "project:route-planner" }.paused)
        val main = ThreadStore("main").apply { addPage(DemoBackend.events("main").events, more = false) }
        assertTrue(main.timeline.any { it is TurnItem && !it.running })
        assertTrue("the question is in main too", main.timeline.any { it is QuestionItem })
    }

    @Test fun seededWorkerStates() {
        val t = DemoBackend.threads()
        val lap = t.first { it.id == "project:lapboard" }.worker!!
        assertEquals("background", lap.state)
        assertEquals(listOf("cargo test", "gh run watch"), lap.background?.waitingOn)
        // infra runs, but its history holds no open turn: the clients show the working row anyway.
        val infra = t.first { it.id == "project:infra" }
        assertEquals("running", infra.worker?.state)
        val store = ThreadStore("project:infra").apply { addPage(DemoBackend.events("project:infra").events, more = false) }
        assertTrue(dev.nullsect0r.aetheris.core.WorkerStatus.needsLiveRow(infra.worker, store.timeline))
        // Interrupting it ends the turn although no script is playing.
        DemoBackend.control("project:infra", "interrupt")
        assertEquals("idle", DemoBackend.threads().first { it.id == "project:infra" }.worker?.state)
    }

    @Test fun recentActivityAgesIntoIdle() {
        val w = dev.nullsect0r.aetheris.net.WorkerInfo("w", state = "background", lastActivity = 1000.0, background = dev.nullsect0r.aetheris.net.BackgroundInfo(0, emptyList()))
        assertEquals("Active 1 min ago", DemoBackend.view(w, 1000.0 + 70)?.activity)
        assertEquals("idle", DemoBackend.view(w, 1000.0 + 181)?.state)
        val jobs = w.copy(background = dev.nullsect0r.aetheris.net.BackgroundInfo(1, listOf("sleep 600")))
        assertEquals("background", DemoBackend.view(jobs, 1000.0 + 5000)?.state)
    }

    @Test fun answeringOnceThenConflict() {
        val qid = DemoBackend.events("project:aetheris-app").events.first { it.kind == "question" }.str("qid")!!
        DemoBackend.answer(qid, "Yes")
        assertEquals(0, DemoBackend.threads().first { it.id == "project:aetheris-app" }.pendingQuestions)
        assertTrue(DemoBackend.events("main").events.any { it.kind == "question_answered" })
        try { DemoBackend.answer(qid, "No"); fail() } catch (e: ApiError) { assertEquals(409, e.code) }
    }

    @Test fun controlsMakeNoticesAndMainRefuses() {
        assertEquals("Project paused.", DemoBackend.control("project:lapboard", "pause").text)
        assertTrue(DemoBackend.threads().first { it.id == "project:lapboard" }.paused)
        assertTrue(DemoBackend.events("project:lapboard").events.last().kind == "notice")
        try { DemoBackend.control("main", "pause"); fail() } catch (e: ApiError) { assertEquals(409, e.code) }
    }

    @Test fun aSentMessageGetsAScriptedTurnOnTheStream() = runBlocking {
        val seen = java.util.Collections.synchronizedList(ArrayList<Event>())
        val job = launchStream(seen)
        kotlinx.coroutines.delay(100)
        DemoBackend.send("main", "hello", "c-1", null)
        withTimeout(15_000) { while (seen.none { it.kind == "turn_end" && it.thread == "main" }) kotlinx.coroutines.delay(50) }
        job.cancel()
        val kinds = seen.filter { it.thread == "main" }.map { it.kind }
        assertEquals("message", kinds.first())
        assertEquals("c-1", seen.first().str("client_id"))
        assertTrue(kinds.containsAll(listOf("turn_start", "thinking_delta", "tool_call", "tool_result", "text_delta", "turn_end")))
    }

    /** Receipts demo: "#silent" is echoed only; "#stall" stops after one tool call; "#noreply" ends bare. */
    @Test fun silentStallAndNoReply() = runBlocking {
        val seen = java.util.Collections.synchronizedList(ArrayList<Event>())
        val job = launchStream(seen)
        kotlinx.coroutines.delay(100)
        DemoBackend.send("main", "Status? #silent", "c-s", null)
        DemoBackend.send("project:lapboard", "Hello? #stall", "c-t", null)
        DemoBackend.send("project:aetheris-app", "Done? #noreply", "c-n", null)
        withTimeout(10_000) { while (seen.none { it.kind == "turn_end" && it.thread == "project:aetheris-app" }) kotlinx.coroutines.delay(50) }
        kotlinx.coroutines.delay(1500)
        job.cancel()
        fun kinds(t: String) = seen.filter { it.thread == t && it.id != null && !it.kind.startsWith("question") }.map { it.kind }
        assertEquals(listOf("message"), kinds("main"))
        assertEquals(listOf("message", "turn_start", "tool_call", "tool_result"), kinds("project:lapboard"))
        assertEquals(listOf("message", "turn_start", "tool_call", "tool_result", "turn_end"), kinds("project:aetheris-app"))
        assertTrue(seen.none { it.kind == "message" && it.str("role") == "assistant" })
    }

    @OptIn(DelicateCoroutinesApi::class)
    private fun launchStream(into: MutableList<Event>) =
        GlobalScope.launch(Dispatchers.Default) {
            DemoBackend.stream(null, { into += it }, {})
        }

    @Test fun searchFindsHistoryBeyondTheFirstPage() {
        val first = DemoBackend.events("project:infra")
        assertTrue(first.more)
        assertTrue(first.events.none { (it.str("text") ?: "").contains("Kernel rollout plan") })
        val hits = DemoBackend.search("kernel rollout", "project:infra", 20)
        assertEquals(1, hits.size)
        assertTrue(hits[0].id!! < first.events.first().id!!)
        assertTrue(DemoBackend.search("kernel rollout", "main", 20).isEmpty())
    }
}
