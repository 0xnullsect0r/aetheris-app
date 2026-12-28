// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.RunInfo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.ThreadList
import dev.nullsect0r.aetheris.widget.WidgetModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class RunStateTest {
    private val json = Event.json

    @Test fun threadListRunField() {
        val list = json.decodeFromString<ThreadList>("""{"threads":[
            {"id":"main","kind":"main","title":"Aetheris"},
            {"id":"project:lapboard","kind":"project","title":"lapboard","project":"lapboard",
             "run":{"state":"compute","reason":"The desktop has no headroom.","at":1767000000}},
            {"id":"project:old","kind":"project","title":"old","project":"old"},
            {"id":"project:odd","kind":"project","title":"odd","project":"odd","run":{"state":"dreaming","reason":"x","at":1}}
        ]}""").threads
        assertEquals(RunInfo("compute", "The desktop has no headroom.", 1767000000.0), RunStates.valid(list[1].run))
        assertNull(list[2].run)                     // an older backend: nothing shown
        assertNull(RunStates.valid(list[3].run))    // an unknown state: nothing shown, never guessed
    }

    @Test fun everyStateHasATone() {
        val tones = RunStates.STATES.associateWith { RunStates.tone(it) }
        assertEquals(RunStates.Tone.OK, tones["running"])
        assertEquals(RunStates.Tone.INFO, tones["starting"])
        assertEquals(RunStates.Tone.WARN, tones["compute"])
        assertEquals(RunStates.Tone.WARN, tones["budget"])
        assertEquals(RunStates.Tone.IDLE, tones["paused"])
        assertEquals(RunStates.Tone.IDLE, tones["held"])
        assertEquals(RunStates.Tone.MUTED, tones["archived"])
        assertEquals(RunStates.Tone.DANGER, tones["violation"])
    }

    @Test fun runStateEventParsesAndIsInternal() {
        val e = ev(901, "run_state", """{"project":"lapboard","state":"budget","reason":"Weekly budget is over pace.","at":1767000100}""", thread = "project:lapboard")
        assertEquals("lapboard" to RunInfo("budget", "Weekly budget is over pace.", 1767000100.0), RunStates.fromEvent(e))
        assertEquals("lapboard", RunStates.fromEvent(ev(902, "run_state", """{"state":"held","reason":"Hold.","at":1}""", thread = "project:lapboard"))?.first)
        assertNull(RunStates.fromEvent(ev(903, "run_state", """{"project":"lapboard","state":"nope"}""", thread = "project:lapboard")))
        assertNull(RunStates.fromEvent(ev(904, "notice", """{"text":"hi"}""")))
        assertTrue(Internal.isInternal(e))
        assertEquals(0, Timeline.build(listOf(e)).size)
    }

    @Test fun withRunUpdatesOnlyThatProject() {
        val list = json.decodeFromString<ThreadList>("""{"threads":[
            {"id":"main","kind":"main"},
            {"id":"project:lapboard","kind":"project","project":"lapboard","run":{"state":"running","reason":"Working.","at":100}},
            {"id":"project:enclave","kind":"project","project":"enclave"}
        ]}""").threads
        val run = RunInfo("starting", "Sent the next step.", 200.0)
        val out = RunStates.withRun(list, "lapboard", run)
        assertEquals(run, out[1].run)
        assertSame(list[0], out[0]); assertSame(list[2], out[2])
        assertSame(out, RunStates.withRun(out, "lapboard", run))
        assertSame(out, RunStates.withRun(out, "lapboard", RunInfo("running", "old", 50.0)))   // older event loses
        assertSame(list, RunStates.withRun(list, "nobody", run))
    }

    @Test fun widgetCountsProjectsByStatus() {
        val threads = listOf(
            ThreadInfo("main", "main", "Aetheris", run = RunInfo("running", "", 1.0)),   // main never counts
            ThreadInfo("project:a", run = RunInfo("running", "", 1.0)),
            ThreadInfo("project:b", run = RunInfo("running", "", 1.0)),
            ThreadInfo("project:c", run = RunInfo("compute", "No headroom.", 1.0)),
            ThreadInfo("project:d", run = RunInfo("dreaming", "", 1.0)),                  // unknown: ignored, so an alert
            ThreadInfo("project:e"),                                                    // absent: an alert
        )
        val d = WidgetModel.from(threads, null, null, 0)
        // a and b run (between turns); c is blocked; d (unknown run state) and e (nothing) are alerts
        assertEquals(listOf("project:a", "project:b"), d.running.map { "project:$it" })
        assertEquals("1 blocked · 2 alert", WidgetModel.runSummary(d))
        assertEquals(d, WidgetModel.decode(WidgetModel.encode(d)))
        assertNull(WidgetModel.runSummary(WidgetModel.from(listOf(ThreadInfo("project:a", run = RunInfo("running", "", 1.0))), null, null, 0)))   // all running: no line
        assertNull(WidgetModel.runSummary(WidgetModel.decode("""{"paired":true}""")))                          // a saved widget from before
    }
}
