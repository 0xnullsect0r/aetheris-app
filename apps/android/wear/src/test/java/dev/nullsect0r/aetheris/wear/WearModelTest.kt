// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.Timeline
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.WorkerInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun ev(id: Long, kind: String, data: String, turn: String? = null, ts: Double = 100.0 + id) =
    Event.parse("""{"id":$id,"ts":$ts,"thread":"main","kind":"$kind",${turn?.let { "\"turn\":\"$it\"," } ?: ""}"data":$data}""")!!

class WearModelTest {
    @Test fun markdownBecomesPlainText() {
        assertEquals(
            "Overnight\n- lapboard shipped v0.18.0\n- tests pass\n[code]\nSee the status page.",
            WearModel.plain("## Overnight\n\n- **lapboard** shipped `v0.18.0`\n- tests pass\n\n```sh\nls\n```\n\nSee [the status page](https://x.y)."),
        )
    }

    @Test fun bubblesFromTheTimeline() {
        val items = Timeline.build(listOf(
            ev(1, "message", """{"role":"user","text":"Hi","source":"app"}"""),
            ev(2, "message", """{"role":"assistant","text":"**Hello**","source":"aetheris","attachments":[{"id":"a"}]}"""),
            ev(3, "message", """{"role":"user","text":"Brief","source":"aetheris"}"""),
            ev(4, "message", """{"role":"system","text":"events","source":"events"}"""),
        ))
        val b = WearModel.bubbles(items)
        assertEquals(3, b.size)
        assertTrue(b[0].mine)
        assertEquals("You", b[0].who)
        assertEquals("Aetheris", b[1].who)
        assertEquals("Hello", b[1].text)
        assertEquals(1, b[1].images)
        assertEquals("Aetheris → worker", b[2].who)
        assertTrue(!b[2].mine)
    }

    @Test fun calmStatusLine() {
        val running = Timeline.build(listOf(ev(1, "turn_start", """{"actor":"aetheris"}""", "t", ts = 1000.0)))
        assertEquals("Combobulating… 2 s", WearModel.status(running, 1002.0))
        val done = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"aetheris"}""", "t"),
            ev(2, "turn_end", """{"seconds":3,"thinking_seconds":0,"tool_calls":0,"bash_calls":0,"status":"done"}""", "t"),
        ))
        assertNull(WearModel.status(done, 2000.0))
    }

    /** The stalled turn stops claiming progress; the last own message gets its receipt chip. */
    @Test fun stalledTurnAndReceipts() {
        val items = Timeline.build(listOf(
            ev(1, "message", """{"role":"user","text":"Status?","source":"app","client_id":"c"}""", ts = 1000.0),
            ev(2, "turn_start", """{"actor":"aetheris"}""", "t", ts = 1001.0),
            ev(3, "tool_call", """{"call_id":"x","name":"workers","kind":"tool"}""", "t", ts = 1002.0),
            ev(4, "tool_result", """{"call_id":"x","output":"ok"}""", "t", ts = 1003.0),
        ))
        assertEquals("Seen", WearModel.receipts(items, true, null, 1050.0).of("m1")?.text)
        assertTrue(!WearModel.stalled(items, 1050.0))
        assertEquals("Stalled · no activity for 2 min", WearModel.status(items, 1123.0))
        assertTrue(WearModel.stalled(items, 1123.0))
        val r = WearModel.receipts(items, true, null, 1123.0).of("m1")!!
        assertEquals("No reply yet", r.text)
        assertTrue(r.resend)
        val silent = Timeline.build(listOf(ev(1, "message", """{"role":"user","text":"Hello?","source":"app"}""", ts = 1000.0)))
        assertEquals("Sent", WearModel.receipts(silent, true, null, 1040.0).of("m1")?.text)
        assertEquals("No reply yet", WearModel.receipts(silent, true, null, 1045.0).of("m1")?.text)
    }

    @Test fun projectsAndTileCounts() {
        val all = listOf(
            ThreadInfo("main", "main", "Aetheris"),
            ThreadInfo("project:a", title = "a", worker = WorkerInfo("w1", state = "running")),
            ThreadInfo("project:b", title = "b", worker = WorkerInfo("w2", state = "idle"), pendingQuestions = 2),
            ThreadInfo("project:old", title = "old", archived = true, worker = WorkerInfo("w3", state = "running"), pendingQuestions = 1),
        )
        assertEquals(listOf("project:b", "project:a"), WearModel.projects(all).map { it.id })
        assertEquals(1 to 2, WearModel.counts(all))
        assertEquals("working", WearModel.status(all[1])!!.label)
    }

    @Test fun pairingMessage() {
        val p = WearModel.parsePairing("""{"url":"https://aetheris.example.com/","name":"Aetheris","token":"adv_x"}""")!!
        assertEquals("https://aetheris.example.com", p.url)
        assertEquals("adv_x", p.token)
        assertNull(WearModel.parsePairing("""{"url":"nope","token":"x"}"""))
        assertNull(WearModel.parsePairing("""{"url":"https://a.b","token":""}"""))
        assertNull(WearModel.parsePairing("garbage"))
    }

    @Test fun quickRepliesPutAQuestionsOptionsFirst() {
        val q = Timeline.build(listOf(ev(1, "question", """{"qid":"q1","question":"Ship?","options":["Ship it","Wait"]}"""))).single() as dev.nullsect0r.aetheris.core.QuestionItem
        assertEquals(listOf("Ship it", "Wait") + WearModel.QUICK, WearModel.quickReplies(q, emptyList()))
        assertEquals(listOf("Ship it", "Wait", "Hi"), WearModel.quickReplies(q, listOf("Hi", "Wait")))
        assertEquals(WearModel.QUICK, WearModel.quickReplies(null, emptyList()))
        assertTrue("Stop" in WearModel.QUICK)
        assertEquals(WearModel.QUICK, WearModel.quickReplies(q.copy(answer = "Wait"), emptyList()))
    }

    @Test fun foldingAndTimes() {
        val long = "x".repeat(400)
        assertEquals(WearModel.FOLD + 1, WearModel.folded(long, false).length)
        assertEquals(long, WearModel.folded(long, true))
        assertEquals("short", WearModel.folded("short", false))
        assertEquals("now", WearModel.ago(100.0, 130.0))
        assertEquals("5 min", WearModel.ago(100.0, 400.0))
        assertEquals("3 h", WearModel.ago(0.0, 3 * 3600.0 + 5))
        assertEquals("2 d", WearModel.ago(0.0, 2 * 86400.0 + 5))
    }

    @Test fun summaryHeader() {
        assertEquals("All quiet", WearModel.summary(listOf(ThreadInfo("main", "main", "Aetheris"))))
        val all = listOf(
            ThreadInfo("project:a", worker = WorkerInfo("w1", state = "running")),
            ThreadInfo("project:b", worker = WorkerInfo("w2", state = "running"), pendingQuestions = 1),
        )
        assertEquals("2 agents working · 1 question", WearModel.summary(all))
        assertEquals("1 agent working", WearModel.summary(all.take(1)))
        val u = dev.nullsect0r.aetheris.net.UsageInfo(enabled = true, known = true, used = 58.2)
        assertEquals("All quiet · 58% week", WearModel.summary(listOf(ThreadInfo("main", "main", "Aetheris", usage = u))))
        assertEquals("All quiet", WearModel.summary(listOf(ThreadInfo("main", "main", "Aetheris", usage = u.copy(known = false)))))
        assertEquals("All quiet", WearModel.summary(listOf(ThreadInfo("main", "main", "Aetheris", usage = u.copy(enabled = false)))))
    }

    @Test fun turnsAsOneLineAndTheRunningStep() {
        val items = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"w1"}""", "a"),
            ev(2, "tool_call", """{"call_id":"x","name":"Bash","kind":"bash","summary":"","input":{}}""", "a"),
            ev(3, "turn_end", """{"seconds":125,"thinking_seconds":0,"tool_calls":3,"bash_calls":2,"status":"done"}""", "a"),
            ev(4, "turn_start", """{"actor":"w1"}""", "b"),
            ev(5, "tool_call", """{"call_id":"y","name":"Bash","kind":"bash","summary":"Running tests","input":{}}""", "b"),
        ))
        val rows = WearModel.rows(items)
        assertEquals(listOf("Worked 2 min 5 s · 5 steps"), rows.filterIsInstance<WearModel.Turn>().map { it.line })
        assertEquals("Running tests", WearModel.runningStep(items))
        val interrupted = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"w1"}""", "c"),
            ev(2, "turn_end", """{"seconds":4,"thinking_seconds":0,"tool_calls":0,"bash_calls":0,"status":"interrupted"}""", "c"),
        )).single() as dev.nullsect0r.aetheris.core.TurnItem
        assertEquals("Worked 4 s · stopped", WearModel.turnLine(interrupted))
    }

    @Test fun newestQuestionForTheTile() {
        val a = Timeline.build(listOf(ev(1, "question", """{"qid":"q1","question":"Old one?"}""", ts = 10.0)))
        val b = Timeline.build(listOf(ev(2, "question", """{"qid":"q2","question":"**Newer** one, with a long tail that goes on and on and on?"}""", ts = 20.0)))
        val (thread, q) = WearModel.newestQuestion(mapOf("project:a" to a, "project:b" to b))!!
        assertEquals("project:b", thread)
        assertEquals("q2", q.qid)
        assertEquals("Newer one, with a long…", WearModel.firstLine(q.question, 24))
        assertNull(WearModel.newestQuestion(emptyMap()))
    }

    @Test fun pairingByVoiceOrKeyboard() {
        assertEquals("https://aetheris.aricummings.com", WearModel.spokenUrl("aetheris.aricummings.com"))
        assertEquals("https://aetheris.example.com", WearModel.spokenUrl("Aetheris dot example dot com"))
        assertEquals("http://10.0.2.2:3000", WearModel.spokenUrl("http://10.0.2.2:3000"))
        assertNull(WearModel.spokenUrl("hello"))
        assertEquals("ABCD2345", WearModel.spokenCode("a b c d 2 3 4 5"))
        assertEquals("ABCD2345", WearModel.spokenCode("abcd-2345"))
        assertNull(WearModel.spokenCode("abc"))
    }
}

class WearWorkerStateTest {
    private val bg = WorkerInfo("w1", state = "background", activity = "Waiting on cargo test, gh run watch",
        background = dev.nullsect0r.aetheris.net.BackgroundInfo(2, listOf("cargo test", "gh run watch")))

    @Test fun backgroundCountsAsWorking() {
        val all = listOf(
            ThreadInfo("project:a", worker = WorkerInfo("w1", state = "running")),
            // between turns (the brain says running): counts; background work without a run state is an alert
            ThreadInfo("project:b", worker = bg, run = dev.nullsect0r.aetheris.net.RunInfo("running", "", 1.0)),
            ThreadInfo("project:e", worker = bg),
            ThreadInfo("project:c", worker = WorkerInfo("w3", state = "idle")),
            ThreadInfo("project:d", worker = WorkerInfo("w4", state = "unheard-of")),
        )
        assertEquals(2, WearModel.counts(all).first)
        assertEquals("2 agents working", WearModel.summary(all))
        assertEquals("2 working", WearModel.longText(WearModel.counts(all)))
    }

    @Test fun statesAndHomeLines() {
        assertEquals("alert · waiting", WearModel.status(ThreadInfo("project:b", worker = bg))!!.label)
        assertEquals("Waiting on cargo test, gh run watch", WearModel.projectStep(ThreadInfo("project:b", worker = bg)))
        val recent = WorkerInfo(state = "background", activity = "Active 1 min ago")
        assertEquals("Active 1 min ago", WearModel.projectStep(ThreadInfo("project:r", worker = recent)))
    }

    @Test fun runningWithoutAnOpenTurnStillShowsWorking() {
        val finished = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"w1"}""", turn = "t1"),
            ev(2, "turn_end", """{"seconds":3,"status":"done"}""", turn = "t1"),
        ))
        val w = WorkerInfo("w1", state = "running", activity = "14 steps this turn, last activity 0 min ago: `Bash` cargo build --release")
        assertEquals("Combobulating…", WearModel.status(finished, 200.0, w))
        assertEquals("cargo build --release…", WearModel.runningStep(finished, w))
        assertNull(WearModel.status(finished, 200.0, null))
        assertNull(WearModel.status(finished, 200.0, WorkerInfo(state = "idle")))
        assertEquals("Waiting on background work: cargo test, gh run watch", WearModel.backgroundNote(bg, 200.0))
        assertNull(WearModel.backgroundNote(w, 200.0))
    }
}
