// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.ThreadInfo
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Runs every shared case in spec/project-status-cases.json (the web app runs the same file). */
class ProjectStatusTest {
    private val json = Json { ignoreUnknownKeys = true }

    private fun specFile(): File {
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        while (dir != null) {
            val f = File(dir, "spec/project-status-cases.json")
            if (f.isFile) return f
            dir = dir.parentFile
        }
        error("spec/project-status-cases.json not found above ${System.getProperty("user.dir")}")
    }

    @Test
    fun sharedCases() {
        val cases = json.parseToJsonElement(specFile().readText()).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 20)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val input = o["in"]!!.jsonObject
            // a ThreadInfo needs an id; the rest of the case maps onto the thread model as is
            val t = json.decodeFromJsonElement<ThreadInfo>(JsonObject(input + buildJsonObject { put("id", "project:x") }))
            val s = ProjectStatus.of(t)
            assertEquals(name, o["kind"]!!.jsonPrimitive.content, s.kind.name.lowercase())
            assertEquals(name, o["label"]!!.jsonPrimitive.content, s.label)
            o["detail"]?.let { assertEquals(name, it.jsonPrimitive.content, s.detail) }
        }
    }

    @Test
    fun tones() {
        assertEquals(ProjectStatus.Tone.OK, ProjectStatus.of(false, false, 0, dev.nullsect0r.aetheris.net.WorkerInfo(state = "running"), null).tone)
        assertEquals(ProjectStatus.Tone.DANGER, ProjectStatus.of(false, false, 0, null, null).tone)
        assertEquals(ProjectStatus.Tone.MUTED, ProjectStatus.of(true, false, 0, null, null).tone)
    }

    @Test
    fun reviewingIsKnownAndInfo() {
        val s = ProjectStatus.backend(dev.nullsect0r.aetheris.net.StatusInfo(kind = "reviewing", label = "reviewing", detail = "Checking the work."))!!
        assertEquals(ProjectStatus.Kind.REVIEWING, s.kind)
        assertEquals(ProjectStatus.Tone.INFO, s.tone)
        assertEquals("reviewing", s.label)
    }

    @Test
    fun unknownBackendKindKeepsLabelAndTone() {
        val s = ProjectStatus.backend(dev.nullsect0r.aetheris.net.StatusInfo(kind = "polishing", label = "polishing", detail = "d", tone = "warn"))!!
        assertEquals("polishing", s.label)
        assertEquals(ProjectStatus.Tone.WARN, s.tone)
        val alert = ProjectStatus.backend(dev.nullsect0r.aetheris.net.StatusInfo(kind = "weird", label = "weird", alert = true))!!
        assertEquals(ProjectStatus.Kind.ALERT, alert.kind)
        assertEquals(ProjectStatus.Tone.DANGER, alert.tone)
    }

    @Test
    fun archivedBackendLabelShownAsIs() {
        val t = json.decodeFromString<ThreadInfo>(
            """{"id":"project:a","archived":true,"archive":"later","status":{"kind":"archived","label":"archived · saved for later","detail":"x","tone":"muted"}}""",
        )
        assertEquals("later", t.archive)
        val s = ProjectStatus.of(t)
        assertEquals(ProjectStatus.Kind.ARCHIVED, s.kind)
        assertEquals("archived · saved for later", s.label)
    }
}
