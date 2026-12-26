package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class InternalTest {
    @Test fun injectedTurnsAreInternal() {
        assertTrue(Internal.isInternal(ev(1, "message", """{"role":"system","text":"(system: worker events, not a message from Alex.)"}""")))
        assertTrue(Internal.isInternal(ev(2, "message", """{"role":"user","text":"(system: proactive loop tick)","source":"events"}""")))
        assertTrue(Internal.isInternal(ev(3, "notice", """{"text":"x","kind":"background_turn"}""")))
        assertTrue(Internal.isInternal(ev(4, "notice", """{"text":"While you were away:\n• background job finished: Background job j7 done after 7s"}""")))
        assertTrue(Internal.isInternal(ev(5, "notice", """{"text":"<other-lane>\nhi\n</other-lane>"}""")))
        assertTrue(Internal.isInternal(ev(6, "internal:turn_end", """{"seconds":3}""")))
    }

    @Test fun realMessagesStay() {
        assertFalse(Internal.isInternal(ev(7, "message", """{"role":"user","text":"how is the deploy?"}""")))
        assertFalse(Internal.isInternal(ev(8, "message", """{"role":"assistant","text":"Live."}""")))
        assertFalse(Internal.isInternal(ev(9, "notice", """{"text":"Archived **usb-stick**.","kind":"archived"}""")))
    }

    @Test fun buildSkipsThem() {
        val items = Timeline.build(listOf(
            ev(1, "message", """{"role":"system","text":"(system: worker events ...)"}"""),
            ev(2, "message", """{"role":"user","text":"hello?"}"""),
        ))
        assertEquals(1, items.size)
    }
}
