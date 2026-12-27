// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.RunStates
import dev.nullsect0r.aetheris.net.RunInfo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.ThreadList
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

private fun ev(id: Long, kind: String, data: String, thread: String) =
    Event.parse("""{"id":$id,"ts":${100.0 + id},"thread":"$thread","kind":"$kind","data":$data}""")!!

class RunStateChipTest {
    private val list = Event.json.decodeFromString<ThreadList>("""{"threads":[
        {"id":"main","kind":"main","title":"Aetheris","run":{"state":"running","reason":"x","at":1}},
        {"id":"project:lapboard","kind":"project","title":"lapboard","project":"lapboard",
         "run":{"state":"compute","reason":"  The desktop has no headroom. ","at":100}},
        {"id":"project:old","kind":"project","title":"old","project":"old"},
        {"id":"project:odd","kind":"project","title":"odd","project":"odd","run":{"state":"dreaming","reason":"x","at":1}}
    ]}""").threads

    @Test fun chipFromTheThreadList() {
        assertEquals(WearModel.RunChip("no compute", "The desktop has no headroom.", RunStates.Tone.WARN), WearModel.runChip(list[1]))
        assertNull(WearModel.runChip(list[0]))   // only project threads
        assertNull(WearModel.runChip(list[2]))   // older backend: no `run`, nothing shown
        assertNull(WearModel.runChip(list[3]))   // unknown state: never guessed
        assertNull(WearModel.runChip(null))
    }

    @Test fun everyStateHasALabelAndTone() {
        fun chip(state: String) = WearModel.runChip(ThreadInfo(id = "project:p", kind = "project", project = "p", run = RunInfo(state, "", 1.0)))!!
        assertEquals(RunStates.Tone.OK, chip("running").tone)
        assertEquals(RunStates.Tone.INFO, chip("starting").tone)
        assertEquals(RunStates.Tone.WARN, chip("budget").tone)
        assertEquals(RunStates.Tone.IDLE, chip("paused").tone)
        assertEquals(RunStates.Tone.IDLE, chip("held").tone)
        assertEquals(RunStates.Tone.MUTED, chip("archived").tone)
        assertEquals(RunStates.Tone.DANGER, chip("violation").tone)
        assertEquals("violation", chip("violation").label)
        assertEquals("run state paused", WearModel.runWords(chip("paused")))
        assertEquals("run state no compute: The desktop has no headroom.", WearModel.runWords(WearModel.runChip(list[1])!!))
    }

    @Test fun liveRunStateEventUpdatesTheList() {
        val e = ev(901, "run_state", """{"project":"lapboard","state":"running","reason":"Back on the desktop.","at":200}""", "project:lapboard")
        val out = WearModel.withRunEvent(list, e)
        assertEquals(WearModel.RunChip("running", "Back on the desktop.", RunStates.Tone.OK), WearModel.runChip(out[1]))
        assertSame(list[2], out[2])
        // the project with no `run` yet gets one from the event
        val old = WearModel.withRunEvent(out, ev(902, "run_state", """{"state":"held","reason":"Hold.","at":5}""", "project:old"))
        assertEquals("held", WearModel.runChip(old[2])?.label)
        // an older event, an unknown state or another kind leave the list alone
        assertSame(out, WearModel.withRunEvent(out, ev(903, "run_state", """{"project":"lapboard","state":"paused","reason":"","at":150}""", "project:lapboard")))
        assertSame(out, WearModel.withRunEvent(out, ev(904, "run_state", """{"project":"lapboard","state":"nope","at":300}""", "project:lapboard")))
        assertSame(out, WearModel.withRunEvent(out, ev(905, "message", """{"role":"user","text":"hi"}""", "project:lapboard")))
    }
}
