// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.core.StaleTurns.STALE_TURN_S
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** apps/web/test/stale-turns.test.ts, the same cases. */
class StaleTurnsTest {
    private fun p(id: Long, ts: Double, kind: String, turn: String, data: String = "{}") = ev(id, kind, data, turn, "project:x", ts)
    private fun items(vararg e: Event) = Timeline.build(e.toList())
    private fun turn(items: List<Item>, t: String) = items.filterIsInstance<TurnItem>().single { it.turn == t }

    private val open = items(p(1, 1000.0, "turn_start", "t1"), p(2, 1005.0, "tool_call", "t1", """{"call_id":"c","kind":"bash","name":"Bash"}"""))

    @Test fun leavesWorkingAgentsOpenTurnAlone() {
        assertSame(open, StaleTurns.settle(open, emptyMap(), "running", 5000.0).first)
        assertSame(open, StaleTurns.settle(open, emptyMap(), "background", 5000.0).first)
    }

    @Test fun leavesRecentOpenTurnAloneWhileAgentStarts() {
        assertSame(open, StaleTurns.settle(open, emptyMap(), "suspended", 1005 + STALE_TURN_S - 1).first)
    }

    @Test fun endsQuietOpenTurnOfStoppedAgentAsInterrupted() {
        for (st in listOf("stopped", "suspended", "new", "exited", "idle", null)) {
            val out = StaleTurns.settle(open, emptyMap(), st, 1005 + STALE_TURN_S + 1).first
            assertNotSame(open, out)
            val end = turn(out, "t1").end!!
            assertEquals("interrupted", end.status)
            assertEquals(5.0, end.seconds, 0.0)
            assertEquals(1, end.bashCalls)
            assertFalse(turn(out, "t1").running)
            assertNull(turn(open, "t1").end)
        }
    }

    @Test fun streamedDeltasKeepTurnFreshAndStaleOnesDropTheirText() {
        val live = mapOf("t1" to LiveTurn(text = mapOf(0 to "hi"), lastTs = 1100.0))
        assertSame(open, StaleTurns.settle(open, live, "stopped", 1100 + STALE_TURN_S - 1).first)
        val (out, outLive) = StaleTurns.settle(open, live, "stopped", 1100 + STALE_TURN_S + 1)
        assertEquals("interrupted", turn(out, "t1").end?.status)
        assertTrue(outLive.isEmpty())
    }

    @Test fun endsOpenTurnWhenLaterTurnEndedEvenWhileWorking() {
        val s = items(p(1, 1000.0, "turn_start", "t1"), p(2, 2000.0, "turn_start", "t2"), p(3, 2010.0, "turn_end", "t2", """{"status":"done"}"""), p(4, 2020.0, "turn_start", "t3"))
        val out = StaleTurns.settle(s, emptyMap(), "running", 2021.0).first
        assertEquals("interrupted", turn(out, "t1").end?.status)
        assertEquals("done", turn(out, "t2").end?.status)
        assertNull(turn(out, "t3").end)
        assertTrue(turn(out, "t3").running)
    }

    @Test fun laterEndedTurnOfAnotherActorDoesNotEndIt() {
        val s = items(
            p(1, 1000.0, "turn_start", "w1", """{"actor":"worker"}"""),
            p(2, 1010.0, "turn_start", "a1", """{"actor":"aetheris"}"""),
            p(3, 1020.0, "turn_end", "a1", """{"status":"done"}"""),
        )
        assertSame(s, StaleTurns.settle(s, emptyMap(), "running", 1030.0).first)
        val s2 = items(
            p(1, 1000.0, "turn_start", "a0", """{"actor":"aetheris"}"""),
            p(2, 1010.0, "turn_start", "w1", """{"actor":"worker"}"""),
            p(3, 1020.0, "turn_end", "w1", """{"status":"done"}"""),
        )
        assertNull(turn(StaleTurns.settle(s2, emptyMap(), "running", 1030.0).first, "a0").end)
    }

    @Test fun aetherisTurnsDontGoStaleByTheClock() {
        val s = items(p(1, 1000.0, "turn_start", "a1", """{"actor":"aetheris"}"""))
        assertSame(s, StaleTurns.settle(s, emptyMap(), "stopped", 1000 + STALE_TURN_S * 10).first)
        val s2 = items(p(1, 1000.0, "turn_start", "a1", """{"actor":"aetheris"}"""), p(2, 1010.0, "turn_start", "a2", """{"actor":"aetheris"}"""), p(3, 1020.0, "turn_end", "a2", "{}"))
        assertEquals("interrupted", turn(StaleTurns.settle(s2, emptyMap(), "running", 1030.0).first, "a1").end?.status)
    }

    @Test fun emptyPassesThrough() {
        val none = emptyList<Item>()
        assertSame(none, StaleTurns.settle(none, emptyMap(), "stopped", 0.0).first)
    }
}
