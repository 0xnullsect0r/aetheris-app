// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.BackgroundInfo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.ThreadList
import dev.nullsect0r.aetheris.net.WorkerInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkerStatusTest {
    private val now = 1_765_600_000.0

    @Test fun knownStatesStayUnknownReadAsIdle() {
        for (s in listOf("running", "background", "idle", "suspended", "exited", "stopped", "new")) assertEquals(s, WorkerStatus.normalize(s))
        assertEquals("idle", WorkerStatus.normalize("hibernating"))
        assertNull(WorkerStatus.normalize(null))
        assertNull(WorkerStatus.normalize(""))
    }

    @Test fun workingCountsRunningAndBackground() {
        assertTrue(WorkerStatus.working("running"))
        assertTrue(WorkerStatus.working("background"))
        assertFalse(WorkerStatus.working("idle"))
        assertFalse(WorkerStatus.working("whatever"))
    }

    @Test fun chipStateAndWords() {
        assertEquals("idle", ThreadInfo("project:x", worker = WorkerInfo(state = "zzz")).chipState)
        assertEquals("paused", ThreadInfo("project:x", paused = true, worker = WorkerInfo(state = "background")).chipState)
        assertEquals("Waiting", WorkerWords.state("background"))
        assertTrue(ThreadInfo("project:x", worker = WorkerInfo(state = "background")).working)
    }

    @Test fun parsesTheNewFields() {
        val json = """{"threads":[{"id":"project:a","worker":{"id":"w1","state":"background","activity":"Waiting on cargo test",
            "background":{"jobs":2,"waiting_on":["cargo test","gh run watch"]},"last_activity":1765600000.5}},
            {"id":"project:b","worker":{"id":"w2","state":"from-the-future","background":null}}]}"""
        val list = Event.json.decodeFromString(ThreadList.serializer(), json).threads
        assertEquals(2, list[0].worker?.background?.jobs)
        assertEquals(listOf("cargo test", "gh run watch"), list[0].worker?.background?.waitingOn)
        assertEquals(1765600000.5, list[0].worker?.lastActivity!!, 0.0)
        assertEquals("idle", list[1].chipState)
    }

    @Test fun backgroundLines() {
        val w = WorkerInfo(state = "background", activity = "Waiting on cargo test, gh run watch", background = BackgroundInfo(2, listOf("cargo test", " gh run watch ", "", "sleep 60", "x")))
        assertEquals("Waiting on cargo test, gh run watch, sleep 60", WorkerStatus.backgroundLine(w, now))
        assertEquals("Waiting on background work: cargo test, gh run watch, sleep 60", WorkerStatus.footer(w, now))
        assertEquals("In background · waiting on cargo test, gh run watch, sleep 60", WorkerStatus.rowLine(w, now))
        val recent = WorkerInfo(state = "background", activity = "Active 1 min ago", background = BackgroundInfo(0, emptyList()))
        assertEquals("Active 1 min ago", WorkerStatus.footer(recent, now))
        assertEquals("In background · active 1 min ago", WorkerStatus.rowLine(recent, now))
        assertEquals("Waiting on 1 background job", WorkerStatus.backgroundLine(WorkerInfo(state = "background", background = BackgroundInfo(1)), now))
        assertEquals("Active 2 min ago", WorkerStatus.backgroundLine(WorkerInfo(state = "background", lastActivity = now - 130), now))
        assertEquals("Active just now", WorkerStatus.backgroundLine(WorkerInfo(state = "background", lastActivity = now - 5), now))
    }

    @Test fun rowLinesForOtherStates() {
        assertEquals("9 steps this turn: Bash pnpm test", WorkerStatus.rowLine(WorkerInfo(state = "running", activity = "9 steps this turn: `Bash` pnpm test"), now))
        assertEquals("Working", WorkerStatus.rowLine(WorkerInfo(state = "running"), now))
        assertNull(WorkerStatus.rowLine(WorkerInfo(state = "idle"), now))
        assertNull(WorkerStatus.rowLine(WorkerInfo(state = "mystery"), now))
    }

    @Test fun liveRowOnlyWhenRunningWithoutAnOpenTurn() {
        val finished = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"w1"}""", turn = "t1"),
            ev(2, "turn_end", """{"seconds":3,"status":"done"}""", turn = "t1"),
        ))
        val open = Timeline.build(listOf(ev(1, "turn_start", """{"actor":"w1"}""", turn = "t1")))
        val running = WorkerInfo(state = "running")
        assertTrue(WorkerStatus.needsLiveRow(running, finished))
        assertTrue(WorkerStatus.needsLiveRow(running, emptyList()))
        assertFalse(WorkerStatus.needsLiveRow(running, open))
        assertFalse(WorkerStatus.needsLiveRow(WorkerInfo(state = "background"), finished))
        assertFalse(WorkerStatus.needsLiveRow(null, finished))
    }
}
