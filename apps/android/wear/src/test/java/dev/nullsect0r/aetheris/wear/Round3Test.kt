// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.EventCodec
import dev.nullsect0r.aetheris.core.Freshness
import dev.nullsect0r.aetheris.core.NotifyKeys
import dev.nullsect0r.aetheris.core.PushPayload
import dev.nullsect0r.aetheris.core.PushPayloads
import dev.nullsect0r.aetheris.core.SeenKeys
import dev.nullsect0r.aetheris.core.Timeline
import dev.nullsect0r.aetheris.core.TurnItem
import dev.nullsect0r.aetheris.core.WatchNotifyPolicy
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.WorkerInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun ev(id: Long, kind: String, data: String, turn: String? = null, thread: String = "main") =
    Event.parse("""{"id":$id,"ts":${100.0 + id},"thread":"$thread","kind":"$kind",${turn?.let { "\"turn\":\"$it\"," } ?: ""}"data":$data}""")!!

class CacheFreshnessTest {
    private val now = 1_000_000_000L

    @Test fun ageInWords() {
        assertNull(Freshness.label(0, now))
        assertEquals("Updated just now", Freshness.label(now - 20_000, now))
        assertEquals("Updated 2 min ago", Freshness.label(now - 125_000, now))
        assertEquals("Updated 3 h ago", Freshness.label(now - 3 * 3_600_000L - 5, now))
        assertEquals("Updated yesterday", Freshness.label(now - 30 * 3_600_000L, now))
        assertEquals("Updated 4 d ago", Freshness.label(now - 4 * 86_400_000L, now))
        // A clock that went backwards is "just now", not negative.
        assertEquals("Updated just now", Freshness.label(now + 60_000, now))
    }

    @Test fun noteOnlyWhenOfflineOrStale() {
        assertNull("fresh and online: nothing to say", Freshness.note(now - 60_000, now, online = true))
        assertEquals("Updated 6 min ago", Freshness.note(now - 6 * 60_000, now, online = true))
        assertEquals("Offline · Updated 2 min ago", Freshness.note(now - 2 * 60_000, now, online = false))
        assertNull("never saved", Freshness.note(0, now, online = false))
        assertTrue(Freshness.stale(0, now))
        assertFalse(Freshness.stale(now - 1000, now))
        assertTrue(Freshness.stale(now - Freshness.STALE_MS, now))
    }

    @Test fun eventsSurviveTheCacheRoundTrip() {
        val events = listOf(
            ev(1, "message", """{"role":"user","text":"Hi \"there\"","source":"app","client_id":"c-1"}"""),
            ev(2, "tool_call", """{"call_id":"x","name":"Bash","kind":"bash","summary":"ls","input":{"command":"ls -la"},"parent":null}""", turn = "t1"),
        )
        val text = EventCodec.encode(events).toString()
        val back = EventCodec.decode(Event.json.parseToJsonElement(text))
        assertEquals(events, back)
        // The rebuilt timeline is the same as from the original events.
        assertEquals(Timeline.build(events), Timeline.build(back))
        assertEquals(emptyList<Event>(), EventCodec.decode(null))
        assertEquals(emptyList<Event>(), EventCodec.decode(Event.json.parseToJsonElement("{}")))
    }
}

class NotificationDedupeTest {
    @Test fun sharedKeys() {
        assertEquals("q:q7", NotifyKeys.of("question", 42, "q7"))
        assertEquals("ev:42", NotifyKeys.of("message", 42, null))
        assertEquals("ev:42", NotifyKeys.of("question", 42, ""))
        assertEquals("aetheris:q:q7", NotifyKeys.bridgeTag("q:q7"))
        assertTrue(NotifyKeys.id("q:q7") >= 0)
        assertEquals(NotifyKeys.id("q:q7"), NotifyKeys.id("q:q7"))
        // The project copy and the main copy of one question (two event ids) share a key.
        val project = PushPayload("question", "project:lapboard", "Q", "Ship?", 10, "q7")
        val main = PushPayload("question", "main", "Q", "Ship?", 11, "q7")
        assertEquals(project.key, main.key)
    }

    @Test fun eachKeyOnce() {
        val seen = SeenKeys()
        assertTrue(seen.first("q:a"))
        assertFalse("the check sees the same open question again", seen.first("q:a"))
        assertTrue(seen.first("ev:5"))
        val back = SeenKeys.decode(seen.encode())
        assertFalse("remembered across a restart", back.first("q:a"))
        assertFalse(back.first("ev:5"))
        assertTrue(back.first("ev:6"))
    }

    @Test fun boundedOldestForgotten() {
        val seen = SeenKeys(max = 3)
        listOf("a", "b", "c", "d").forEach { seen.first(it) }
        assertEquals(listOf("b", "c", "d"), seen.toList())
        assertTrue(seen.first("a"))
        assertTrue(SeenKeys.decode(null).toList().isEmpty())
        assertTrue(SeenKeys.decode("").toList().isEmpty())
    }

    @Test fun watchStaysQuietWhileThePhoneBridges() {
        // Phone paired with the same instance and connected: its notifications bridge; the watch is quiet.
        assertFalse(WatchNotifyPolicy.ownNotifications(enabled = true, phoneSameInstance = true, phoneConnected = true, appOnScreen = false))
        // The phone is away: the watch notifies itself.
        assertTrue(WatchNotifyPolicy.ownNotifications(enabled = true, phoneSameInstance = true, phoneConnected = false, appOnScreen = false))
        // A phone on another instance (or none): the watch notifies.
        assertTrue(WatchNotifyPolicy.ownNotifications(enabled = true, phoneSameInstance = false, phoneConnected = true, appOnScreen = false))
        // Off in Settings, or the app open: never.
        assertFalse(WatchNotifyPolicy.ownNotifications(enabled = false, phoneSameInstance = false, phoneConnected = false, appOnScreen = false))
        assertFalse(WatchNotifyPolicy.ownNotifications(enabled = true, phoneSameInstance = false, phoneConnected = false, appOnScreen = true))
    }

    @Test fun sameInstanceComparison() {
        assertTrue(WatchNotifyPolicy.sameInstance("https://Aetheris.Example.com/", "https://aetheris.example.com"))
        assertTrue(WatchNotifyPolicy.sameInstance("https://a.example.com:443", "https://a.example.com"))
        assertFalse(WatchNotifyPolicy.sameInstance("https://a.example.com", "https://b.example.com"))
        assertFalse(WatchNotifyPolicy.sameInstance(null, "https://a.example.com"))
        assertFalse(WatchNotifyPolicy.sameInstance("", ""))
    }

    @Test fun pushPayloadParsing() {
        val p = PushPayloads.parse("""{"v":1,"kind":"question","thread":"project:lapboard","title":"Question · lapboard","body":"Ship it?","event_id":77,"qid":"q1","options":["Yes","No"]}""".toByteArray())!!
        assertEquals("q:q1", p.key)
        assertEquals(listOf("Yes", "No"), p.options)
        assertNull(PushPayloads.parse("""{"kind":"other","thread":"main"}""".toByteArray()))
        assertEquals("Aetheris", PushPayloads.parse("""{"kind":"message","thread":"main","body":"x","event_id":3}""".toByteArray())!!.title)
    }
}

class WatchRound3ModelTest {
    @Test fun turnTimelineIsSummariesOnly() {
        val items = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"w1","label":"builder w1"}""", "t1"),
            ev(2, "thinking", """{"block":0,"text":"hm","seconds":4}""", "t1"),
            ev(3, "tool_call", """{"call_id":"a","name":"Bash","kind":"bash","summary":"pnpm test","input":{"command":"pnpm test"},"parent":null}""", "t1"),
            ev(4, "tool_result", """{"call_id":"a","output":"FAIL lots of output","is_error":true}""", "t1"),
            ev(5, "tool_call", """{"call_id":"b","name":"Task","kind":"agent","summary":"Review the diff","input":{},"parent":null}""", "t1"),
            ev(6, "tool_call", """{"call_id":"c","name":"Read","kind":"tool","summary":"src/app.ts","input":{},"parent":"b"}""", "t1"),
            ev(7, "turn_end", """{"seconds":95,"thinking_seconds":4,"tool_calls":2,"bash_calls":1,"status":"done"}""", "t1"),
        ))
        val turn = items.filterIsInstance<TurnItem>().single()
        val steps = WearModel.steps(turn)
        assertEquals(listOf("Thought", "Shell", "Agent", "Read"), steps.map { it.kind })
        assertEquals("for 4 s", steps[0].text)
        assertEquals("pnpm test", steps[1].text)
        assertTrue(steps[1].failed)
        assertEquals(1, steps[3].depth)
        // No raw output anywhere.
        assertTrue(steps.none { "lots of output" in it.text })
    }

    private fun running(activity: String?) = ThreadInfo("project:x", title = "x", worker = WorkerInfo(state = "running", activity = activity))

    @Test fun projectStepFromActivity() {
        assertEquals("pnpm test…", WearModel.projectStep(running("9 steps this turn, last activity 0 min ago: `Bash` pnpm test")))
        assertEquals("Edit…", WearModel.projectStep(running("3 steps this turn, last activity 1 min ago: `Edit`")))
        assertNull(WearModel.projectStep(running("4 steps this turn")))
        assertNull(WearModel.projectStep(running(null)))
        assertNull(WearModel.projectStep(ThreadInfo("project:x", worker = WorkerInfo(state = "idle", activity = "x: `Bash` ls"))))
        val long = WearModel.projectStep(running("x: `Bash` " + "a".repeat(80)))!!
        assertTrue(long.length <= 37)
    }

    @Test fun complicationLongText() {
        assertEquals("1 question · 2 working", WearModel.longText(2 to 1))
        assertEquals("3 questions", WearModel.longText(0 to 3))
        assertEquals("1 working", WearModel.longText(1 to 0))
        assertEquals("All quiet", WearModel.longText(0 to 0))
    }

    @Test fun projectControls() {
        assertEquals(listOf("interrupt", "pause"), WearModel.controls(running("x")))
        assertEquals(listOf("resume"), WearModel.controls(ThreadInfo("project:x", paused = true, worker = WorkerInfo(state = "idle"))))
        assertEquals(emptyList<String>(), WearModel.controls(ThreadInfo("project:x", archived = true)))
        assertEquals("Interrupt lapboard?", WearModel.controlTitle("interrupt", "lapboard"))
        assertTrue(WearModel.controlConfirm("pause").isNotEmpty())
    }

    @Test fun rowsKeepAllLoadedHistory() {
        val events = (1L..80L).map { ev(it, "message", """{"role":"user","text":"m$it","source":"app"}""") }
        assertEquals(80, WearModel.rows(Timeline.build(events)).size)
    }
}
