// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

/**
 * Ending a conversation by voice (docs/PLAN-ASSISTANT.md, decision 7.1): a closing phrase on its own ends the
 * session on the phone without calling the brain. "Thanks, and what's the weather?" is not a closing phrase.
 */
object Closing {
    /** The built-in phrases (Settings → Voice → Closing phrases can turn each off and add more). */
    val DEFAULTS = listOf(
        "that's all", "that is all", "that's it", "that'll be all", "that will be all", "thanks", "thank you",
        "thanks a lot", "thank you very much", "cheers", "never mind", "nevermind", "forget it", "stop",
        "cancel", "goodbye", "good bye", "bye", "bye bye", "see you", "i'm done", "im done", "all done", "nothing",
        "no thanks", "no thank you", "that's everything", "we're done", "okay thanks", "ok thanks", "great thanks",
        "perfect thanks", "got it thanks",
    )

    /** Lowercase, plain apostrophes, letters only, single spaces. */
    fun normalize(s: String): String =
        s.lowercase().replace('’', '\'').replace(Regex("[^a-z' ]"), " ").replace(Regex("\\s+"), " ").trim()

    /** The user's own phrases from the settings text: comma- or line-separated, normalized, blanks dropped. */
    fun parseCustom(text: String): List<String> =
        text.split(',', '\n', ';').map { normalize(it) }.filter { it.isNotEmpty() }.distinct()

    /** The phrases in effect: the defaults minus the ones turned off, plus the user's own. */
    fun effective(custom: String = "", off: Set<String> = emptySet()): List<String> =
        (DEFAULTS.filter { it !in off } + parseCustom(custom)).distinct()

    /** True when the whole utterance is a closing phrase (optionally with "Aetheris" and politeness around it). */
    fun isClosing(utterance: String, phrases: List<String> = DEFAULTS): Boolean {
        var t = normalize(utterance)
        t = t.removePrefix("aetheris ").removeSuffix(" aetheris").removePrefix("hey ").trim()
        if (t.isEmpty()) return false
        return t in phrases || phrases.any { p -> t == "$p aetheris" || t == "ok $p" || t == "okay $p" || t == "no $p" }
    }
}
