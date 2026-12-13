// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.ThreadInfo
import java.text.Normalizer

/**
 * Search within a thread's loaded messages, and the "Jump to thread" quick switcher. Pure,
 * unit-tested. Matching ignores case and accents ("cafe" finds "Café"); the whole query must
 * appear as typed (after trimming and folding runs of spaces).
 */
object TextSearch {
    /** Lower case, accents dropped, runs of whitespace folded to one space. Same length rules as [ranges] expect. */
    fun fold(s: String): String = Normalizer.normalize(s, Normalizer.Form.NFD)
        .replace(Regex("\\p{Mn}+"), "")
        .lowercase()

    private fun normQuery(q: String) = fold(q.trim().replace(Regex("\\s+"), " "))

    /** Where [query] occurs in [text] (character ranges in [text]), for highlighting. */
    fun ranges(text: String, query: String): List<IntRange> {
        val q = normQuery(query)
        if (q.isEmpty()) return emptyList()
        // Fold character by character, remembering where each folded char came from, so the
        // ranges point into the original text even when accents were dropped.
        val folded = StringBuilder()
        val origin = ArrayList<Int>()
        text.forEachIndexed { i, ch ->
            val f = fold(ch.toString())
            for (c in f) { folded.append(c); origin += i }
        }
        val out = ArrayList<IntRange>()
        var from = 0
        val hay = folded.toString()
        while (true) {
            val at = hay.indexOf(q, from)
            if (at < 0) break
            out += origin[at]..origin[at + q.length - 1]
            from = at + q.length
        }
        return out
    }

    /** Markdown marks and code fences out, whitespace folded: what a result line shows. */
    fun plain(markdown: String): String = markdown
        .replace(Regex("```[^\n]*\n?"), "")
        .replace(Regex("`([^`]*)`"), "$1")
        .replace(Regex("\\[([^\\]]*)]\\([^)]*\\)"), "$1")
        .replace(Regex("(?m)^\\s{0,3}(#{1,6}|>|[-*+]|\\d+[.)])\\s+"), "")
        .replace(Regex("[*_~]{1,3}"), "")
        .replace(Regex("\\s+"), " ")
        .trim()

    /**
     * A one-line excerpt of [text] around the first match of [query], about [radius] characters
     * each side, with "…" where it was cut. The whole text when there's no match and it's short.
     */
    fun snippet(text: String, query: String, radius: Int = 60): String {
        val r = ranges(text, query).firstOrNull() ?: return if (text.length <= radius * 2) text else text.take(radius * 2).trimEnd() + "…"
        var from = (r.first - radius).coerceAtLeast(0)
        var to = (r.last + 1 + radius).coerceAtMost(text.length)
        // Don't cut words in half.
        if (from > 0) text.indexOf(' ', from).takeIf { it in from until r.first }?.let { from = it + 1 }
        if (to < text.length) text.lastIndexOf(' ', to).takeIf { it > r.last }?.let { to = it }
        return (if (from > 0) "…" else "") + text.substring(from, to).trim() + (if (to < text.length) "…" else "")
    }

    fun matches(text: String, query: String): Boolean {
        val q = normQuery(query)
        return q.isNotEmpty() && fold(text).contains(q)
    }
}

object ThreadSearch {
    /** Loaded messages (owner's and assistants', not system input) whose text contains [query], oldest first. */
    fun filter(items: List<Item>, query: String): List<MessageItem> =
        if (query.isBlank()) emptyList()
        else items.filterIsInstance<MessageItem>().filter { it.role != "system" && TextSearch.matches(it.text, query) }

    /** How many times [query] occurs across [messages] (the "3 matches" line). */
    fun count(messages: List<MessageItem>, query: String): Int = messages.sumOf { TextSearch.ranges(it.text, query).size }
}

object QuickSwitch {
    /** The name a thread goes by in the switcher. */
    fun title(t: ThreadInfo): String = if (t.isMain) "Aetheris" else t.title.ifBlank { t.project ?: t.id.removePrefix("project:") }

    /**
     * Threads for the switcher. Empty query: main, then threads waiting on the owner, then the
     * rest as listed (most recent first), archived last. With a query: titles that start with it,
     * then titles with a word that starts with it, then titles, projects or folders that contain it.
     */
    fun filter(all: List<ThreadInfo>, query: String): List<ThreadInfo> {
        val q = TextSearch.fold(query.trim())
        if (q.isEmpty()) {
            return all.sortedWith(compareBy<ThreadInfo>({ !it.isMain }, { it.archived }, { it.pendingQuestions == 0 }))
        }
        fun rank(t: ThreadInfo): Int? {
            val title = TextSearch.fold(title(t))
            return when {
                title.startsWith(q) -> 0
                title.split(Regex("[\\s_./-]+")).any { it.startsWith(q) } -> 1
                title.contains(q) -> 2
                TextSearch.fold(t.project.orEmpty()).contains(q) || TextSearch.fold(t.cwd.orEmpty()).contains(q) -> 3
                else -> null
            }
        }
        return all.mapNotNull { t -> rank(t)?.let { it to t } }
            .sortedWith(compareBy({ it.first }, { it.second.archived }))
            .map { it.second }
    }
}
