// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)

package dev.nullsect0r.aetheris.wear

import dev.nullsect0r.aetheris.core.Gerunds
import dev.nullsect0r.aetheris.core.Item
import dev.nullsect0r.aetheris.core.Markdown
import dev.nullsect0r.aetheris.core.MdCode
import dev.nullsect0r.aetheris.core.MdHeading
import dev.nullsect0r.aetheris.core.MdList
import dev.nullsect0r.aetheris.core.MdParagraph
import dev.nullsect0r.aetheris.core.MdQuote
import dev.nullsect0r.aetheris.core.MdRule
import dev.nullsect0r.aetheris.core.MdTable
import dev.nullsect0r.aetheris.core.MessageItem
import dev.nullsect0r.aetheris.core.QuestionItem
import dev.nullsect0r.aetheris.core.TurnItem
import dev.nullsect0r.aetheris.core.TurnSummary
import dev.nullsect0r.aetheris.net.ThreadInfo

/** What the watch shows, from the shared models. Pure, unit-tested. */
object WearModel {
    /** Quick replies under the mic. */
    val QUICK = listOf("Yes", "No", "Go ahead", "Status?", "Thanks")

    /** Markdown → plain text for a small screen: code blocks become "[code]", lists keep a dash. */
    fun plain(md: String): String = Markdown.parse(md).joinToString("\n") { b ->
        when (b) {
            is MdHeading -> inline(b.text)
            is MdParagraph -> inline(b.text)
            is MdCode -> "[code]"
            is MdList -> b.items.joinToString("\n") { "- " + inline(it.text) }
            is MdQuote -> inline(b.text)
            MdRule -> ""
            is MdTable -> "[table]"
        }
    }.replace(Regex("\n{3,}"), "\n\n").trim()

    private fun inline(s: String) = Markdown.inline(s).joinToString("") { it.text }

    /** A message as one bubble: who, text, and an image count when it has images. */
    data class Bubble(val key: String, val mine: Boolean, val who: String?, val text: String, val images: Int)

    /** The last [n] messages of a thread as bubbles (oldest first). */
    fun bubbles(items: List<Item>, n: Int = 20): List<Bubble> = items.filterIsInstance<MessageItem>()
        .filter { it.role != "system" }
        .takeLast(n)
        .map { m ->
            val who = when {
                m.role == "user" && m.source == "aetheris" -> "Aetheris → worker"
                m.role == "user" -> null
                m.source == "worker" -> "Worker"
                else -> null
            }
            Bubble(m.key, m.role == "user" && m.source != "aetheris", who, plain(m.text), m.attachments.size)
        }

    /** The calm status line of the running turn ("Pondering… 12 s"), or null when nothing runs. */
    fun status(items: List<Item>, nowS: Double): String? {
        val t = items.filterIsInstance<TurnItem>().lastOrNull { it.running } ?: return null
        val elapsed = (nowS - t.ts).toLong().coerceAtLeast(0)
        return "${Gerunds.at(elapsed)}… ${TurnSummary.duration(elapsed.toDouble())}"
    }

    /** Unanswered questions in a thread, newest first. */
    fun openQuestions(items: List<Item>): List<QuestionItem> = items.filterIsInstance<QuestionItem>().filter { !it.answered }.reversed()

    /** Projects for the list: archived ones left out, those waiting on the owner first. */
    fun projects(all: List<ThreadInfo>): List<ThreadInfo> =
        all.filter { !it.isMain && !it.archived }.sortedByDescending { it.pendingQuestions > 0 }

    /** The tile's two numbers. */
    fun counts(all: List<ThreadInfo>): Pair<Int, Int> =
        all.count { it.worker?.state == "running" && !it.archived } to all.filter { !it.archived }.sumOf { it.pendingQuestions }

    /** Words for a state chip. */
    fun state(t: ThreadInfo): String? = when (t.chipState) {
        null -> null
        "running" -> "Running"
        "idle" -> "Idle"
        "paused" -> "Paused"
        "suspended" -> "Asleep"
        "exited", "stopped" -> "Stopped"
        else -> t.chipState!!.replaceFirstChar { it.uppercase() }
    }

    /** The pairing message from the phone: {"url","name","token"}. */
    data class Pairing(val url: String, val name: String, val token: String)

    fun parsePairing(json: String): Pairing? = runCatching {
        val o = dev.nullsect0r.aetheris.core.Event.json.parseToJsonElement(json) as kotlinx.serialization.json.JsonObject
        fun s(k: String) = (o[k] as? kotlinx.serialization.json.JsonPrimitive)?.content
        val url = dev.nullsect0r.aetheris.core.InstanceUrl.normalize(s("url") ?: return null) ?: return null
        val token = s("token")?.takeIf { it.isNotBlank() } ?: return null
        Pairing(url, s("name")?.ifBlank { null } ?: "Aetheris", token)
    }.getOrNull()
}
