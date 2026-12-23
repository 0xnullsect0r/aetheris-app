// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

/**
 * Ending a conversation by voice (docs/PLAN-ASSISTANT.md, decision 7.1): a closing phrase on its own ends the
 * session on the phone without calling the brain. "Thanks, and what's the weather?" is not a closing phrase.
 */
object Closing {
    private val PHRASES = listOf(
        "that's all", "that is all", "that's it", "that'll be all", "that will be all", "thanks", "thank you",
        "thanks a lot", "thank you very much", "cheers", "never mind", "nevermind", "forget it", "stop",
        "cancel", "goodbye", "good bye", "bye", "bye bye", "see you", "i'm done", "im done", "all done", "nothing",
        "no thanks", "no thank you", "that's everything", "we're done", "okay thanks", "ok thanks", "great thanks",
        "perfect thanks", "got it thanks",
    )

    /** True when the whole utterance is a closing phrase (optionally with "Aetheris" and politeness around it). */
    fun isClosing(utterance: String): Boolean {
        var t = utterance.lowercase().replace('’', '\'').replace(Regex("[^a-z' ]"), " ").replace(Regex("\\s+"), " ").trim()
        t = t.removePrefix("aetheris ").removeSuffix(" aetheris").removePrefix("hey ").trim()
        if (t.isEmpty()) return false
        return t in PHRASES || PHRASES.any { p -> t == "$p aetheris" || t == "ok $p" || t == "okay $p" || t == "no $p" }
    }
}
