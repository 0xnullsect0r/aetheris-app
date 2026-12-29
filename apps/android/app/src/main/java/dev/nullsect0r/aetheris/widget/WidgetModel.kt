// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.widget

import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.Item
import dev.nullsect0r.aetheris.core.QuestionItem
import dev.nullsect0r.aetheris.core.Quotes
import dev.nullsect0r.aetheris.core.ProjectStatus
import dev.nullsect0r.aetheris.net.ThreadInfo
import kotlinx.serialization.Serializable

/** The newest open question: its thread (tap opens it), its project and its first line. */
@Serializable
data class WidgetQuestion(val thread: String, val project: String, val text: String)

/** What the home-screen widget shows, saved as JSON so it draws without the network. */
@Serializable
data class WidgetData(
    val paired: Boolean = false,
    val questions: Int = 0,
    val running: List<String> = emptyList(),
    val newest: WidgetQuestion? = null,
    val updatedAt: Long = 0,
    /** Which thread state [newest] was read for ("<thread>#<pending>#<last event>"): re-read only when it changes. */
    val newestFor: String? = null,
    /** How many live projects are blocked or in alert (core/ProjectStatus: "blocked", "alert"); running ones are [running]. */
    val runs: Map<String, Int> = emptyMap(),
)

/** The widget's numbers and words (pure, unit-tested). */
object WidgetModel {
    /** The thread to read the newest question from: a project waiting on the owner, most recently active first. */
    fun asking(threads: List<ThreadInfo>): ThreadInfo? =
        threads.filter { it.pendingQuestions > 0 && !it.archived }
            .sortedWith(compareBy<ThreadInfo> { it.isMain }.thenByDescending { it.last?.ts ?: 0.0 })
            .firstOrNull()

    /** A stamp of [t]'s state: when it changes, the newest question may have. */
    fun stamp(t: ThreadInfo) = "${t.id}#${t.pendingQuestions}#${t.last?.eventId ?: 0}"

    /** The newest unanswered question among a thread's items. */
    fun newest(thread: ThreadInfo, items: List<Item>): WidgetQuestion? =
        items.filterIsInstance<QuestionItem>().filter { !it.answered }.maxByOrNull { it.ts }?.let { q ->
            WidgetQuestion(thread.id, q.project ?: thread.title.ifBlank { thread.id.removePrefix("project:") }, Quotes.firstLine(q.question, 140))
        }

    fun from(threads: List<ThreadInfo>, newest: WidgetQuestion?, newestFor: String?, now: Long): WidgetData {
        val live = threads.filter { !it.archived }
        return WidgetData(
            paired = true,
            questions = live.sumOf { it.pendingQuestions },
            // Running: a project's one status says working, between turns or restarting (core/ProjectStatus); the main
            // thread has no status and counts while its worker is busy.
            running = live.filter { if (it.isMain) it.working else ProjectStatus.of(it).running }.map { it.title.ifBlank { it.project ?: it.id.removePrefix("project:") } },
            newest = newest.takeIf { live.any { it.pendingQuestions > 0 } },
            updatedAt = now,
            newestFor = newestFor,
            runs = live.filter { !it.isMain }.map { ProjectStatus.of(it).kind }
                .mapNotNull { when (it) { ProjectStatus.Kind.AWAITING -> "awaiting approval"; ProjectStatus.Kind.SCHEDULED -> "scheduled"; ProjectStatus.Kind.BLOCKED -> "blocked"; ProjectStatus.Kind.ALERT -> "alert"; else -> null } }
                .groupingBy { it }.eachCount(),
        )
    }

    private val RUN_ORDER = listOf("awaiting approval", "scheduled", "blocked", "alert")

    /** "1 blocked · 2 alert": the projects that aren't running; null when every project runs. */
    fun runSummary(d: WidgetData): String? =
        RUN_ORDER.mapNotNull { s -> d.runs[s]?.takeIf { it > 0 }?.let { "$it $s" } }.joinToString(" · ").ifEmpty { null }

    /** "1 question", "3 questions", "No questions". */
    fun questions(d: WidgetData) = when (d.questions) {
        0 -> "No questions"
        1 -> "1 question"
        else -> "${d.questions} questions"
    }

    /** "2 running · lapboard, aetheris-app", "Nothing running". */
    fun running(d: WidgetData, names: Boolean = true) = when {
        d.running.isEmpty() -> "Nothing running"
        !names -> "${d.running.size} running"
        else -> "${d.running.size} running · " + d.running.take(3).joinToString(", ") + if (d.running.size > 3) " +${d.running.size - 3}" else ""
    }

    fun encode(d: WidgetData): String = Event.json.encodeToString(WidgetData.serializer(), d)
    fun decode(s: String?): WidgetData = s?.let { runCatching { Event.json.decodeFromString(WidgetData.serializer(), it) }.getOrNull() } ?: WidgetData()
}
