// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

/**
 * A compact Markdown reader for chat replies: headings, paragraphs, fenced code, bullet and
 * numbered lists (nested by indent), block quotes, rules, pipe tables; inline bold, italic,
 * strikethrough, code, links and bare URLs. Tolerates half-streamed text (an unclosed fence is
 * code to the end). Pure Kotlin; ui/chat/MarkdownView.kt draws it.
 */
sealed interface MdBlock
data class MdHeading(val level: Int, val text: String) : MdBlock
data class MdParagraph(val text: String) : MdBlock
data class MdCode(val lang: String, val code: String) : MdBlock
data class MdListItem(val text: String, val depth: Int, val marker: String)
data class MdList(val ordered: Boolean, val items: List<MdListItem>) : MdBlock
data class MdQuote(val text: String) : MdBlock
data object MdRule : MdBlock
data class MdTable(val header: List<String>, val rows: List<List<String>>) : MdBlock

data class MdSpan(
    val text: String,
    val bold: Boolean = false,
    val italic: Boolean = false,
    val code: Boolean = false,
    val strike: Boolean = false,
    val link: String? = null,
)

object Markdown {
    private val fence = Regex("^\\s{0,3}(`{3,}|~{3,})\\s*([\\w+#.-]*).*$")
    private val heading = Regex("^\\s{0,3}(#{1,6})\\s+(.*?)\\s*#*\\s*$")
    private val rule = Regex("^\\s{0,3}([-*_])(\\s*\\1){2,}\\s*$")
    private val listItem = Regex("^(\\s*)([-*+]|\\d{1,9}[.)])\\s+(.*)$")
    private val tableSep = Regex("^\\s*\\|?\\s*:?-{2,}:?\\s*(\\|\\s*:?-{2,}:?\\s*)*\\|?\\s*$")

    fun parse(src: String): List<MdBlock> {
        val lines = src.replace("\r\n", "\n").split('\n')
        val out = ArrayList<MdBlock>()
        val para = ArrayList<String>()
        fun flush() { if (para.isNotEmpty()) { out += MdParagraph(para.joinToString("\n")); para.clear() } }
        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            val f = fence.matchEntire(line)
            if (f != null) {
                flush()
                val mark = f.groupValues[1]
                val body = ArrayList<String>()
                i++
                while (i < lines.size && !(lines[i].trim().startsWith(mark.take(3)) && lines[i].trim().all { it == mark[0] })) { body += lines[i]; i++ }
                i++ // closing fence (or past the end)
                out += MdCode(f.groupValues[2], body.joinToString("\n"))
                continue
            }
            if (line.isBlank()) { flush(); i++; continue }
            val h = heading.matchEntire(line)
            if (h != null) { flush(); out += MdHeading(h.groupValues[1].length, h.groupValues[2]); i++; continue }
            run {
                when {
                    rule.matches(line) -> { flush(); out += MdRule; i++ }
                    line.trimStart().startsWith(">") -> {
                        flush()
                        val q = ArrayList<String>()
                        while (i < lines.size && lines[i].trimStart().startsWith(">")) { q += lines[i].trimStart().removePrefix(">").removePrefix(" "); i++ }
                        out += MdQuote(q.joinToString("\n"))
                    }
                    listItem.matches(line) -> {
                        flush()
                        val items = ArrayList<MdListItem>()
                        val ordered = listItem.matchEntire(line)!!.groupValues[2].first().isDigit()
                        while (i < lines.size) {
                            val m = listItem.matchEntire(lines[i])
                            if (m != null) {
                                val indent = m.groupValues[1].replace("\t", "    ").length
                                val mk = m.groupValues[2]
                                items += MdListItem(m.groupValues[3], (indent / 2).coerceAtMost(4), if (mk[0].isDigit()) mk.dropLast(1) + "." else "•")
                                i++
                            } else if (lines[i].isNotBlank() && lines[i].startsWith("  ") && items.isNotEmpty()) {
                                val last = items.removeAt(items.size - 1)
                                items += last.copy(text = last.text + "\n" + lines[i].trim())
                                i++
                            } else break
                        }
                        out += MdList(ordered, items)
                    }
                    line.trimStart().startsWith("|") && i + 1 < lines.size && tableSep.matches(lines[i + 1]) -> {
                        flush()
                        val header = cells(line)
                        i += 2
                        val rows = ArrayList<List<String>>()
                        while (i < lines.size && lines[i].trimStart().startsWith("|")) { rows += cells(lines[i]); i++ }
                        out += MdTable(header, rows)
                    }
                    else -> { para += line; i++ }
                }
            }
        }
        flush()
        return out
    }

    private fun cells(line: String): List<String> =
        line.trim().removePrefix("|").removeSuffix("|").split('|').map { it.trim() }

    /** Inline spans of one block's text. */
    fun inline(s: String): List<MdSpan> = merge(spans(s, MdSpan("")))

    private fun spans(s: String, style: MdSpan): List<MdSpan> {
        val out = ArrayList<MdSpan>()
        val buf = StringBuilder()
        fun text() { if (buf.isNotEmpty()) { out += style.copy(text = buf.toString()); buf.clear() } }
        var i = 0
        while (i < s.length) {
            val c = s[i]
            when {
                c == '\\' && i + 1 < s.length && s[i + 1] in "\\`*_{}[]()#+-.!~|>" -> { buf.append(s[i + 1]); i += 2 }
                c == '`' -> {
                    var n = 0
                    while (i + n < s.length && s[i + n] == '`') n++
                    val tick = "`".repeat(n)
                    val end = s.indexOf(tick, i + n)
                    if (end < 0) { buf.append(tick); i += n } else {
                        text()
                        out += style.copy(text = s.substring(i + n, end).let { if (it.length > 2 && it.startsWith(" ") && it.endsWith(" ")) it.substring(1, it.length - 1) else it }, code = true)
                        i = end + n
                    }
                }
                (s.startsWith("**", i) || s.startsWith("__", i)) && closes(s, i + 2, s.substring(i, i + 2)) -> {
                    val mk = s.substring(i, i + 2)
                    val end = s.indexOf(mk, i + 2)
                    text(); out += spans(s.substring(i + 2, end), style.copy(bold = true)); i = end + 2
                }
                s.startsWith("~~", i) && closes(s, i + 2, "~~") -> {
                    val end = s.indexOf("~~", i + 2)
                    text(); out += spans(s.substring(i + 2, end), style.copy(strike = true)); i = end + 2
                }
                (c == '*' || (c == '_' && (i == 0 || !s[i - 1].isLetterOrDigit()))) && i + 1 < s.length && !s[i + 1].isWhitespace() && italicEnd(s, i) > 0 -> {
                    val end = italicEnd(s, i)
                    text(); out += spans(s.substring(i + 1, end), style.copy(italic = true)); i = end + 1
                }
                c == '[' -> {
                    val close = matching(s, i)
                    if (close > 0 && close + 1 < s.length && s[close + 1] == '(') {
                        val urlEnd = s.indexOf(')', close + 2)
                        if (urlEnd > 0) {
                            text()
                            val url = s.substring(close + 2, urlEnd).trim().substringBefore(' ')
                            out += spans(s.substring(i + 1, close), style.copy(link = url))
                            i = urlEnd + 1
                        } else { buf.append(c); i++ }
                    } else { buf.append(c); i++ }
                }
                style.link == null && (s.startsWith("https://", i) || s.startsWith("http://", i)) && (i == 0 || !s[i - 1].isLetterOrDigit()) -> {
                    var end = i
                    while (end < s.length && !s[end].isWhitespace() && s[end] != '<' && s[end] != '>') end++
                    while (end > i && s[end - 1] in ".,;:!?)'\"") end--
                    text()
                    val url = s.substring(i, end)
                    out += style.copy(text = url, link = url)
                    i = end
                }
                else -> { buf.append(c); i++ }
            }
        }
        text()
        return out
    }

    private fun closes(s: String, from: Int, mk: String): Boolean {
        val end = s.indexOf(mk, from)
        return end > from && !s[from].isWhitespace() && !s[end - 1].isWhitespace()
    }

    private fun italicEnd(s: String, i: Int): Int {
        val c = s[i]
        var j = i + 1
        while (j < s.length) {
            if (s[j] == c && !s[j - 1].isWhitespace() && (j + 1 >= s.length || s[j + 1] != c) &&
                (c != '_' || j + 1 >= s.length || !s[j + 1].isLetterOrDigit())) return j
            if (s[j] == c && j + 1 < s.length && s[j + 1] == c) j++
            j++
        }
        return -1
    }

    private fun matching(s: String, open: Int): Int {
        var depth = 0
        for (j in open until s.length) {
            if (s[j] == '[') depth++
            if (s[j] == ']') { depth--; if (depth == 0) return j }
        }
        return -1
    }

    private fun merge(spans: List<MdSpan>): List<MdSpan> {
        val out = ArrayList<MdSpan>()
        for (sp in spans) {
            if (sp.text.isEmpty()) continue
            val last = out.lastOrNull()
            if (last != null && last.copy(text = "") == sp.copy(text = "")) out[out.size - 1] = last.copy(text = last.text + sp.text) else out += sp
        }
        return out
    }
}
