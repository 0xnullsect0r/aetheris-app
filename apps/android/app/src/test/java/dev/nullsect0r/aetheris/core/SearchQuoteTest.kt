// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.LastInfo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.WorkerInfo
import dev.nullsect0r.aetheris.ui.chat.TableLayout
import dev.nullsect0r.aetheris.widget.WidgetModel
import dev.nullsect0r.aetheris.widget.WidgetQuestion
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun msg(id: Long, role: String, text: String, source: String = if (role == "user") "app" else "aetheris") =
    Event.parse("""{"id":$id,"ts":${100.0 + id},"thread":"main","kind":"message","data":{"role":"$role","text":${Event.json.encodeToString(kotlinx.serialization.json.JsonPrimitive(text))},"source":"$source"}}""")!!

class SearchFilterTest {
    private val items = Timeline.build(listOf(
        msg(1, "user", "Is the Café build green?"),
        msg(2, "assistant", "The **cafe** build passed. Tests: 42 green."),
        msg(3, "system", "worker events: cafe", "events"),
        msg(4, "assistant", "Nothing else to report."),
    ))

    @Test fun filtersLoadedMessagesIgnoringCaseAndAccents() {
        val hits = ThreadSearch.filter(items, "  CAFE ")
        assertEquals(listOf("Is the Café build green?", "The **cafe** build passed. Tests: 42 green."), hits.map { it.text })
        // System input (worker events) isn't a message the owner reads: left out.
        assertTrue(hits.none { it.role == "system" })
        assertEquals(emptyList<MessageItem>(), ThreadSearch.filter(items, "   "))
        assertEquals(emptyList<MessageItem>(), ThreadSearch.filter(items, "deploy"))
        assertEquals(2, ThreadSearch.count(hits, "cafe"))
        assertEquals(2, ThreadSearch.count(ThreadSearch.filter(items, "green"), "green"))
    }

    @Test fun rangesPointIntoTheOriginalText() {
        val t = "Café, cafe and CAFÉ"
        val r = TextSearch.ranges(t, "cafe")
        assertEquals(listOf(0..3, 6..9, 15..18), r)
        assertEquals(listOf("Café", "cafe", "CAFÉ"), r.map { t.substring(it) })
        // Runs of spaces in the query fold to one.
        assertEquals(listOf(4..15), TextSearch.ranges("the build passed", "build   passed"))
        assertTrue(TextSearch.ranges("anything", "").isEmpty())
    }

    @Test fun snippetAroundTheMatch() {
        val long = "Lorem ipsum dolor sit amet, ".repeat(10) + "the deploy failed on step three" + ", consectetur adipiscing".repeat(10)
        val s = TextSearch.snippet(long, "deploy", 30)
        assertTrue(s, s.startsWith("…") && s.endsWith("…"))
        assertTrue(s.contains("the deploy failed"))
        assertTrue(s.length < 100)
        assertEquals("short text", TextSearch.snippet("short text", "nope"))
        assertEquals("The cafe build passed.", TextSearch.plain("The **cafe** build `passed`."))
        assertEquals("see the docs", TextSearch.plain("see [the docs](https://x.y)"))
    }

    private fun t(id: String, title: String, pending: Int = 0, archived: Boolean = false, cwd: String? = null, ts: Double = 0.0) =
        ThreadInfo(id, if (id == "main") "main" else "project", title, project = title.lowercase(), cwd = cwd, pendingQuestions = pending, archived = archived, last = LastInfo(ts))

    @Test fun quickSwitcherRanking() {
        val all = listOf(
            t("main", ""), t("project:lapboard", "lapboard", ts = 5.0), t("project:aetheris-app", "aetheris-app", pending = 1),
            t("project:route-planner", "route-planner", archived = true), t("project:web", "web", cwd = "~/Projects/lap-site"),
        )
        // Empty: main first, then waiting on you, archived last.
        assertEquals(listOf("main", "project:aetheris-app", "project:lapboard", "project:web", "project:route-planner"), QuickSwitch.filter(all, "").map { it.id })
        // Prefix of the title beats a match in the folder.
        assertEquals(listOf("project:lapboard", "project:web"), QuickSwitch.filter(all, "lap").map { it.id })
        // A word inside the title.
        assertEquals(listOf("project:route-planner"), QuickSwitch.filter(all, "plan").map { it.id })
        assertEquals(listOf("project:aetheris-app", "main").toSet(), QuickSwitch.filter(all, "aeth").map { it.id }.toSet())
        assertEquals("project:aetheris-app", QuickSwitch.filter(all, "aetheris-").first().id)
        assertTrue(QuickSwitch.filter(all, "zzz").isEmpty())
        assertEquals("Aetheris", QuickSwitch.title(all[0]))
    }
}

class QuoteTest {
    @Test fun quotesTheFirstLine() {
        assertEquals("Here's where things stand:", Quotes.firstLine("Here's where things stand:\n\n- **lapboard** idle"))
        assertEquals("Overnight", Quotes.firstLine("## Overnight\n\nAll good."))
        assertEquals("lapboard shipped v0.18", Quotes.firstLine("- **lapboard** shipped `v0.18`\n- more"))
        assertEquals("ls -la", Quotes.firstLine("```sh\n\nls -la\n```"))
        assertEquals("", Quotes.firstLine("   \n\n"))
        val long = Quotes.firstLine("x".repeat(300), max = 50)
        assertEquals(50, long.length)
        assertTrue(long.endsWith("…"))
    }

    @Test fun buildsAReply() {
        assertEquals("> Ship it today?\n\nYes, after the tests", Quotes.build("Ship it today?\nDetails below.", "  Yes, after the tests "))
        assertEquals("> Ship it today?\n\n", Quotes.prefix("Ship it today?"))
        assertEquals("No quote", Quotes.build("", "No quote"))
        assertEquals("Reply to “Ship it today?”", Quotes.prompt("Ship it today?"))
        assertEquals("Your reply", Quotes.prompt(""))
        assertEquals("Ship it today?" to "Yes", Quotes.split(Quotes.build("Ship it today?", "Yes")))
        assertEquals(null to "No quote here", Quotes.split("No quote here"))
        assertEquals("a\nb" to "", Quotes.split("> a\n> b"))
        assertTrue(Quotes.prompt("a".repeat(100)).length <= 52)
    }
}

class TableAndWidgetTest {
    @Test fun tableColumnsFitTheirContent() {
        val rows = listOf(listOf("Name", "Tests", "Note"), listOf("lapboard", "142", "all green, shipped v0.18.0 to production"), listOf("web", "9", ""))
        val w = TableLayout.widths(rows)
        assertEquals(3, w.size)
        assertTrue(w[0] in 56..260 && w[1] < 70 && w[2] == 260)
        assertTrue(w[0] > w[1])
        assertEquals(listOf(false, true, false), TableLayout.numeric(rows.drop(1), 3))
        assertEquals(listOf(true), TableLayout.numeric(listOf(listOf("12%"), listOf("$4.50"), listOf("")), 1))
    }

    private fun th(id: String, pending: Int = 0, running: Boolean = false, archived: Boolean = false, ts: Double = 0.0, ev: Long = 0) =
        ThreadInfo(id, title = id.removePrefix("project:"), pendingQuestions = pending, archived = archived, worker = WorkerInfo(state = if (running) "running" else "idle"), last = LastInfo(ts, eventId = ev))

    @Test fun widgetNumbers() {
        val threads = listOf(th("main", pending = 1), th("project:a", pending = 1, running = true, ts = 10.0, ev = 7), th("project:b", running = true), th("project:c", pending = 2, archived = true, running = true))
        // The project's copy of a question, not main's; archived ones don't count.
        assertEquals("project:a", WidgetModel.asking(threads)!!.id)
        assertEquals("project:a#1#7", WidgetModel.stamp(threads[1]))
        val d = WidgetModel.from(threads, WidgetQuestion("project:a", "a", "Ship?"), "s", 1L)
        assertEquals(2, d.questions)
        assertEquals(listOf("a", "b"), d.running)
        assertEquals("2 questions", WidgetModel.questions(d))
        assertEquals("2 running · a, b", WidgetModel.running(d))
        assertEquals("2 running", WidgetModel.running(d, names = false))
        assertEquals(d, WidgetModel.decode(WidgetModel.encode(d)))
        assertFalse(WidgetModel.decode("garbage").paired)
        val quiet = WidgetModel.from(listOf(th("main")), WidgetQuestion("x", "x", "stale"), null, 1L)
        assertNull("no question waiting: none shown", quiet.newest)
        assertEquals("No questions", WidgetModel.questions(quiet))
        assertEquals("Nothing running", WidgetModel.running(quiet))
        // Running is the one project status (core/ProjectStatus): between turns counts; background work without a
        // run state, or an unknown worker state, is an alert and does not.
        val bg = listOf(
            ThreadInfo("project:ci", title = "ci", worker = WorkerInfo(state = "background"), run = dev.nullsect0r.aetheris.net.RunInfo("running", "", 1.0)),
            ThreadInfo("project:bg", title = "bg", worker = WorkerInfo(state = "background")),
            ThreadInfo("project:new", title = "new", worker = WorkerInfo(state = "from-the-future")),
        )
        assertEquals(listOf("ci"), WidgetModel.from(bg, null, null, 1L).running)
    }
}
