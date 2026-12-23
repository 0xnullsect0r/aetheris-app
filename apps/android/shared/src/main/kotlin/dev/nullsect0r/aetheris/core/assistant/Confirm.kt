// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

/**
 * Confirmation rules for phone actions (docs/PLAN-ASSISTANT.md, decision 9, approved by Ari 2026-12-22). The phone
 * enforces them itself, whatever the brain asked for.
 */
object Confirm {
    enum class Rule {
        /** Do it, then say what was done. */
        JUST_DO,
        /** Read it back, wait for a spoken yes; and the phone must be unlocked (calls, texts). */
        YES_AND_UNLOCK,
        /** Read it back and wait for a spoken yes. */
        YES,
        /** Only on an unlocked phone (private content). */
        UNLOCK,
    }

    /** The rule for a phone sub-action (the brain's `phone` command; args may refine it). */
    fun rule(action: String, args: Map<String, Any?> = emptyMap()): Rule = when (action) {
        "call", "text" -> Rule.YES_AND_UNLOCK
        "email", "post", "invite" -> Rule.YES
        "alarm", "timer" -> if (args["do"] in setOf("delete", "dismiss_all")) Rule.YES else Rule.JUST_DO
        "read_notifications", "read_messages" -> Rule.UNLOCK
        "open_app", "media", "navigate", "flashlight", "volume", "dnd", "settings_panel", "contacts" -> Rule.JUST_DO
        else -> Rule.YES   // anything unknown asks first
    }

    enum class Answer { YES, NO, UNCLEAR }

    private val YES = setOf("yes", "yeah", "yep", "yup", "sure", "send it", "send", "do it", "go ahead", "call",
        "call them", "call her", "call him", "confirm", "correct", "ok", "okay", "yes please", "affirmative", "right",
        "that's right", "please do")
    private val NO_WORDS = setOf("no", "nope", "nah", "don't", "dont", "cancel", "stop", "wait", "negative", "wrong", "not")
    private val NO_PHRASES = listOf("never mind", "hold on", "not now", "do not")

    /**
     * A spoken answer to "…? Say yes to send." Any no-word anywhere makes it NO ("yes, wait, no" is a no). Only a
     * plain yes is YES. Silence or anything else is UNCLEAR, which callers treat as no.
     */
    fun answer(utterance: String?): Answer {
        val t = (utterance ?: "").lowercase().replace('’', '\'').replace(Regex("[^a-z' ]"), " ").replace(Regex("\\s+"), " ").trim()
        if (t.isEmpty()) return Answer.UNCLEAR
        val words = t.split(' ')
        if (words.any { it in NO_WORDS } || NO_PHRASES.any { t.contains(it) }) return Answer.NO
        val core = t.removeSuffix(" please").removePrefix("uh ").removePrefix("um ").removeSuffix(" aetheris")
        if (core in YES || (words.size <= 4 && words.first() in setOf("yes", "yeah", "yep", "sure", "ok", "okay"))) return Answer.YES
        return Answer.UNCLEAR
    }
}
