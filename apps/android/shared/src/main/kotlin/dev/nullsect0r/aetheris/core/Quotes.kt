// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

/**
 * "Reply to this": a reply that quotes the first line of a message, as a Markdown block quote
 * ("> first line", a blank line, the reply). Pure, unit-tested; the phone and the watch share it.
 */
object Quotes {
    /** The line a reply quotes: the message's first non-empty line of plain text, cut at [max]. */
    fun firstLine(markdown: String, max: Int = 120): String {
        val line = Markdown.parse(markdown).asSequence().mapNotNull { b ->
            when (b) {
                is MdHeading -> b.text
                is MdParagraph -> b.text
                is MdList -> b.items.firstOrNull()?.text
                is MdQuote -> b.text
                is MdTable -> b.header.joinToString(" · ")
                is MdCode -> b.code.lineSequence().firstOrNull { it.isNotBlank() }
                MdRule -> null
            }
        }.flatMap { it.lineSequence() }
            .map { l -> Markdown.inline(l).joinToString("") { it.text }.replace(Regex("\\s+"), " ").trim() }
            .firstOrNull { it.isNotEmpty() }.orEmpty()
        return if (line.length > max) line.take(max - 1).trimEnd() + "…" else line
    }

    /** The quote a composer starts with (the owner writes after it). */
    fun prefix(markdown: String): String = firstLine(markdown).takeIf { it.isNotEmpty() }?.let { "> $it\n\n" }.orEmpty()

    /** A finished reply: the quote, then [reply]. No quote when the message has no text. */
    fun build(markdown: String, reply: String): String = prefix(markdown) + reply.trim()

    /**
     * A message that starts with a quote ("> line" …, a blank line, the rest) → the quoted text
     * and the rest, so a reply can show its quote apart. No leading quote: null and the text.
     */
    fun split(text: String): Pair<String?, String> {
        val lines = text.lines()
        val n = lines.takeWhile { it.startsWith(">") }.size
        if (n == 0) return null to text
        val quote = lines.take(n).joinToString("\n") { it.removePrefix(">").removePrefix(" ") }.trim()
        val rest = lines.drop(n).joinToString("\n").trim()
        return quote.ifEmpty { null } to rest
    }

    /** The dictation prompt on the watch: Reply to "first line". */
    fun prompt(markdown: String, max: Int = 40): String =
        firstLine(markdown, max).takeIf { it.isNotEmpty() }?.let { "Reply to “$it”" } ?: "Your reply"
}
