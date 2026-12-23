// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

/**
 * Text that is about to be spoken (docs/PLAN-ASSISTANT.md, decision 5): the reply arrives as `text_delta`s and is
 * spoken sentence by sentence, so the first words play while the brain is still writing. The first chunk is kept
 * short (audio starts sooner); later chunks may merge short sentences (fewer TTS calls). A port of the brain's
 * `voice.sentence_chunks`, made incremental.
 */
class SpeechChunker(private val firstMax: Int = 80, private val laterMax: Int = 240) {
    private val buf = StringBuilder()
    private var emitted = 0
    private var pending: String? = null   // a short sentence held back to merge with the next (not the first chunk)

    /** Feeds more reply text. -> chunks ready to speak now, in order. */
    fun feed(delta: String): List<String> {
        buf.append(delta)
        val out = ArrayList<String>()
        while (true) {
            val s = takeSentence() ?: break
            emit(speakable(s), out)
        }
        // A very long run without punctuation: speak up to a comma or space rather than wait.
        val limit = if (emitted == 0 && pending == null) firstMax * 2 else laterMax
        if (buf.length > limit) {
            val cut = buf.lastIndexOfAny(charArrayOf(',', ' '), limit).takeIf { it > limit / 3 } ?: limit
            val head = buf.substring(0, cut + 1)
            buf.delete(0, cut + 1)
            emit(speakable(head), out)
        }
        return out
    }

    /** The reply is complete. -> whatever is left. */
    fun finish(): List<String> {
        val out = ArrayList<String>()
        val rest = speakable(buf.toString())
        buf.setLength(0)
        if (rest.isNotEmpty()) emit(rest, out)
        pending?.let { out += it; emitted++ }
        pending = null
        return out
    }

    private fun emit(s: String, out: MutableList<String>) {
        if (s.isBlank()) return
        if (emitted == 0) {           // the first chunk goes at once, however short
            out += s; emitted++; return
        }
        val held = pending
        if (held != null) {
            if (held.length + 1 + s.length <= laterMax) { pending = "$held $s"; flushIfLong(out); return }
            out += held; emitted++; pending = null
        }
        pending = s
        flushIfLong(out)
    }

    private fun flushIfLong(out: MutableList<String>) {
        val p = pending ?: return
        if (p.length >= laterMax / 2) { out += p; emitted++; pending = null }
    }

    /** The next complete sentence (ends with . ! ? ; : or a newline, followed by whitespace), or null. */
    private fun takeSentence(): String? {
        for (i in buf.indices) {
            val c = buf[i]
            val end = when {
                c == '\n' -> true
                c in ".!?;:" && i + 1 < buf.length && buf[i + 1].isWhitespace() -> !isAbbrev(i)
                else -> false
            }
            if (end) {
                val s = buf.substring(0, i + 1)
                buf.delete(0, i + 1)
                return s
            }
        }
        return null
    }

    /** "e.g." / "Dr." / "3.5" don't end a sentence. */
    private fun isAbbrev(i: Int): Boolean {
        if (buf[i] != '.') return false
        val start = (i - 1 downTo 0).firstOrNull { !buf[it].isLetter() }?.plus(1) ?: 0
        val word = buf.substring(start, i).lowercase()
        return word in ABBREV || (word.length == 1 && word[0].isLetter() && i >= 2 && buf[i - 2] == '.')
    }

    companion object {
        private val ABBREV = setOf("e.g", "i.e", "dr", "mr", "mrs", "ms", "st", "vs", "etc", "approx", "no")

        /** Markdown, code, links and emoji removed, whitespace folded: what TTS should say. */
        fun speakable(text: String): String {
            var t = text
            t = Regex("```.*?```", RegexOption.DOT_MATCHES_ALL).replace(t, " ")
            t = Regex("`([^`]*)`").replace(t, "$1")
            t = Regex("\\[([^\\]]*)]\\([^)]*\\)").replace(t, "$1")
            t = Regex("https?://\\S*[^\\s.,;:!?)]").replace(t, "a link")
            t = Regex("(?m)^\\s{0,3}(#{1,6}|>|[-*+]|\\d+[.)])\\s+").replace(t, "")
            t = Regex("[*_~|#>]+").replace(t, "")
            t = Regex("[\\x{1F000}-\\x{1FAFF}\\x{2600}-\\x{27BF}\\x{FE0F}]").replace(t, "")
            return t.replace(Regex("\\s+"), " ").trim()
        }
    }
}

private fun StringBuilder.lastIndexOfAny(chars: CharArray, before: Int): Int {
    for (i in minOf(before, length - 1) downTo 0) if (this[i] in chars) return i
    return -1
}
