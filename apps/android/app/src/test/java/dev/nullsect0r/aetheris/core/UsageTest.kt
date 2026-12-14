// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.demo.DemoBackend
import dev.nullsect0r.aetheris.net.ApiError
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.UsageInfo
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale

class UsageTest {
    private val on = UsageInfo(enabled = true, known = true, used = 42.4, budget = 51.0, level = "yellow")

    @Test fun percentAndLevelWords() {
        assertEquals("42%", Usage.percent(on))
        assertEquals("—%", Usage.percent(on.copy(known = false)))
        assertEquals("—%", Usage.percent(on.copy(used = null)))
        assertEquals("On pace", Usage.levelWord("green"))
        assertEquals("A little ahead", Usage.levelWord("yellow"))
        assertEquals("Ahead of pace", Usage.levelWord("orange"))
        assertEquals("Over pace", Usage.levelWord("red"))
        assertEquals("On pace", Usage.levelWord("mauve"))
        assertEquals(0.51f, Usage.fraction(51.0), 0.0001f)
        assertEquals(1f, Usage.fraction(130.0), 0f)
        assertEquals(0f, Usage.fraction(null), 0f)
        assertEquals("Up to 1 agent at once", Usage.agents(1))
        assertEquals("Up to 3 agents at once", Usage.agents(3))
    }

    @Test fun usageComesFromTheMainThreadWhenEnabled() {
        assertNull(Usage.of(listOf(ThreadInfo("main", "main"))))
        assertNull(Usage.of(listOf(ThreadInfo("main", "main", usage = on.copy(enabled = false)))))
        assertEquals(on, Usage.of(listOf(ThreadInfo("project:a"), ThreadInfo("main", "main", usage = on))))
        // An older server's thread without the field parses to null.
        val t = Event.json.decodeFromString(ThreadInfo.serializer(), """{"id":"main","kind":"main"}""")
        assertNull(t.usage)
        val u = Event.json.decodeFromString(ThreadInfo.serializer(),
            """{"id":"main","usage":{"enabled":true,"known":true,"level":"red","used":91.5,"budget":60,"resets_at":1765695600,"max_running":1,"priority_projects":["lapboard"],"priority_chosen":true,"overrides":{"infra":1765700000},"queue":[{"kind":"start","project":"infra","why":"budget red","at":1}],"new_field":1}}""").usage!!
        assertEquals("red", u.level); assertEquals(1, u.maxRunning); assertEquals(listOf("lapboard"), u.priorityProjects)
        assertEquals(1765700000.0, u.overrides["infra"]!!, 0.0); assertEquals("budget red", u.queue.single().why)
    }

    @Test fun resetsInTheLocalZone() {
        val z = ZoneId.of("America/Chicago")
        val t = ZonedDateTime.of(2026, 12, 20, 7, 0, 0, 0, z).toEpochSecond().toDouble()
        assertEquals("Resets Sun 7:00 AM", Usage.resets(t, z, Locale.US))
        assertEquals("Resets Sun 1:00 PM", Usage.resets(t, ZoneId.of("UTC"), Locale.US))
        assertNull(Usage.resets(null, z, Locale.US))
        assertEquals("until 9:00 AM", Usage.until(t + 7200, t, z, Locale.US))
        assertEquals("until Mon 7:00 AM", Usage.until(t + 86400, t, z, Locale.US))
    }

    @Test fun parsePercent() {
        assertEquals(58.0, Usage.parsePercent(" 58 %")!!, 0.0)
        assertEquals(0.0, Usage.parsePercent("0")!!, 0.0)
        assertNull(Usage.parsePercent("101"))
        assertNull(Usage.parsePercent("-1"))
        assertNull(Usage.parsePercent("lots"))
    }

    @Test fun priorityReorder() {
        val o = listOf("a", "b", "c")
        assertEquals(listOf("b", "a", "c"), Usage.moveUp(o, "b"))
        assertEquals(o, Usage.moveUp(o, "a"))
        assertEquals(listOf("a", "c", "b"), Usage.moveDown(o, "b"))
        assertEquals(o, Usage.moveDown(o, "c"))
        assertEquals(o, Usage.moveDown(o, "x"))
        assertEquals(listOf("a", "c"), Usage.toggle(o, "b"))
        assertEquals(listOf("a", "b", "c", "d"), Usage.toggle(o, "d"))
        assertEquals("lapboard", Usage.key("project:lapboard"))
        assertNull(Usage.key("main"))
    }

    @Test fun pickerRows() {
        val threads = listOf(
            ThreadInfo("main", "main"),
            ThreadInfo("project:old", title = "old", archived = true),
            ThreadInfo("project:a", title = "alpha"),
            ThreadInfo("project:b", title = "beta"),
        )
        val rows = Usage.rows(listOf("b", "gone"), threads)
        assertEquals(listOf("b", "gone", "a", "old"), rows.map { it.key })
        assertEquals(listOf(true, true, false, false), rows.map { it.checked })
        assertEquals("beta", rows[0].title)
        assertTrue(rows.last().archived)
    }

    @Test fun demoUsage() {
        DemoBackend.reset()
        val u = Usage.of(DemoBackend.threads())!!
        assertEquals("yellow", u.level); assertEquals(58.0, u.used!!, 0.0); assertEquals(3, u.maxRunning)
        assertEquals(1, u.queued); assertFalse(u.priorityChosen)
        assertTrue(Usage.resets(u.resetsAt)!!.startsWith("Resets Sun"))

        val set = DemoBackend.usage(buildJsonObject { put("action", "set"); put("percent", 90) })
        assertEquals("red", set.level); assertEquals(1, set.maxRunning); assertEquals("owner", set.source)
        val p = DemoBackend.usage(buildJsonObject { put("action", "priorities"); put("projects", JsonArray(listOf(JsonPrimitive("infra"), JsonPrimitive("lapboard")))) })
        assertEquals(listOf("infra", "lapboard"), p.priorityProjects); assertTrue(p.priorityChosen)
        assertTrue(DemoBackend.usage(buildJsonObject { put("action", "priorities"); put("projects", JsonArray(emptyList())) }).priorityChosen)
        assertTrue("infra" in DemoBackend.usage(buildJsonObject { put("action", "override"); put("project", "infra"); put("hours", 2) }).overrides)
        assertTrue(DemoBackend.usage(buildJsonObject { put("action", "clear-override"); put("project", "infra") }).overrides.isEmpty())
        assertEquals(0, DemoBackend.usage(buildJsonObject { put("action", "clear-queue") }).queued)
        assertEquals(0, Usage.of(DemoBackend.threads())!!.queued)
        for (bad in listOf(buildJsonObject { put("action", "set"); put("percent", 120) }, buildJsonObject { put("action", "nope") },
            buildJsonObject { put("action", "override"); put("project", "nowhere") })) {
            try { DemoBackend.usage(bad); fail("422 expected for $bad") } catch (e: ApiError) { assertEquals(422, e.code) }
        }
        DemoBackend.reset()
    }
}
