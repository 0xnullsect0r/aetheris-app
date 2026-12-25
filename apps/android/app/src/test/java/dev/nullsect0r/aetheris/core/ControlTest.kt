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
}
