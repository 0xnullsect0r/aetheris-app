// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.notify

import dev.nullsect0r.aetheris.core.ev
import dev.nullsect0r.aetheris.net.AppSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushRulesTest {
    @Test fun parsesThePayload() {
        val p = PushRules.parse("""{"v":1,"kind":"question","thread":"project:lapboard","title":"Question · lapboard","body":"Ship it?","event_id":1042,"qid":"q7"}""".toByteArray())!!
        assertEquals(PushPayload("question", "project:lapboard", "Question · lapboard", "Ship it?", 1042, "q7"), p)
        val m = PushRules.parse("""{"v":1,"kind":"message","thread":"main","body":"Hi","event_id":5}""".toByteArray())!!
        assertEquals("Aetheris", m.title) // a missing title falls back to the thread's name
        assertNull(m.qid)
    }

    @Test fun rejectsAnythingElse() {
        assertNull(PushRules.parse("not json".toByteArray()))
        assertNull(PushRules.parse("""{"v":1,"kind":"spam","thread":"main","event_id":1}""".toByteArray()))
        assertNull(PushRules.parse("""{"v":1,"kind":"message","event_id":1}""".toByteArray()))
        assertNull(PushRules.parse(ByteArray(0)))
    }

    @Test fun channelsAndIds() {
        assertEquals(Notifier.CHANNEL_QUESTIONS, PushRules.channel("question"))
        assertEquals(Notifier.CHANNEL_MESSAGES, PushRules.channel("message"))
        assertEquals(Notifier.CHANNEL_MILESTONES, PushRules.channel("milestone"))
        assertEquals(PushRules.notificationId(1042), PushRules.notificationId(1042))
        assertTrue(PushRules.notificationId(Long.MAX_VALUE) >= 0)
    }

    @Test fun suppressedOnlyForTheThreadOnScreen() {
        val p = PushPayload("message", "main", "Aetheris", "x", 1)
        assertTrue(PushRules.suppressed(p, foreground = true, visibleThread = "main"))
        assertFalse(PushRules.suppressed(p, foreground = true, visibleThread = "project:a"))
        assertFalse(PushRules.suppressed(p, foreground = false, visibleThread = "main"))
    }

    private val all = AppSettings()

    @Test fun classifyMessages() {
        val p = PushRules.classify(ev(10, "message", """{"role":"assistant","source":"aetheris","text":"**Done.** Shipped\n\n```sh\nls\n```"}""", thread = "project:lapboard"), all)!!
        assertEquals("message", p.kind)
        assertEquals("Aetheris · lapboard", p.title)
        assertEquals("Done. Shipped [code]", p.body)
        assertEquals(10L, p.eventId)
        assertEquals("Sent 2 images", PushRules.classify(ev(11, "message", """{"role":"assistant","source":"aetheris","text":"","attachments":[{"id":"a"},{"id":"b"}]}"""), all)!!.body)
        // Not notified: a worker's own text, the owner's words, live events, an empty reply, the switch off.
        assertNull(PushRules.classify(ev(12, "message", """{"role":"assistant","source":"worker","text":"x"}"""), all))
        assertNull(PushRules.classify(ev(13, "message", """{"role":"user","source":"app","text":"x"}"""), all))
        assertNull(PushRules.classify(ev(null, "message", """{"role":"assistant","source":"aetheris","text":"x"}"""), all))
        assertNull(PushRules.classify(ev(14, "message", """{"role":"assistant","source":"aetheris","text":"  "}"""), all))
        assertNull(PushRules.classify(ev(15, "message", """{"role":"assistant","source":"aetheris","text":"x"}"""), all.copy(notifyMessages = false)))
    }

    @Test fun classifyQuestionsOnceForTheProjectCopy() {
        val d = """{"qid":"q1","project":"lapboard","question":"Ship it?"}"""
        val p = PushRules.classify(ev(20, "question", d, thread = "project:lapboard"), all)!!
        assertEquals("Question · lapboard", p.title)
        assertEquals("q1", p.qid)
        assertNull(PushRules.classify(ev(21, "question", d), all)) // main's copy
        assertEquals("question", PushRules.classify(ev(22, "question", """{"qid":"q2","question":"?"}"""), all)!!.kind) // main-only question
        assertNull(PushRules.classify(ev(23, "question", d, thread = "project:lapboard"), all.copy(notifyQuestions = false)))
    }

    @Test fun classifyMilestones() {
        val p = PushRules.classify(ev(30, "notice", """{"text":"v0.18.0 released","level":"info","source":"worker_note"}""", thread = "project:lapboard"), all)!!
        assertEquals(PushPayload("milestone", "project:lapboard", "lapboard", "v0.18.0 released", 30), p)
        assertNull(PushRules.classify(ev(31, "notice", """{"text":"Budget at 80%","level":"warn"}"""), all))
        assertNull(PushRules.classify(ev(32, "notice", """{"text":"x","source":"worker_note"}"""), all.copy(notifyMilestones = false)))
    }

    @Test fun clipCutsLongText() {
        val long = "word ".repeat(200)
        val c = PushRules.clip(long)
        assertEquals(400, c.length)
        assertTrue(c.endsWith("…"))
    }

    @Test fun classifyGuestMessages() {
        val sam = PushRules.classify(ev(20, "message", """{"role":"user","source":"group","text":"Can you **check** the build?","sender_tag":"Sam","actor":{"type":"guest","id":"sam","name":"Sam"}}""", thread = "project:lapboard"), all)!!
        assertEquals(PushPayload("message", "project:lapboard", "Sam → lapboard", "Can you check the build?", 20), sam)
        val ai = PushRules.classify(ev(21, "message", """{"role":"user","source":"guest","text":"Done.","sender_tag":"Sam's Claude","actor":{"type":"guest_agent","name":"Sam's Claude"}}""", thread = "project:lapboard"), all)!!
        assertEquals("Sam's Claude · AI → lapboard", ai.title)
        assertEquals("Guest → lapboard", PushRules.classify(ev(22, "message", """{"role":"user","text":"x","actor":{"type":"guest"}}""", thread = "project:lapboard"), all)!!.title)
        assertEquals("Sent an image", PushRules.classify(ev(23, "message", """{"role":"user","text":"","attachments":[{"id":"a"}],"actor":{"type":"guest","name":"Sam"}}""", thread = "project:lapboard"), all)!!.body)
        // Not notified: the owner's own words (also via source group), outside a project thread, live, empty, the switch off.
        assertNull(PushRules.classify(ev(24, "message", """{"role":"user","source":"group","text":"x","actor":{"type":"owner"}}""", thread = "project:lapboard"), all))
        assertNull(PushRules.classify(ev(25, "message", """{"role":"user","source":"group","text":"x"}""", thread = "project:lapboard"), all))
        assertNull(PushRules.classify(ev(26, "message", """{"role":"user","text":"x","actor":{"type":"guest","name":"Sam"}}""", thread = "main"), all))
        assertNull(PushRules.classify(ev(null, "message", """{"role":"user","text":"x","actor":{"type":"guest","name":"Sam"}}""", thread = "project:lapboard"), all))
        assertNull(PushRules.classify(ev(27, "message", """{"role":"user","text":" ","actor":{"type":"guest","name":"Sam"}}""", thread = "project:lapboard"), all))
        assertNull(PushRules.classify(ev(28, "message", """{"role":"user","text":"x","actor":{"type":"guest","name":"Sam"}}""", thread = "project:lapboard"), all.copy(notifyMessages = false)))
        // An agent's reply to the guest is the agent's, not the guest's.
        assertNull(PushRules.guestAuthor(ev(29, "message", """{"role":"assistant","source":"worker","text":"x","reply_to":{"type":"guest","name":"Sam"}}""", thread = "project:lapboard")))
    }
}
