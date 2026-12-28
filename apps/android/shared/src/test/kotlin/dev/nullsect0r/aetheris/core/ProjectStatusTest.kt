// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.ThreadInfo
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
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
}
