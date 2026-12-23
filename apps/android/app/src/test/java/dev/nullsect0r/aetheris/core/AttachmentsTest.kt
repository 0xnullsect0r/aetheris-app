// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.demo.DemoBackend
import dev.nullsect0r.aetheris.demo.DemoScript
import dev.nullsect0r.aetheris.net.Api
import dev.nullsect0r.aetheris.net.ApiError
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.ThreadLists
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonObject
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

private val A1 = """{"id":"att_1","name":"screen.png","mime":"image/png","size":123,"width":1080,"height":2400}"""

class AttachmentParsingTest {
    @Test fun messageAttachmentsParse() {
        val e = ev(1, "message", """{"role":"assistant","text":"","source":"worker","attachments":[$A1,{"id":"att_2","width":null},"att_3",{"name":"no id"}]}""")
        val list = e.attachments()
        assertEquals(listOf("att_1", "att_2"), list.map { it.id })
        assertEquals(Attachment("att_1", "screen.png", "image/png", 123, 1080, 2400), list[0])
        assertEquals(0.45f, list[0].aspect!!, 0.001f)
        assertNull(list[1].width)
        assertNull(list[1].aspect)
        val m = Timeline.build(listOf(e)).single() as MessageItem
        assertEquals(2, m.attachments.size)
    }

    @Test fun toolResultAttachmentsReachTheTimeline() {
        val turn = Timeline.build(listOf(
            ev(1, "turn_start", """{"actor":"w1"}""", "t"),
            ev(2, "tool_call", """{"call_id":"r","name":"Read","kind":"tool","summary":"shot.png","input":{}}""", "t"),
            ev(3, "tool_result", """{"call_id":"r","output":"[image]","attachments":[$A1]}""", "t"),
        )).single() as TurnItem
        assertEquals("att_1", turn.toolSteps.single().result!!.attachments.single().id)
    }

    @Test fun pendingSendKeepsItsImagesUntilTheEcho() {
        val s = ThreadStore("main")
        val a = Attachment("att_1")
        s.addPending("", "c-1", 1.0, listOf(a))
        assertEquals(listOf(a), (s.timeline.single() as MessageItem).attachments)
        s.apply(ev(5, "message", """{"role":"user","text":"","client_id":"c-1","attachments":[$A1]}"""))
        val m = s.timeline.single() as MessageItem
        assertTrue(!m.pending)
        assertEquals(1080, m.attachments.single().width)
    }

    @Test fun imageHeaders() {
        val png = byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte(), 13, 10, 26, 10,
            0, 0, 0, 13, 'I'.code.toByte(), 'H'.code.toByte(), 'D'.code.toByte(), 'R'.code.toByte(), 0, 0, 4, 56, 0, 0, 9, 96)
        assertEquals("image/png", ImageInfo.sniff(png))
        assertEquals(1080 to 2400, ImageInfo.size(png))
        val gif = "GIF89a".toByteArray() + byteArrayOf(0x40, 0x01, 0xF0.toByte(), 0x00)
        assertEquals(320 to 240, ImageInfo.size(gif))
        // JPEG: SOI, an APP0 segment, then SOF0 with height 600, width 800
        val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 0, 4, 0, 0,
            0xFF.toByte(), 0xC0.toByte(), 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 3, 1, 0x22, 0)
        assertEquals("image/jpeg", ImageInfo.sniff(jpeg))
        assertEquals(800 to 600, ImageInfo.size(jpeg))
        val webp = "RIFF".toByteArray() + ByteArray(4) + "WEBPVP8X".toByteArray() + ByteArray(8) + byteArrayOf(0x1F, 0x03, 0, 0x57, 0x02, 0)
        assertEquals(800 to 600, ImageInfo.size(webp))
        assertNull(ImageInfo.sniff("hello world!".toByteArray()))
    }

    @Test fun uploadRules() {
        assertEquals("image/png", Uploads.mime("image/png", ByteArray(0)))
        assertEquals("image/gif", Uploads.mime("image/heic", "GIF89a....".toByteArray()))
        assertNull(Uploads.mime("image/heic", ByteArray(12)))
        assertTrue(Uploads.needsShrink(10L * 1024 * 1024 + 1))
        assertTrue(!Uploads.needsShrink(10L * 1024 * 1024))
        assertEquals("Bildschirmfoto_2026-12-13_um_09.12.png", Uploads.headerFilename("/sdcard/Bildschirmfoto 2026-12-13 um 09.12.png"))
        assertEquals("caf_.jpg", Uploads.headerFilename("café.jpg"))
        assertEquals("image", Uploads.headerFilename(null))
        assertEquals("image", Uploads.headerFilename("日本"))
        assertEquals("image-3.jpg", Uploads.defaultName("image/jpeg", 3))
    }
}

class AttachmentRequestTest {
    private val api = Api("https://aetheris.example.com", "adv_tok")

    @Test fun uploadRequest() {
        val bytes = ByteArray(1234) { it.toByte() }
        val r = api.uploadRequest(bytes, "image/png", "my screen shot.png")
        assertEquals("POST", r.method)
        assertEquals("https://aetheris.example.com/api/a/attachments", r.url.toString())
        assertEquals("Bearer adv_tok", r.header("authorization"))
        assertEquals("my_screen_shot.png", r.header("x-filename"))
        assertEquals("image/png", r.body!!.contentType().toString())
        assertEquals(1234L, r.body!!.contentLength())
    }

    @Test fun sendRequestCarriesAttachmentIds() {
        val r = api.sendRequest("project:lapboard", "", "c-1", "worker", listOf("att_1", "att_2"))
        assertEquals("https://aetheris.example.com/api/a/threads/project:lapboard/messages", r.url.toString())
        val body = Event.json.parseToJsonElement(Buffer().also { r.body!!.writeTo(it) }.readUtf8()).jsonObject
        assertEquals(listOf("\"att_1\"", "\"att_2\""), (body["attachments"] as JsonArray).map { it.toString() })
        assertEquals("\"\"", body["text"].toString())
        val plain = api.sendRequest("main", "hi", "c-2", null, emptyList())
        val pb = Event.json.parseToJsonElement(Buffer().also { plain.body!!.writeTo(it) }.readUtf8()).jsonObject
        assertTrue("no attachments key without images", "attachments" !in pb)
        assertTrue("no surface from a client without one (the watch)", "surface" !in pb)
    }

    @Test fun everyPhoneSendPathUsesTheTaggedClient() {
        // Messages leave the phone app only through Repo.api() (Api with surface "mobile-app"): new messages, Retry,
        // Resend, "Ask Aetheris", notification replies, dictated text (it goes through the composer). The voice
        // assistant sends through Repo.voiceApi() (surface "voice-assistant", with the locked flag).
        val src = java.io.File("src/main/java").walkTopDown().filter { it.extension == "kt" }.toList()
        val sends = src.flatMap { f -> f.readLines().mapIndexedNotNull { i, l -> if (Regex("""\.send\(""").containsMatchIn(l) && !l.contains("Repo.send(") && !l.contains("clips.send(") /* SpeechOut's audio queue */) "${f.name}:${i + 1}: ${l.trim()}" else null } }
        assertTrue("found the send call sites", sends.isNotEmpty())
        sends.forEach { assertTrue("sends through the tagged client: $it", it.contains("api().send(") || it.contains("voiceApi(") || it.contains("voice.send(")) }
        assertTrue(src.first { it.name == "Repo.kt" }.readText().contains("Api(prefs.instanceUrl, prefs.token, VOICE_SURFACE, locked)"))
        val repo = src.first { it.name == "Repo.kt" }.readText()
        assertTrue(repo.contains("Api(prefs.instanceUrl, prefs.token, SURFACE)"))
        assertTrue("no untagged Api client sends messages", src.none { f -> Regex("""Api\(prefs\.instanceUrl, prefs\.token\)\.send""").containsMatchIn(f.readText()) })
    }

    @Test fun thePhoneAppTagsItsMessagesMobileApp() {
        val phone = dev.nullsect0r.aetheris.net.Api("https://aetheris.example.com", "adv_tok", "mobile-app")
        val r = phone.sendRequest("main", "hi", "c-3", null, emptyList())
        val body = Event.json.parseToJsonElement(Buffer().also { r.body!!.writeTo(it) }.readUtf8()).jsonObject
        assertEquals("\"mobile-app\"", body["surface"].toString())
        assertEquals("mobile-app", dev.nullsect0r.aetheris.data.Repo.SURFACE)
    }

    @Test fun theVoiceAssistantTagsItsMessagesAndSaysIfLocked() {
        val voice = dev.nullsect0r.aetheris.net.Api("https://aetheris.example.com", "adv_tok", "voice-assistant", true)
        val body = Event.json.parseToJsonElement(Buffer().also { voice.sendRequest("main", "hi", "c-4", null, emptyList()).body!!.writeTo(it) }.readUtf8()).jsonObject
        assertEquals("\"voice-assistant\"", body["surface"].toString())
        assertEquals("true", body["locked"].toString())
        assertEquals("voice-assistant", dev.nullsect0r.aetheris.data.Repo.VOICE_SURFACE)
        val phone = dev.nullsect0r.aetheris.net.Api("https://aetheris.example.com", "adv_tok", "mobile-app")
        val pb = Event.json.parseToJsonElement(Buffer().also { phone.sendRequest("main", "hi", "c-5", null, emptyList()).body!!.writeTo(it) }.readUtf8()).jsonObject
        assertTrue("no locked flag outside the assistant", "locked" !in pb)
    }
}

class ArchivedFilterTest {
    @Test fun archivedProjectsLeaveTheMainList() {
        val all = listOf(
            ThreadInfo("main", "main", "Aetheris"),
            ThreadInfo("project:a", title = "a", project = "a"),
            ThreadInfo("project:old", title = "old", project = "old", state = "done", archived = true),
            ThreadInfo("project:b", title = "b", project = "b", state = "waiting"),
        )
        val s = ThreadLists.split(all)
        assertEquals("main", s.main!!.id)
        assertEquals(listOf("project:a", "project:b"), s.projects.map { it.id })
        assertEquals(listOf("project:old"), s.archived.map { it.id })
        assertEquals("archived", s.archived.single().chipState)
    }

    @Test fun parsesStateAndArchivedFromJson() {
        val t = Event.json.decodeFromString(ThreadInfo.serializer(), """{"id":"project:x","kind":"project","title":"x","state":"done","archived":true}""")
        assertTrue(t.archived)
        assertEquals("done", t.state)
        assertTrue(!Event.json.decodeFromString(ThreadInfo.serializer(), """{"id":"project:y"}""").archived)
    }
}

class DemoImagesAndArchiveTest {
    @org.junit.Before fun start() = DemoBackend.reset()
    @org.junit.After fun end() = DemoBackend.reset()

    @Test fun imagesTurnReadsThemFirst() {
        val img = Attachment("att_9", "shot.png", "image/png", 10, 100, 200)
        val steps = DemoScript.turn("look", "aetheris", null, null, "t", listOf("c0", "c1", "c2", "c3"), listOf(img))
        val first = steps.first { it.kind == "tool_result" }
        assertEquals("att_9", (first.data["attachments"] as JsonArray).single().jsonObject["id"].toString().trim('"'))
        assertEquals(3, steps.last { it.kind == "turn_end" }.data["tool_calls"].toString().toInt())
        assertTrue(steps.last { it.kind == "message" }.data["text"].toString().contains("Got the screenshot"))
    }

    @Test fun uploadThenSendWithImagesOnly() {
        val png = byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte(), 13, 10, 26, 10,
            0, 0, 0, 13, 'I'.code.toByte(), 'H'.code.toByte(), 'D'.code.toByte(), 'R'.code.toByte(), 0, 0, 0, 10, 0, 0, 0, 20)
        val a = DemoBackend.uploadAttachment(png, "image/png", "x.png")
        assertEquals(10 to 20, a.width to a.height)
        assertEquals(png.toList(), DemoBackend.attachment(a.id).first.toList())
        val r = DemoBackend.send("main", "", "c-1", null, listOf(a.id))
        val echo = DemoBackend.events("main").events.first { it.id == r.eventId }
        assertEquals(a, echo.attachments().single())
        try { DemoBackend.uploadAttachment(png, "image/heic", "x"); fail() } catch (e: ApiError) { assertEquals(415, e.code) }
        try { DemoBackend.send("main", "", "c-2", null, emptyList()); fail() } catch (e: ApiError) { assertEquals(422, e.code) }
    }

    @Test fun archiveAndRestore() {
        assertTrue(DemoBackend.threads().first { it.id == "project:old-site" }.archived)
        assertEquals("project:old-site", DemoBackend.threads().last().id) // archived after the others
        DemoBackend.control("project:lapboard", "archive")
        assertTrue(DemoBackend.threads().first { it.id == "project:lapboard" }.archived)
        try { DemoBackend.control("project:lapboard", "archive"); fail() } catch (e: ApiError) { assertEquals(409, e.code) }
        DemoBackend.control("project:lapboard", "unarchive")
        assertTrue(!DemoBackend.threads().first { it.id == "project:lapboard" }.archived)
    }
}
