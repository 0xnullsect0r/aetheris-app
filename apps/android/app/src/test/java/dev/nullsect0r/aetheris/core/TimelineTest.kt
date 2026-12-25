// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

fun ev(id: Long?, kind: String, data: String = "{}", turn: String? = null, thread: String = "main", ts: Double = 1000.0 + (id ?: 0)): Event {
    val t = turn?.let { "\"turn\":\"$it\"," } ?: ""
    val i = id?.let { "\"id\":$it," } ?: ""
    return Event.parse("""{$i"ts":$ts,"thread":"$thread","kind":"$kind",$t"data":$data}""")!!
}

class TurnSummaryTest {
    @Test fun fullSentence() =
        assertEquals("Thought for 12 s, ran 3 tool calls and 1 bash script", TurnSummary.text(12.0, 3, 1, 40.0, "done"))

    @Test fun singularAndPlural() {
        assertEquals("Thought for 1 s, ran 1 tool call and 2 bash scripts", TurnSummary.text(1.0, 1, 2, 5.0, "done"))
        assertEquals("Ran 1 bash script", TurnSummary.text(0.0, 0, 1, 5.0, "done"))
    }

    @Test fun zeroPartsOmitted() {
        assertEquals("Thought for 4 s", TurnSummary.text(4.0, 0, 0, 9.0, "done"))
        assertEquals("Ran 2 tool calls", TurnSummary.text(0.0, 2, 0, 9.0, "done"))
        assertEquals("Thought for 4 s, ran 2 bash scripts", TurnSummary.text(4.0, 0, 2, 9.0, "done"))
        assertEquals("Worked for 9 s", TurnSummary.text(0.0, 0, 0, 9.0, "done"))
        assertEquals("Done", TurnSummary.text(0.0, 0, 0, 0.0, null))
    }

    @Test fun durationsAndStatus() {
        assertEquals("Thought for 1 min 15 s", TurnSummary.text(75.0, 0, 0, 0.0, "done"))
        assertEquals("Thought for 2 min", TurnSummary.text(120.0, 0, 0, 0.0, "done"))
        assertEquals("Thought for 1 s", TurnSummary.text(0.3, 0, 0, 0.0, "done"))
        assertEquals("Ran 1 tool call · interrupted", TurnSummary.text(0.0, 1, 0, 3.0, "interrupted"))
        assertEquals("Ran 1 tool call · ended with an error", TurnSummary.text(0.0, 1, 0, 3.0, "error"))
    }
}

class TimelineTest {
    private fun turnEvents(turn: String = "t1", start: Long = 10) = listOf(
        ev(start, "message", """{"role":"user","text":"run the tests","source":"app","client_id":"c-1"}"""),
        ev(start + 1, "turn_start", """{"actor":"aetheris","label":"aetheris"}""", turn),
        ev(start + 2, "thinking", """{"block":0,"text":"Let me look","seconds":3.2}""", turn),
        ev(start + 3, "tool_call", """{"call_id":"a","name":"Bash","kind":"bash","summary":"pnpm test","input":{"command":"pnpm test"},"parent":null}""", turn),
        ev(start + 4, "tool_result", """{"call_id":"a","output":"ok","is_error":false,"truncated":false}""", turn),
        ev(start + 5, "message", """{"role":"assistant","text":"Tests pass","source":"aetheris"}""", turn),
        ev(start + 6, "turn_end", """{"seconds":9,"thinking_seconds":3.2,"tool_calls":0,"bash_calls":1,"status":"done","cost_usd":0.12}""", turn),
    )

    @Test fun groupsATurnBetweenMessages() {
        val items = Timeline.build(turnEvents())
        assertEquals(3, items.size)
        assertTrue(items[0] is MessageItem && (items[0] as MessageItem).mine)
        val turn = items[1] as TurnItem
        assertEquals("t1", turn.turn)
        assertFalse(turn.running)
        assertEquals(2, turn.steps.size)
        assertTrue(turn.steps[0] is ThinkingStep)
        assertEquals("Thought for 3 s, ran 1 bash script", turn.summary())
        assertEquals("Tests pass", (items[2] as MessageItem).text)
    }

    @Test fun pairsResultsWithCalls() {
        val turn = Timeline.build(turnEvents()).filterIsInstance<TurnItem>().single()
        val call = turn.toolSteps.single()
        assertEquals("pnpm test", call.command)
        assertTrue(call.isBash)
        assertEquals("ok", call.result!!.output)
        assertFalse(call.result!!.isError)
    }

    @Test fun resultBeforeCallAndErrors() {
        val items = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"w1"}""", "t"),
            ev(2, "tool_call", """{"call_id":"x","name":"Read","kind":"tool","summary":"a.kt","input":{}}""", "t"),
            ev(3, "tool_call", """{"call_id":"y","name":"Edit","kind":"tool","summary":"b.kt","input":{}}""", "t"),
            ev(4, "tool_result", """{"call_id":"y","output":"boom","is_error":true}""", "t"),
        ))
        val turn = items.single() as TurnItem
        assertTrue(turn.running)
        assertNull(turn.toolSteps[0].result)
        assertTrue(turn.toolSteps[1].result!!.isError)
        assertEquals("Ran 2 tool calls", turn.summary())
        assertEquals("Edit", turn.lastCall()!!.name)
    }

    @Test fun nestsSubAgentCallsByParent() {
        val items = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"w1"}""", "t"),
            ev(2, "tool_call", """{"call_id":"ag","name":"Task","kind":"agent","summary":"explore","input":{}}""", "t"),
            ev(3, "tool_call", """{"call_id":"c1","name":"Grep","kind":"tool","summary":"foo","input":{},"parent":"ag"}""", "t"),
            ev(4, "tool_call", """{"call_id":"c2","name":"Bash","kind":"bash","summary":"ls","input":{"command":"ls"},"parent":"ag"}""", "t"),
            ev(5, "tool_result", """{"call_id":"c2","output":"a b"}""", "t"),
            ev(6, "tool_call", """{"call_id":"c3","name":"Read","kind":"tool","summary":"x","input":{},"parent":"missing"}""", "t"),
        ))
        val turn = items.single() as TurnItem
        assertEquals(listOf("ag", "c3"), turn.toolSteps.map { it.callId })
        val agent = turn.toolSteps[0]
        assertEquals(listOf("c1", "c2"), agent.children.map { it.callId })
        assertEquals("a b", agent.children[1].result!!.output)
        // Counting walks the tree: 3 tool calls (ag, c1, c3) and 1 bash (c2).
        assertEquals("Ran 3 tool calls and 1 bash script", turn.summary())
    }

    @Test fun laterTurnOfSameActorSupersedesUnendedOne() {
        val items = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"w1"}""", "a"),
            ev(2, "turn_start", """{"actor":"aetheris"}""", "b"),
            ev(3, "turn_start", """{"actor":"w1"}""", "c"),
        )).filterIsInstance<TurnItem>()
        assertFalse(items[0].running)
        assertTrue(items[1].running) // another actor: still running
        assertTrue(items[2].running)
    }

    @Test fun questionsAndAnswers() {
        val items = Timeline.build(listOf(
            ev(1, "question", """{"qid":"q1","worker_id":"w1","project":"lapboard","question":"Ship it?","options":["Yes","No"],"urgency":"normal"}"""),
            ev(2, "question_answered", """{"qid":"q1","answer":"Yes","by":"owner"}"""),
        ))
        val q = items.single() as QuestionItem
        assertEquals(listOf("Yes", "No"), q.options)
        assertTrue(q.answered)
        assertEquals("owner", q.answeredBy)
    }

    @Test fun noticesAndNotableWorkerStates() {
        val items = Timeline.build(listOf(
            ev(1, "notice", """{"text":"Budget at 80%","level":"warn"}"""),
            ev(2, "worker_state", """{"worker_id":"w1","project":"lapboard","state":"running"}"""),
            ev(3, "worker_state", """{"worker_id":"w1","project":"lapboard","state":"suspended"}"""),
        ))
        assertEquals(2, items.size)
        assertEquals("warn", (items[0] as SystemItem).level)
        assertTrue((items[1] as SystemItem).text.startsWith("lapboard worker suspended"))
    }
}

class ThreadStoreTest {
    @Test fun dedupesOverlappingPagesAndStream() {
        val s = ThreadStore("main")
        val evs = (1L..5L).map { ev(it, "message", """{"role":"assistant","text":"m$it"}""") }
        s.addPage(evs.subList(2, 5), more = true)
        assertEquals(Change.NONE, s.apply(evs[4]))
        assertEquals(Change.TIMELINE, s.addPage(evs.subList(0, 3), more = false))
        assertEquals(5, s.timeline.size)
        assertEquals(listOf("m1", "m2", "m3", "m4", "m5"), s.timeline.map { (it as MessageItem).text })
        assertEquals(1L, s.oldestId)
        assertFalse(s.more)
    }

    @Test fun ignoresOtherThreads() {
        val s = ThreadStore("main")
        assertEquals(Change.NONE, s.apply(ev(1, "message", """{"role":"user","text":"x"}""", thread = "project:a")))
    }

    @Test fun accumulatesLiveDeltasAndRetiresThem() {
        val s = ThreadStore("main")
        s.apply(ev(1, "turn_start", """{"actor":"aetheris"}""", "t"))
        assertEquals(Change.LIVE, s.apply(ev(null, "thinking_delta", """{"block":0,"text":"Hmm, "}""", "t")))
        s.apply(ev(null, "thinking_delta", """{"block":0,"text":"let me see"}""", "t"))
        s.apply(ev(null, "text_delta", """{"block":1,"text":"On "}""", "t"))
        s.apply(ev(null, "text_delta", """{"block":1,"text":"it"}""", "t"))
        s.apply(ev(null, "text_delta", """{"block":3,"text":"More"}""", "t"))
        val live = s.live("t")!!
        assertEquals("Hmm, let me see", live.thinkingText)
        assertEquals("On it\n\nMore", live.replyText)
        // Persisted thinking block replaces its live text.
        s.apply(ev(2, "thinking", """{"block":0,"text":"Hmm, let me see","seconds":2}""", "t"))
        assertEquals("", s.live("t")!!.thinkingText)
        // The persisted reply replaces the streamed text.
        s.apply(ev(3, "message", """{"role":"assistant","text":"On it. More"}""", "t"))
        assertNull(s.live("t"))
        s.apply(ev(null, "text_delta", """{"block":5,"text":"again"}""", "t"))
        assertNotNull(s.live("t"))
        s.apply(ev(4, "turn_end", """{"seconds":4,"thinking_seconds":2,"tool_calls":0,"bash_calls":0,"status":"done"}""", "t"))
        assertNull(s.live("t"))
        assertFalse((s.timeline[0] as TurnItem).running)
    }

    @Test fun unmatchedThinkingBlockSupersedesStreamedThinking() {
        val s = ThreadStore("main")
        s.apply(ev(1, "turn_start", """{"actor":"w1"}""", "t"))
        s.apply(ev(null, "thinking_delta", """{"block":0,"text":"partial"}""", "t"))
        s.apply(ev(2, "thinking", """{"block":0,"text":"first","seconds":1}""", "t"))
        s.apply(ev(null, "thinking_delta", """{"block":2,"text":"more"}""", "t"))
        s.apply(ev(3, "thinking", """{"block":null,"text":"second","seconds":2}""", "t"))
        assertNull(s.live("t"))
        val turn = s.timeline.single() as TurnItem
        assertEquals(listOf("first", "second"), turn.thinkingSteps.map { it.text })
        assertEquals("Thought for 3 s", turn.summary())
    }

    @Test fun deltaForUnknownTurnShowsARunningRow() {
        val s = ThreadStore("main")
        assertEquals(Change.TIMELINE, s.apply(ev(null, "text_delta", """{"block":0,"text":"Hi"}""", "zz")))
        val t = s.timeline.single() as TurnItem
        assertTrue(t.running)
        // Its turn_start arrives: one row, not two.
        s.apply(ev(7, "turn_start", """{"actor":"aetheris"}""", "zz"))
        assertEquals(1, s.timeline.count { it is TurnItem })
    }

    @Test fun matchesOptimisticSendToItsEcho() {
        val s = ThreadStore("main")
        s.apply(ev(1, "message", """{"role":"assistant","text":"hello"}"""))
        s.addPending("hi there", "c-abc", 2000.0)
        assertEquals(2, s.timeline.size)
        assertTrue((s.timeline.last() as MessageItem).pending)
        // Someone else's message doesn't settle it.
        s.apply(ev(2, "message", """{"role":"user","text":"from discord","source":"discord"}"""))
        assertEquals(1, s.pendingCount())
        // The echo with the same client_id replaces it.
        s.apply(ev(3, "message", """{"role":"user","text":"hi there","source":"app","client_id":"c-abc"}"""))
        assertEquals(0, s.pendingCount())
        val last = s.timeline.last() as MessageItem
        assertFalse(last.pending)
        assertEquals(3L, last.eventId)
        assertEquals(3, s.timeline.size)
    }

    @Test fun failedSendCanBeRetriedOrDropped() {
        val s = ThreadStore("main")
        s.addPending("x", "c-1", 1.0)
        s.failPending("c-1")
        assertTrue((s.timeline.single() as MessageItem).failed)
        assertEquals("x", s.retryPending("c-1")!!.text)
        assertFalse((s.timeline.single() as MessageItem).failed)
        s.dropPending("c-1")
        assertTrue(s.timeline.isEmpty())
    }

    @Test fun echoInAPageAlsoSettlesPending() {
        val s = ThreadStore("main")
        s.addPending("x", "c-9", 1.0)
        s.addPage(listOf(ev(5, "message", """{"role":"user","text":"x","client_id":"c-9"}""")), more = false)
        assertEquals(0, s.pendingCount())
        assertEquals(1, s.timeline.size)
    }
}

class SenderTest {
    private fun msg(data: String, thread: String = "project:demo") =
        Timeline.build(listOf(ev(1, "message", data, thread = thread))).single() as MessageItem

    @Test fun ownerMessageIsMine() {
        val m = msg("""{"role":"user","text":"hi","source":"app"}""")
        assertTrue(m.mine)
        assertFalse(Sender.fromOthers(m))
        assertNull(Sender.toTag(m))
        assertTrue(msg("""{"role":"user","text":"x","source":"group","actor":{"type":"owner","name":"Owner"}}""").mine)
    }

    @Test fun guestAndGuestAiAreNotMine() {
        val g = msg("""{"role":"user","text":"hi","source":"guest","sender_tag":"Sam","actor":{"type":"guest","id":"7","name":"Sam"}}""")
        assertFalse(g.mine)
        assertEquals("guest", g.actorType)
        assertEquals("Sam", g.actorName)
        assertEquals("Sam", Sender.label(g))
        val ai = msg("""{"role":"user","text":"hi","sender_tag":"Sam's Claude","actor":{"type":"guest_agent","name":"Sam's Claude"}}""")
        assertFalse(ai.mine)
        assertEquals("Sam's Claude · AI", Sender.label(ai))
        assertEquals("Sam (AI)", Sender.label(msg("""{"role":"user","text":"x","source":"group","sender_tag":"Sam (AI)","actor":{"type":"guest_agent"}}""")))
        assertEquals("Guest's AI", Sender.label(msg("""{"role":"user","text":"x","actor":{"type":"guest_agent","id":"3"}}""")))
        // A non-owner actor relayed from a group is someone else's too; an unknown actor type is ignored.
        assertFalse(msg("""{"role":"user","text":"x","source":"group","actor":{"type":"agent","name":"Report helper"}}""").mine)
        assertTrue(msg("""{"role":"user","text":"x","source":"app","actor":{"type":"robot","name":"?"}}""").mine)
    }

    @Test fun guestMessagesGetNoReceipt() {
        val items = Timeline.build(listOf(ev(1, "message", """{"role":"user","text":"hi","actor":{"type":"guest","name":"Sam"}}""", thread = "project:demo")))
        assertTrue(Receipts.entries(items).isEmpty())
    }

    @Test fun toTagForTheOwner() {
        assertEquals("to you", Sender.toTag(msg("""{"role":"assistant","text":"x","reply_to":{"type":"owner","name":"Owner"}}""")))
        assertEquals("to Sam", Sender.toTag(msg("""{"role":"assistant","text":"x","reply_to":{"type":"guest","id":"7","name":"Sam"}}""")))
        assertEquals("to Sam's Claude", Sender.toTag(msg("""{"role":"assistant","text":"x","reply_to":{"type":"guest_agent","name":"Sam's Claude"}}""")))
        // Addressed by id: display names win over raw addresses; without names the ids show as they are.
        val agent = """"actor":{"type":"agent","name":"Launcher"},"sender_tag":"Launcher (agent)""""
        assertEquals("to Sam, Sam's Claude", Sender.toTag(msg("""{"role":"assistant","text":"x",$agent,"to":"sam,sam-claude","addresses":["sam","sam-claude"],"to_names":["Sam","Sam's Claude"]}""")))
        assertEquals("to sam-claude", Sender.toTag(msg("""{"role":"assistant","text":"x",$agent,"addresses":["sam-claude"]}""")))
        assertEquals("to sam-claude", Sender.toTag(msg("""{"role":"assistant","text":"x",$agent,"to":"sam-claude"}""")))
        assertEquals("to everyone", Sender.toTag(msg("""{"role":"assistant","text":"x",$agent,"to_all":true,"to_names":["Sam"]}""")))
        assertEquals("to Aetheris", Sender.toTag(msg("""{"role":"user","text":"x","actor":{"type":"guest","name":"Sam"},"to":"aetheris"}""")))
        assertNull(Sender.toTag(msg("""{"role":"user","text":"x","actor":{"type":"guest","name":"Sam"},"to":"room"}""")))
        assertNull(Sender.toTag(msg("""{"role":"user","text":"x","actor":{"type":"guest","name":"Sam"},"to":"agent"}""")))
        assertNull(Sender.toTag(msg("""{"role":"assistant","text":"x","actor":{"type":"agent","name":"cei"},"to":"people"}""")))
        // A plain thread message (no actor): its raw `to` is not addressing to show.
        assertNull(Sender.toTag(msg("""{"role":"user","text":"x","source":"app","to":"aetheris"}""")))
    }
}
