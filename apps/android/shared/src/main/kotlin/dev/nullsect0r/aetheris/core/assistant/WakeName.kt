// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

/**
 * "Aetheris, text my dad wake up" (Ari, 2026-12-24): the wake word fires a moment into the next word, so the session
 * is handed the audio from just before the hit, which can still hold the end of the name. Speech-to-text then writes
 * "Aetheris, text my dad" or "theris text my dad": take the name (or a clear piece of it) off the front.
 * Only spellings of the name itself are removed, never a real word ("is the server up" stays as it is).
 */
object WakeName {
    private val LEADING = Regex(
        "^\\s*(?:(?:hey|hi|ok|okay|so)[,.]?\\s+)?" +
            "(?:a|uh|ah|eh)?[ -]?(?:theris|theiris|thiris|theeris|therus|etheris|atheris|aetheris|ætheris|etherus|ethereus)" +
            "[,.!?:;]*(?:\\s+|$)" +
            // or just its last syllable, which speech-to-text writes as a word with a comma ("Ris, text my dad")
            "|^\\s*(?:ris|riss|rus|eris|ress)[,.!?:;]+\\s*",
        RegexOption.IGNORE_CASE,
    )

    /**
     * Just the name, nothing after it ("Aetheris." when Ari waited for the tone and the pause ended the turn): not a
     * request to send; the session keeps listening instead.
     */
    fun isOnlyName(text: String): Boolean {
        val m = LEADING.find(text) ?: return false
        return text.substring(m.range.last + 1).isBlank()
    }

    fun strip(text: String): String {
        val m = LEADING.find(text) ?: return text
        val rest = text.substring(m.range.last + 1).trimStart()
        return if (rest.isEmpty()) text.trim() else rest.replaceFirstChar { it.uppercaseChar() }
    }
}
