// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The owner's controls (docs/protocol.md, "Owner controls"); the same cases as the web's test/control.test.ts. */
class ControlTest {
    private fun j(s: String): JsonObject = Event.json.parseToJsonElement(s).jsonObject
    private val full = j("""{"hold": {"active": true, "since": 1797000000.5, "by": "owner", "reason": "looping", "source": "flag"},
        "main": {"busy": true, "pending": 3, "activity": "Bash: pnpm test"}, "agents": {"live": 2, "cap": 4}}""")

    @Test fun parsesGetControl() {
        val c = Control.parse(full)
        assertEquals(HoldState(true, 1797000000.5, "owner", "looping", "flag"), c.hold)
        assertTrue(c.busy)
        assertEquals(3, c.pending)
        assertEquals("Bash: pnpm test", c.activity)
        assertEquals(2, c.live)
        assertEquals(4, c.cap)
    }

    @Test fun oddBodiesMeanNothingGoingOn() {
        val c = Control.parse(j("""{"hold": {"active": "yes", "source": "bogus"}, "main": {"pending": -2}}"""))
        assertFalse(c.hold.active)
        assertEquals("", c.hold.source)
        assertEquals(0, c.pending)
        assertEquals(0, Control.parse(JsonObject(emptyMap())).live)
    }

    @Test fun foldsControlEvents() {
        var c = Control.apply(Control.parse(full), j("""{"inbox": {"pending": 0, "busy": false}}"""))
        assertEquals(0, c.pending)
        assertFalse(c.busy)
        assertTrue(c.hold.active)
        c = Control.apply(c, j("""{"hold": {"active": false}}"""))
        assertFalse(c.hold.active)
        assertEquals(2, c.live)
        assertEquals(2, Control.apply(null, j("""{"inbox": {"pending": 2}}""")).pending)
    }

    @Test fun keepsTheStillWorkingLinesByKey() {
        var c = Control.apply(Control.parse(full), j("""{"status": {"key": "main", "text": "Still working on: mail (12 s)", "elapsed": 12, "activity": "mail", "background": false}}"""), 1_000)
        c = Control.apply(c, j("""{"status": {"key": "main#bg", "text": "Still working on: digest (background) (30 s)", "elapsed": 30, "background": true}}"""), 2_000)
        assertEquals(StatusLine("Still working on: mail (12 s)", 12, "mail", false, 1_000), c.status["main"])
        assertEquals("Still working on: mail (12 s)", Control.statusText(c, 3_000))
        assertEquals(listOf("Still working on: digest (background) (30 s)"), Control.backgroundStatus(c, 3_000))
        assertEquals(c.status, Control.apply(c, j("""{"inbox": {"pending": 1}}""")).status)   // absent: untouched
        c = Control.apply(c, j("""{"status": {"key": "main", "clear": true}}"""))
        assertNull(Control.statusText(c, 3_000))
        assertEquals(1, c.status.size)
        assertTrue(Control.parse(full).status.isEmpty())
    }

    @Test fun dropsStatusOnTurnEndAndWhenStale() {
        var c = Control.apply(null, j("""{"status": {"key": "a", "text": "Still working on: a (11 s)"}}"""), 0)
        c = Control.apply(c, j("""{"status": {"key": "b", "text": "Still working on: b (11 s)"}}"""), 100_000)
        assertEquals("Still working on: b (11 s)", Control.statusText(c, 125_000))
        assertEquals(setOf("b"), Control.dropStatus(c, 125_000)!!.status.keys)
        assertTrue(Control.dropStatus(c, 50_000) === c)
        assertTrue(Control.dropStatus(c)!!.status.isEmpty())
    }

    @Test fun words() {
        val c = Control.parse(full)
        assertEquals("Aetheris is on hold — looping", Control.holdText(c.hold))
        assertEquals("Aetheris is on hold", Control.holdText(c.hold.copy(reason = " ")))
        assertEquals("3 messages waiting", Control.waitingText(c))
        assertEquals("1 message waiting", Control.waitingText(c.copy(pending = 1)))
        assertNull(Control.waitingText(c.copy(pending = 0)))
        assertNull(Control.waitingText(null))
    }

    @Test fun warnsBeforeABulkStop() {
        val titles = mapOf("w1a2b" to "Lapboard (w1a2b)")
        assertEquals(
            "This ends all 2 agents now: Lapboard (w1a2b), zzz. Their sessions end; a new message starts them again.",
            Control.stopAllText(listOf("w1a2b", "zzz")) { titles[it] },
        )
        assertTrue(Control.stopAllText(listOf("w1a2b")) { null }.startsWith("This ends 1 agent now: w1a2b."))
        assertTrue(Control.stopAllText(emptyList()) { null }.contains("nothing to stop"))
        assertEquals(listOf("w1", "w2"), Control.wouldStop(j("""{"error": "confirm", "would_stop": ["w1", "w2", 3]}""")))
    }

    @Test fun rowStopOnlyForALiveAgent() {
        assertTrue(Control.stoppable("running"))
        assertTrue(Control.stoppable("background"))
        assertTrue(Control.stoppable("idle"))
        assertFalse(Control.stoppable("suspended"))
        assertFalse(Control.stoppable("stopped"))
        assertFalse(Control.stoppable(null))
    }

    @Test fun saysWhatStopAetherisDid() {
        assertEquals("Stopped.", Control.stopResult(j("""{"ok": true, "killed": true, "tools": 0, "dropped": 0}""")))
        assertEquals("Stopped. 2 tool calls aborted. 1 queued message dropped.", Control.stopResult(j("""{"ok": true, "killed": true, "tools": 2, "dropped": 1}""")))
        assertEquals("Nothing was running.", Control.stopResult(j("""{"ok": true, "killed": false, "tools": 0, "dropped": 0}""")))
        assertEquals("Stopped.", Control.stopResult(j("""{"ok": true, "hold": {}}""")))
    }

    // the control service (port 8788, tried first by the web's /api/a proxy): killed is a list of pids, text says it all
    @Test fun showsTheControlServiceText() {
        val brain = """{"ok": true, "path": "brain", "killed": [], "restarted": false, "hold": {"active": true}, "tools": 2, "dropped": 1,
            "brain_killed": true, "text": "Stopped. 2 tool calls aborted. 1 queued message dropped. Agents keep running. Your next message starts me fresh."}"""
        assertEquals("Stopped. 2 tool calls aborted. 1 queued message dropped. Agents keep running. Your next message starts me fresh.", Control.stopResult(j(brain)))
        assertNull(Control.failure(j(brain)))
        val forced = """{"ok": true, "path": "forced", "killed": ["4242"], "restarted": true, "hold": null,
            "text": "The brain didn't answer the stop within 3 s. Killed 1 orchestrator Claude Code process (4242). Hold set. Agents keep running."}"""
        assertEquals("The brain didn't answer the stop within 3 s. Killed 1 orchestrator Claude Code process (4242). Hold set. Agents keep running.", Control.stopResult(j(forced)))
        assertEquals("Stopped.", Control.stopResult(j("""{"ok": true, "killed": ["1"], "text": "  "}""")))
        val nothing = """{"ok": false, "path": "forced", "killed": [], "restarted": false, "hold": null, "text": "The brain didn't answer the stop within 3 s. No orchestrator Claude Code process was running."}"""
        assertEquals("The brain didn't answer the stop within 3 s. No orchestrator Claude Code process was running.", Control.failure(j(nothing)))
    }

    @Test fun saysWhatResumeDid() {
        assertEquals("Resumed.", Control.resumeResult(j("""{"ok": true, "hold": {"active": false}}""")))
        assertEquals("Resumed (the brain didn't answer; the hold was cleared in the database).",
            Control.resumeResult(j("""{"ok": true, "path": "forced", "text": "Resumed (the brain didn't answer; the hold was cleared in the database)."}""")))
    }

    @Test fun stopAllAgentsWithProcessesLeftIsAFailure() {
        assertEquals("ubuntu: stopped 2 agents (5 processes in 2 units); 1 process LEFT.",
            Control.failure(j("""{"ok": false, "path": "sweep", "stopped": ["a", "b"], "hosts": [], "text": "ubuntu: stopped 2 agents (5 processes in 2 units); 1 process LEFT."}""")))
        assertNull(Control.failure(j("""{"ok": true, "path": "brain+sweep", "stopped": [], "text": "ubuntu: nothing was running."}""")))
        assertNull(Control.failure(j("""{"stopped": ["a"]}""")))   // the orchestrator's own route
        assertEquals("no", Control.failure(j("""{"ok": false, "error": "no"}""")))
        assertEquals("That didn't work.", Control.failure(j("""{"ok": false}""")))
    }
}
