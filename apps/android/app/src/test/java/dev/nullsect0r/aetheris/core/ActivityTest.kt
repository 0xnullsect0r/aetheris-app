package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Activity notices (`notice` with source "activity") leave the chat for the feed; other notices stay. */
class ActivityTest {
    private fun act(id: Long, text: String, extra: String = "") =
        ev(id, "notice", """{"text":"$text","level":"info","source":"activity","urgency":"normal"$extra}""")

    @Test fun activityNoticesAreNotChatItems() {
        val items = Timeline.build(listOf(
            ev(1, "message", """{"role":"user","text":"hi"}"""),
            act(2, "Archived usb-stick.", ""","kind":"archived""""),
            ev(3, "notice", """{"text":"milestone","level":"info","source":"worker_note","urgency":"normal"}"""),
            ev(4, "notice", """{"text":"Archived **usb-stick**.","kind":"archived"}"""),
        ))
        assertEquals(listOf("m1", "s3", "s4"), items.map { it.key })
        assertTrue(Activity.isActivity(act(5, "x")))
        assertFalse(Activity.isActivity(ev(6, "notice", """{"text":"x","source":"worker_note"}""")))
    }

    @Test fun storeCollectsTheFeedNewestFirstAcrossPaging() {
        val s = ThreadStore("main")
        s.apply(act(50, "live", ""","level":"warn","urgency":"urgent","push":true,"kind":"stuck""""))
        s.addPage(listOf(act(10, "old 10"), act(11, "old 11"), ev(12, "message", """{"role":"user","text":"hi"}""")), more = false)
        s.apply(act(11, "old 11"))   // replay
        assertEquals(listOf("live", "old 11", "old 10"), s.activity.map { it.text })
        assertEquals(ActivityEntry("a50", 50, 1050.0, "live", "warn", "urgent", "stuck"), s.activity.first())
        assertEquals(listOf("m12"), s.timeline.map { it.key })
        assertEquals(1, Activity.unread(s.activity, 1011.0))
    }

    @Test fun feedIsCappedAndSkipsInternal() {
        val events = (1L..(Activity.CAP + 30L)).map { act(it, "n$it") } + act(9999, "x", ""","kind":"background_turn"""")
        val feed = Activity.feed(events)
        assertEquals(Activity.CAP, feed.size)
        assertEquals("n${Activity.CAP + 30}", feed.first().text)
    }
}
