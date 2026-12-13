// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.notify.CheckWorker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SseParserTest {
    private fun feed(p: SseParser, text: String): List<SseEvent> = text.split("\n").mapNotNull { p.line(it) }

    @Test fun parsesTheProtocolExample() {
        val p = SseParser()
        val out = feed(p, """
id: 1043
event: tool_result
data: {"id":1043,"kind":"tool_result"}

event: text_delta
data: {"kind":"text_delta"}

: ping
""".trimStart())
        assertEquals(2, out.size)
        assertEquals(SseEvent("1043", "tool_result", """{"id":1043,"kind":"tool_result"}"""), out[0])
        assertEquals("text_delta", out[1].event)
        assertNull(out[1].id)
        // The live event had no id: Last-Event-ID still names the persisted one.
        assertEquals("1043", p.lastEventId)
        assertEquals(1, p.comments)
    }

    @Test fun joinsMultiLineDataAndHandlesCrlf() {
        val p = SseParser()
        assertNull(p.line("data: a\r"))
        assertNull(p.line("data:b"))
        assertNull(p.line("data"))
        val e = p.line("\r")!!
        assertEquals("a\nb\n", e.data)
        assertEquals("message", e.event)
    }

    @Test fun ignoresEventsWithoutDataAndUnknownFields() {
        val p = SseParser()
        assertNull(p.line("event: nothing"))
        assertNull(p.line("retry: 3000"))
        assertNull(p.line(""))
        assertNull(p.line(""))
    }

    @Test fun resumeIdSticksUntilANewOne() {
        val p = SseParser()
        p.resumeFrom("900")
        feed(p, "event: text_delta\ndata: {}\n\n")
        assertEquals("900", p.lastEventId)
        feed(p, "id: 901\ndata: {}\n\n")
        assertEquals("901", p.lastEventId)
    }

    @Test fun resetFrameCarriesItsId() {
        val p = SseParser()
        val e = feed(p, "id: 5000\nevent: reset\ndata: {\"id\":5000,\"ts\":1,\"thread\":\"main\",\"kind\":\"reset\",\"data\":{}}\n\n").single()
        assertEquals("reset", e.event)
        assertEquals("5000", e.id)
        assertEquals(5000L, Event.parse(e.data)!!.id)
        assertEquals("5000", p.lastEventId)
    }

    @Test fun eventJsonParses() {
        val e = Event.parse("""{"id":5,"ts":1.5,"thread":"project:lapboard","kind":"tool_call","turn":"t9","data":{"call_id":"c","name":"Bash","input":{"command":"ls"},"parent":null}}""")!!
        assertEquals(5L, e.id)
        assertEquals("project:lapboard", e.thread)
        assertEquals("t9", e.turn)
        assertNull(e.str("parent"))
        assertEquals("ls", e.obj("input")["command"].toString().trim('"'))
        assertNull(Event.parse("not json"))
    }

    @Test fun backoffDoublesAndCaps() {
        assertEquals(1000L, Backoff.delayMs(0))
        assertEquals(2000L, Backoff.delayMs(1))
        assertEquals(30_000L, Backoff.delayMs(10))
        assertEquals(1200L, Backoff.delayMs(0, 1.0))
    }
}

class InstanceUrlTest {
    @Test fun addsHttpsAndStripsPath() {
        assertEquals("https://aetheris.example.com", InstanceUrl.normalize("aetheris.example.com"))
        assertEquals("https://aetheris.example.com", InstanceUrl.normalize("  https://Aetheris.Example.com/settings?x=1#y "))
        assertEquals("https://aetheris.example.com", InstanceUrl.normalize("aetheris.example.com/"))
        assertEquals("https://aetheris.example.com", InstanceUrl.normalize("HTTPS://aetheris.example.com:443/"))
    }

    @Test fun keepsHttpAndPorts() {
        assertEquals("http://10.0.0.5:3000", InstanceUrl.normalize("http://10.0.0.5:3000/x"))
        assertEquals("https://host.tail.ts.net:8443", InstanceUrl.normalize("host.tail.ts.net:8443"))
        assertEquals("http://localhost:3000", InstanceUrl.normalize("http://localhost:3000"))
        assertTrue(InstanceUrl.insecure("http://10.0.0.5:3000"))
    }

    @Test fun rejectsNonsense() {
        assertNull(InstanceUrl.normalize(""))
        assertNull(InstanceUrl.normalize("   "))
        assertNull(InstanceUrl.normalize("not a url"))
        assertNull(InstanceUrl.normalize("ftp://example.com"))
        assertNull(InstanceUrl.normalize("aetheris"))
        assertNull(InstanceUrl.normalize("https://"))
    }

    @Test fun host() = assertEquals("aetheris.example.com", InstanceUrl.host("https://aetheris.example.com"))
}

class PairLinksTest {
    @Test fun parsesBothFields() {
        val l = PairLinks.parse("aetheris://pair?server=https%3A%2F%2Faetheris.example.com&code=abcd2345")!!
        assertEquals("https://aetheris.example.com", l.server)
        assertEquals("ABCD2345", l.code)
    }

    @Test fun unencodedServerAndOrder() {
        val l = PairLinks.parse("aetheris://pair?code=WXYZ9876&server=https://a.example.org/")!!
        assertEquals("https://a.example.org", l.server)
        assertEquals("WXYZ9876", l.code)
    }

    @Test fun badFieldsComeBackNull() {
        val l = PairLinks.parse("aetheris://pair?server=nope&code=123")!!
        assertNull(l.server)
        assertNull(l.code)
        assertEquals(PairLink(null, "ABCD2345"), PairLinks.parse("aetheris://pair?code=ABCD-2345"))
    }

    @Test fun rejectsOtherLinks() {
        assertNull(PairLinks.parse("https://aetheris.example.com/pair?code=ABCD2345"))
        assertNull(PairLinks.parse("lapboard://pair?code=ABCD2345"))
        assertNull(PairLinks.parse("aetheris://pairing?code=ABCD2345"))
    }

    @Test fun codeCleaning() {
        assertEquals("ABCD2345", PairCode.clean("abcd 2345"))
        assertEquals("ABCD2345", PairCode.clean("ab-cd-23-45-99"))
        assertTrue(PairCode.valid("abcd2345"))
    }
}

class MarkdownTest {
    @Test fun blocks() {
        val b = Markdown.parse("# Title\n\nSome **bold** text\nnext line\n\n- one\n  - two\n1. first\n\n```kotlin\nval x = 1\n```\n> quoted\n\n---\n| a | b |\n|---|---|\n| 1 | 2 |")
        assertEquals(MdHeading(1, "Title"), b[0])
        assertEquals(MdParagraph("Some **bold** text\nnext line"), b[1])
        val list = b[2] as MdList
        assertEquals(listOf(0, 1, 0), list.items.map { it.depth })
        assertEquals("1.", list.items[2].marker)
        assertEquals(MdCode("kotlin", "val x = 1"), b[3])
        assertEquals(MdQuote("quoted"), b[4])
        assertEquals(MdRule, b[5])
        assertEquals(MdTable(listOf("a", "b"), listOf(listOf("1", "2"))), b[6])
    }

    @Test fun unclosedFenceWhileStreaming() {
        val b = Markdown.parse("Here:\n```bash\nls -la")
        assertEquals(MdCode("bash", "ls -la"), b[1])
    }

    @Test fun inlineSpans() {
        val s = Markdown.inline("a **b** *c* `d` [e](https://x.y) ~~f~~ see https://z.com.")
        assertTrue(s.any { it.text == "b" && it.bold })
        assertTrue(s.any { it.text == "c" && it.italic })
        assertTrue(s.any { it.text == "d" && it.code })
        assertTrue(s.any { it.text == "e" && it.link == "https://x.y" })
        assertTrue(s.any { it.text == "f" && it.strike })
        assertTrue(s.any { it.text == "https://z.com" && it.link == "https://z.com" })
        assertEquals("a b c d e f see https://z.com.", s.joinToString("") { it.text })
    }

    @Test fun snakeCaseIsNotItalic() {
        val s = Markdown.inline("call my_func_name now and 2 * 3 * 4")
        assertTrue(s.none { it.italic })
        assertEquals("call my_func_name now and 2 * 3 * 4", s.joinToString("") { it.text })
    }
}

class NotifyPickerTest {
    @Test fun picksOpenQuestionsAndMainReplies() {
        val evs = listOf(
            ev(1, "question", """{"qid":"q1","question":"A?"}""", thread = "project:x"),
            ev(2, "question", """{"qid":"q2","question":"B?"}""", thread = "main"),
            ev(7, "question", """{"qid":"q2","question":"B?"}""", thread = "project:x"),
            ev(3, "question_answered", """{"qid":"q1","answer":"yes","by":"aetheris"}""", thread = "project:x"),
            ev(4, "message", """{"role":"assistant","text":"Done"}"""),
            ev(5, "message", """{"role":"assistant","text":"worker says"}""", thread = "project:x"),
            ev(6, "message", """{"role":"user","text":"mine"}"""),
        )
        val p = CheckWorker.Picker.pick(evs, notifyQuestions = true)
        // Sent to main and the project thread: notified once, opening the project thread.
        assertEquals(listOf("q2"), p.questions.map { it.str("qid") })
        assertEquals("project:x", p.questions.single().thread)
        assertEquals(listOf("Done"), p.replies.map { it.str("text") })
        assertTrue(CheckWorker.Picker.pick(evs, notifyQuestions = false).questions.isEmpty())
    }
}

class GerundsTest {
    @Test fun combobulatingFirst() {
        assertEquals("Combobulating", Gerunds.at(0))
        assertEquals("Combobulating", Gerunds.at(3))
        assertEquals("Pondering", Gerunds.at(4))
        assertEquals("Combobulating", Gerunds.at(4L * Gerunds.words.size))
    }
}

class AppIconsTest {
    @Test fun enablesTheChoiceFirstThenDisablesTheRest() {
        val p = dev.nullsect0r.aetheris.ui.AppIcons.plan(dev.nullsect0r.aetheris.ui.AppIcon.LINE)
        assertEquals(dev.nullsect0r.aetheris.ui.AppIcon.LINE to true, p.first())
        assertEquals(1, p.count { it.second })
        assertEquals(dev.nullsect0r.aetheris.ui.AppIcon.entries.size, p.map { it.first }.toSet().size)
    }

    @Test fun parsesSavedChoiceAndAliasNames() {
        assertEquals(dev.nullsect0r.aetheris.ui.AppIcon.DEFAULT, dev.nullsect0r.aetheris.ui.AppIcon.parse(null))
        assertEquals(dev.nullsect0r.aetheris.ui.AppIcon.DEFAULT, dev.nullsect0r.aetheris.ui.AppIcon.parse("GONE"))
        assertEquals(dev.nullsect0r.aetheris.ui.AppIcon.LINE, dev.nullsect0r.aetheris.ui.AppIcon.parse("LINE"))
        assertEquals("dev.nullsect0r.aetheris.LauncherLine", dev.nullsect0r.aetheris.ui.AppIcon.LINE.className("dev.nullsect0r.aetheris"))
    }
}
