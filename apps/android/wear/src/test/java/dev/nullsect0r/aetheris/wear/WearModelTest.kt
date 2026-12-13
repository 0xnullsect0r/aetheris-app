// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)

package dev.nullsect0r.aetheris.wear

import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.Timeline
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.WorkerInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun ev(id: Long, kind: String, data: String, turn: String? = null, ts: Double = 100.0 + id) =
    Event.parse("""{"id":$id,"ts":$ts,"thread":"main","kind":"$kind",${turn?.let { "\"turn\":\"$it\"," } ?: ""}"data":$data}""")!!

class WearModelTest {
    @Test fun markdownBecomesPlainText() {
        assertEquals(
            "Overnight\n- lapboard shipped v0.18.0\n- tests pass\n[code]\nSee the status page.",
            WearModel.plain("## Overnight\n\n- **lapboard** shipped `v0.18.0`\n- tests pass\n\n```sh\nls\n```\n\nSee [the status page](https://x.y)."),
        )
    }

    @Test fun bubblesFromTheTimeline() {
        val items = Timeline.build(listOf(
            ev(1, "message", """{"role":"user","text":"Hi","source":"app"}"""),
            ev(2, "message", """{"role":"assistant","text":"**Hello**","source":"aetheris","attachments":[{"id":"a"}]}"""),
            ev(3, "message", """{"role":"user","text":"Brief","source":"aetheris"}"""),
            ev(4, "message", """{"role":"system","text":"events","source":"events"}"""),
        ))
        val b = WearModel.bubbles(items)
        assertEquals(3, b.size)
        assertTrue(b[0].mine)
        assertEquals("Hello", b[1].text)
        assertEquals(1, b[1].images)
        assertEquals("Aetheris → worker", b[2].who)
        assertTrue(!b[2].mine)
    }

    @Test fun calmStatusLine() {
        val running = Timeline.build(listOf(ev(1, "turn_start", """{"actor":"aetheris"}""", "t", ts = 1000.0)))
        assertEquals("Combobulating… 2 s", WearModel.status(running, 1002.0))
        val done = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"aetheris"}""", "t"),
            ev(2, "turn_end", """{"seconds":3,"thinking_seconds":0,"tool_calls":0,"bash_calls":0,"status":"done"}""", "t"),
        ))
        assertNull(WearModel.status(done, 2000.0))
    }

    @Test fun projectsAndTileCounts() {
        val all = listOf(
            ThreadInfo("main", "main", "Aetheris"),
            ThreadInfo("project:a", title = "a", worker = WorkerInfo("w1", state = "running")),
            ThreadInfo("project:b", title = "b", worker = WorkerInfo("w2", state = "idle"), pendingQuestions = 2),
            ThreadInfo("project:old", title = "old", archived = true, worker = WorkerInfo("w3", state = "running"), pendingQuestions = 1),
        )
        assertEquals(listOf("project:b", "project:a"), WearModel.projects(all).map { it.id })
        assertEquals(1 to 2, WearModel.counts(all))
        assertEquals("Running", WearModel.state(all[1]))
    }

    @Test fun pairingMessage() {
        val p = WearModel.parsePairing("""{"url":"https://aetheris.example.com/","name":"Aetheris","token":"adv_x"}""")!!
        assertEquals("https://aetheris.example.com", p.url)
        assertEquals("adv_x", p.token)
        assertNull(WearModel.parsePairing("""{"url":"nope","token":"x"}"""))
        assertNull(WearModel.parsePairing("""{"url":"https://a.b","token":""}"""))
        assertNull(WearModel.parsePairing("garbage"))
    }
}
