// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.core.Receipts.Input
import dev.nullsect0r.aetheris.core.Receipts.Out
import dev.nullsect0r.aetheris.core.Receipts.Reply
import dev.nullsect0r.aetheris.core.Receipts.State
import dev.nullsect0r.aetheris.core.Receipts.Turn
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReceiptsTest {
    private val t0 = 1_765_600_000.0
    private val sent = Out("m1", t0)
    private fun main(e: List<Receipts.Entry>, now: Double) = Receipts.compute(e, project = false, workerBusy = false, now = now)
    private fun proj(e: List<Receipts.Entry>, now: Double, busy: Boolean = false) = Receipts.compute(e, project = true, workerBusy = busy, now = now)

    @Test fun sendingSentSeenReplied() {
        assertEquals("Sending…", main(listOf(sent.copy(pending = true)), t0).of("m1")?.text)
        assertEquals(State.SENT, main(listOf(sent), t0 + 5).of("m1")?.state)
        val seen = listOf(sent, Turn("t1", t0 + 1, t0 + 3, ended = false))
        assertEquals("Seen", main(seen, t0 + 10).of("m1")?.text)
        assertNull(main(seen + Reply(t0 + 4, "t1"), t0 + 10).of("m1"))
    }

    @Test fun failedShowsRetryEvenOnAnOlderMessage() {
        val r = main(listOf(Out("a", t0, failed = true), Out("b", t0 + 1), Reply(t0 + 2)), t0 + 3)
        assertEquals(listOf("a"), r.receipts.map { it.key })
        assertEquals("Not sent", r.receipts[0].text)
        assertTrue(r.receipts[0].retry)
        assertFalse(r.receipts[0].resend)
    }

    @Test fun onlyTheNewestOutgoingMessage() =
        assertEquals(listOf("b"), main(listOf(Out("a", t0), Out("b", t0 + 100)), t0 + 101).receipts.map { it.key })

    @Test fun nudgeAfter45sInMainAnd90sInProjects() {
        val r = main(listOf(sent), t0 + 44)
        assertEquals(State.SENT, r.receipts[0].state)
        assertEquals(t0 + 45, r.nextAt!!, 0.0)
        val late = main(listOf(sent), t0 + 45).of("m1")!!
        assertEquals(State.NO_REPLY, late.state)
        assertEquals("No reply yet", late.text)
        assertTrue(late.resend)
        assertFalse(late.ask)
        assertEquals(State.SENT, proj(listOf(sent), t0 + 60).of("m1")?.state)
        val p = proj(listOf(sent), t0 + 90).of("m1")!!
        assertEquals(State.NO_REPLY, p.state)
        assertTrue(p.ask)
    }

    @Test fun noNudgeWhileTheWorkerIsBusy() =
        assertEquals(State.SENT, proj(listOf(sent), t0 + 600, busy = true).of("m1")?.state)

    @Test fun aBackgroundTurnIsNotSeen() {
        val e = mutableListOf(sent, Input(t0 + 1), Turn("bg", t0 + 2, t0 + 3, ended = true), Reply(t0 + 3, "bg"))
        assertEquals(State.SENT, main(e, t0 + 10).of("m1")?.state)
        assertEquals(State.NO_REPLY, main(e, t0 + 50).of("m1")?.state)
        e += Turn("t2", t0 + 51, t0 + 51, ended = false)
        assertEquals(State.SEEN, main(e, t0 + 52).of("m1")?.state)
    }

    @Test fun anEarlierTurnDoesNotCount() {
        val e = listOf(Turn("old", t0 - 10, t0 + 5, ended = false), sent, Reply(t0 + 5, "old"))
        assertEquals(State.SENT, main(e, t0 + 10).of("m1")?.state)
    }

    @Test fun stalledTurnAfter120sAndClearsOnActivity() {
        val turn = Turn("t1", t0 + 1, t0 + 4, ended = false)
        val r = main(listOf(sent, turn), t0 + 100)
        assertEquals(State.SEEN, r.receipts[0].state)
        assertEquals(t0 + 124, r.nextAt!!, 0.0)
        val st = main(listOf(sent, turn), t0 + 124).of("m1")!!
        assertEquals(State.STALLED, st.state)
        assertEquals("No reply yet", st.text)
        assertTrue(st.resend)
        assertTrue(proj(listOf(sent, turn), t0 + 124, busy = true).of("m1")!!.ask)
        assertEquals(State.SEEN, main(listOf(sent, turn.copy(lastTs = t0 + 123)), t0 + 124).of("m1")?.state)
        assertNull(main(listOf(sent, turn, Reply(t0 + 130, "t1")), t0 + 200).of("m1"))
    }

    @Test fun aRunningToolCallWaitsLonger() {
        val turn = Turn("t1", t0 + 1, t0 + 4, ended = false, openTool = true)
        assertEquals(State.SEEN, main(listOf(sent, turn), t0 + 300).of("m1")?.state)
        assertEquals(State.STALLED, main(listOf(sent, turn), t0 + 604).of("m1")?.state)
    }

    @Test fun finishedWithoutAReply() {
        val r = main(listOf(sent, Turn("t1", t0 + 1, t0 + 9, ended = true)), t0 + 10).of("m1")!!
        assertEquals("Finished without a reply", r.text)
        assertTrue(r.resend)
        assertFalse(r.ask)
    }

    @Test fun stallTextAndAskText() {
        assertNull(Receipts.stallText(t0, false, t0 + 119))
        assertEquals("Stalled · no activity for 2 min", Receipts.stallText(t0, false, t0 + 120))
        assertEquals("Stalled · no activity for 6 min", Receipts.stallText(t0, false, t0 + 400))
        assertNull(Receipts.stallText(t0, true, t0 + 400))
        assertEquals("No reply from lapboard to: Status?", Receipts.askText("lapboard", "Status?"))
        assertEquals("No reply from x to: ".length + 80, Receipts.askText("x", "a".repeat(200)).length)
    }

    /** The real incident, through the store: echo, turn_start, a tool call and result, then silence. */
    @Test fun stalledTurnThroughTheStore() {
        val s = ThreadStore("main")
        s.addPending("Status?", "c-1", t0)
        assertEquals(State.SENDING, Receipts.of(s.timeline, s.liveTurns(), false, null, t0).receipts.single().state)
        s.apply(ev(1, "message", """{"role":"user","text":"Status?","source":"app","client_id":"c-1"}""", ts = t0))
        val key = s.timeline.filterIsInstance<MessageItem>().single().key
        assertEquals(State.SENT, Receipts.of(s.timeline, s.liveTurns(), false, null, t0 + 1).of(key)?.state)
        s.apply(ev(2, "turn_start", """{"actor":"aetheris"}""", turn = "t1", ts = t0 + 1))
        s.apply(ev(3, "tool_call", """{"call_id":"c","name":"workers","kind":"tool"}""", turn = "t1", ts = t0 + 2))
        s.apply(ev(4, "tool_result", """{"call_id":"c","output":"ok"}""", turn = "t1", ts = t0 + 3))
        assertEquals(State.SEEN, Receipts.of(s.timeline, s.liveTurns(), false, null, t0 + 60).of(key)?.state)
        assertEquals(State.STALLED, Receipts.of(s.timeline, s.liveTurns(), false, null, t0 + 123).of(key)?.state)
        // A live delta for that turn clears it.
        s.apply(ev(null, "text_delta", """{"block":1,"text":"Here"}""", turn = "t1", ts = t0 + 200))
        assertEquals(State.SEEN, Receipts.of(s.timeline, s.liveTurns(), false, null, t0 + 201).of(key)?.state)
        s.apply(ev(5, "message", """{"role":"assistant","text":"Here.","source":"aetheris"}""", turn = "t1", ts = t0 + 202))
        assertNull(Receipts.of(s.timeline, s.liveTurns(), false, null, t0 + 400).of(key))
    }

    @Test fun failedSendAndForeignMessagesThroughTheStore() {
        val s = ThreadStore("project:x")
        s.apply(ev(1, "message", """{"role":"user","text":"brief","source":"aetheris"}""", thread = "project:x", ts = t0))
        s.apply(ev(2, "message", """{"role":"assistant","text":"fyi","source":"aetheris","urgency":"normal"}""", thread = "project:x", ts = t0 + 1))
        assertTrue(Receipts.of(s.timeline, s.liveTurns(), true, "idle", t0 + 500).receipts.isEmpty())
        s.addPending("Hello?", "c-2", t0 + 2)
        s.failPending("c-2")
        assertEquals(State.FAILED, Receipts.of(s.timeline, s.liveTurns(), true, "idle", t0 + 500).receipts.single().state)
    }

    @Test fun historyAnsweredShowsNothingUnansweredShowsNoReply() {
        val s = ThreadStore("main")
        s.addPage(listOf(
            ev(1, "message", """{"role":"user","text":"a","source":"app"}""", ts = t0),
            ev(2, "turn_start", """{"actor":"aetheris"}""", turn = "t1", ts = t0 + 1),
            ev(3, "message", """{"role":"assistant","text":"b","source":"aetheris"}""", turn = "t1", ts = t0 + 2),
            ev(4, "turn_end", """{"status":"done"}""", turn = "t1", ts = t0 + 3),
        ), more = false)
        assertTrue(Receipts.of(s.timeline, s.liveTurns(), false, null, t0 + 9999).receipts.isEmpty())
        s.apply(ev(5, "message", """{"role":"user","text":"Hello?","source":"app"}""", ts = t0 + 100))
        assertEquals(State.NO_REPLY, Receipts.of(s.timeline, s.liveTurns(), false, null, t0 + 9999).receipts.single().state)
    }
}
