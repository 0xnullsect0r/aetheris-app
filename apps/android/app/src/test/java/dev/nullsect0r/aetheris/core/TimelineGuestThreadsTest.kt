// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Guests in agents' own threads (backend v0.4.166: no rooms): ordering by ts, and who wrote what to whom. */
class TimelineGuestThreadsTest {
    private val thread = "project:launcher"

    private fun raw(json: String) = Event.parse(json)!!

    // As GET /app/v1/threads/project:launcher/events returns them.
    private val ownerAsks = raw("""{"id":4101,"ts":1766600000.25,"thread":"project:launcher","kind":"message","turn":null,
        "data":{"role":"user","text":"Can you check the build?","source":"app","client_id":"c-1"}}""")
    private val workerReplies = raw("""{"id":4102,"ts":1766600060.5,"thread":"project:launcher","kind":"message","turn":"w7-3",
        "data":{"role":"assistant","text":"Build is green.","source":"worker"}}""")
    private val samWrites = raw("""{"id":4110,"ts":1766610000.0,"thread":"project:launcher","kind":"message","turn":null,
        "data":{"role":"user","text":"Is the beta out?","source":"group","actor":{"type":"guest","id":"3","name":"Sam"},
        "sender_tag":"Sam","guest_id":"3","to":"agent"}}""")
    private val samsClaude = raw("""{"id":4111,"ts":1766610030.0,"thread":"project:launcher","kind":"message","turn":null,
        "data":{"role":"user","text":"Following up for Sam.","source":"group",
        "actor":{"type":"guest_agent","id":"sam-claude","name":"Sam's Claude","guest_id":"3"},"sender_tag":"Sam's Claude",
        "guest_id":"3","to":"agent"}}""")
    private val agentPing = raw("""{"id":4112,"ts":1766610100.0,"thread":"project:launcher","kind":"message","turn":null,
        "data":{"role":"assistant","text":"The beta is out.","source":"agent_ping",
        "actor":{"type":"agent","id":"launcher","name":"Launcher","worker":"w7"},"sender_tag":"Launcher (agent)",
        "addresses":["sam-claude"]}}""")
    // Moved from an old room by the migration: a new (higher) id, its original ts.
    private val migrated = raw("""{"id":4120,"ts":1766600030.0,"thread":"project:launcher","kind":"message","turn":null,
        "data":{"role":"user","text":"Hi from the old room","source":"group","actor":{"type":"guest","id":"3","name":"Sam"},
        "sender_tag":"Sam","guest_id":"3","to":"agent","migrated_from":{"thread":"group:sam","id":88}}}""")

    private fun texts(s: ThreadStore) = s.timeline.filterIsInstance<MessageItem>().map { it.text }

    @Test fun migratedMessageSitsByItsTsOnFirstLoad() {
        val s = ThreadStore(thread)
        s.addPage(listOf(ownerAsks, workerReplies, samWrites, migrated), more = false, olderPage = false)
        assertEquals(listOf("Can you check the build?", "Hi from the old room", "Build is green.", "Is the beta out?"), texts(s))
        // Paging older still goes by id.
        assertEquals(4101L, s.oldestId)
        assertEquals(4120L, s.newestId)
    }

    @Test fun olderPageAndLiveAppendGoByTs() {
        val s = ThreadStore(thread)
        // The newest page holds the migrated message (high id); the owner's older ones come with paging back.
        s.addPage(listOf(samWrites, migrated), more = true, olderPage = false)
        assertEquals(listOf("Hi from the old room", "Is the beta out?"), texts(s))
        s.addPage(listOf(ownerAsks, workerReplies), more = false)
        assertEquals(listOf("Can you check the build?", "Hi from the old room", "Build is green.", "Is the beta out?"), texts(s))
        s.apply(samsClaude)
        s.apply(agentPing)
        assertEquals("The beta is out.", texts(s).last())
        assertEquals("Following up for Sam.", texts(s)[4])
    }

    @Test fun equalTsKeepsIdOrder() {
        val a = raw("""{"id":9,"ts":1766600000.0,"thread":"project:launcher","kind":"notice","data":{"text":"b"}}""")
        val b = raw("""{"id":7,"ts":1766600000.0,"thread":"project:launcher","kind":"notice","data":{"text":"a"}}""")
        assertEquals(listOf(7L, 9L), Timeline.byTime(listOf(a, b)).map { it.id })
        val s = ThreadStore(thread)
        s.addPage(listOf(b, a), more = false)
        assertEquals(listOf("a", "b"), s.timeline.filterIsInstance<SystemItem>().map { it.text })
    }

    @Test fun guestMessagesAreTheirsNotTheOwners() {
        val sam = Timeline.message(samWrites)
        assertFalse(sam.mine)
        assertEquals("Sam", Sender.label(sam))
        assertEquals("Sam", Sender.who(sam))
        assertNull(Sender.toTag(sam)) // "agent": for the thread's agent, nothing to name
        val ai = Timeline.message(samsClaude)
        assertFalse(ai.mine)
        assertEquals("Sam's Claude · AI", Sender.who(ai))
        val old = Timeline.message(migrated)
        assertFalse(old.mine)
        assertEquals("Sam", Sender.who(old))
        assertEquals("You", Sender.who(Timeline.message(ownerAsks)))
        assertTrue(Timeline.message(ownerAsks).mine)
        // No receipt (the "seen / no reply yet" line) under a guest's message.
        assertTrue(Receipts.entries(Timeline.build(listOf(samWrites))).isEmpty())
    }

    @Test fun agentPingByAddressesOnly() {
        val m = Timeline.message(agentPing)
        assertEquals("Worker", Sender.who(m))
        assertEquals("to sam-claude", Sender.toTag(m))
        val named = raw(
            """{"id":4113,"ts":1766610200.0,"thread":"project:launcher","kind":"message",
            "data":{"role":"assistant","text":"Also for you.","source":"agent_ping","actor":{"type":"agent","id":"launcher","name":"Launcher"},
            "sender_tag":"Launcher (agent)","addresses":["sam-claude"],"to_names":["Sam's Claude"]}}""",
        )
        assertEquals("to Sam's Claude", Sender.toTag(Timeline.message(named)))
    }

    @Test fun addressesWithoutActorStillTag() {
        // The owner's or a worker's message that names a guest gets addresses/to_names from the backend, no actor.
        val worker = raw("""{"id":4114,"ts":1766610300.0,"thread":"project:launcher","kind":"message","turn":"w7-4",
            "data":{"role":"assistant","text":"Sam, it's live.","source":"worker","addresses":["sam"],"to_names":["Sam"]}}""")
        assertEquals("to Sam", Sender.toTag(Timeline.message(worker)))
        val bare = raw("""{"id":4115,"ts":1766610400.0,"thread":"project:launcher","kind":"message",
            "data":{"role":"assistant","text":"x","source":"worker","addresses":["sam"]}}""")
        assertEquals("to sam", Sender.toTag(Timeline.message(bare)))
        // A raw `to` without an actor is still nothing to show.
        val raw = raw("""{"id":4116,"ts":1766610500.0,"thread":"project:launcher","kind":"message",
            "data":{"role":"user","text":"x","source":"app","to":"worker"}}""")
        assertNull(Sender.toTag(Timeline.message(raw)))
    }
}
