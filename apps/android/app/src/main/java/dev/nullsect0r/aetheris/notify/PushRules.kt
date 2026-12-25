// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.notify

import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.net.AppSettings
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull

typealias PushPayload = dev.nullsect0r.aetheris.core.PushPayload

/**
 * Push payloads and the notification rules shared by UnifiedPush and the live connection. Pure,
 * unit-tested. [classify] is a port of apps/web/lib/push.ts so both paths notify the same things.
 */
object PushRules {
    val KINDS = dev.nullsect0r.aetheris.core.PushPayloads.KINDS

    /** A decrypted push message → its payload, or null for anything else. */
    fun parse(bytes: ByteArray): PushPayload? = dev.nullsect0r.aetheris.core.PushPayloads.parse(bytes)

    /** The notification channel a payload goes to. */
    fun channel(kind: String): String = when (kind) {
        "question" -> Notifier.CHANNEL_QUESTIONS
        "milestone" -> Notifier.CHANNEL_MILESTONES
        else -> Notifier.CHANNEL_MESSAGES
    }

    /** Same event → same id, so a push and the live connection (or a repeat) collapse into one. */
    fun notificationId(eventId: Long): Int = (eventId % Int.MAX_VALUE).toInt()

    /** Not while that thread is on screen. */
    fun suppressed(p: PushPayload, foreground: Boolean, visibleThread: String?) = foreground && visibleThread == p.thread

    fun threadTitle(t: String) = dev.nullsect0r.aetheris.core.PushPayloads.threadTitle(t)

    /** push.ts clip(): code blocks as [code], markdown marks dropped, whitespace folded, cut at [n]. */
    fun clip(s: String, n: Int = 400): String {
        val t = s.replace(Regex("```[\\s\\S]*?```"), "[code]").replace(Regex("[*_`#>]+"), "").replace(Regex("\\s+"), " ").trim()
        return if (t.length > n) t.take(n - 1) + "…" else t
    }

    /** The notification an event deserves, or null (push.ts classify()). */
    fun classify(e: Event, s: AppSettings): PushPayload? {
        val id = e.id ?: return null
        if (e.kind == "message" && e.str("role") == "assistant" && e.str("source") == "aetheris" && s.notifyMessages) {
            val imgs = (e.data["attachments"] as? JsonArray)?.size ?: 0
            val body = clip(e.str("text") ?: "").ifEmpty { if (imgs == 0) "" else if (imgs == 1) "Sent an image" else "Sent $imgs images" }
            if (body.isEmpty()) return null
            return PushPayload("message", e.thread, if (e.thread == "main") "Aetheris" else "Aetheris · ${threadTitle(e.thread)}", body, id)
        }
        // A guest (or a guest's AI) writing in an agent's thread: "Sam → lapboard", "Sam's Claude · AI → lapboard".
        guestAuthor(e)?.let { who ->
            if (!e.thread.startsWith("project:") || !s.notifyMessages) return null
            val imgs = (e.data["attachments"] as? JsonArray)?.size ?: 0
            val body = clip(e.str("text") ?: "").ifEmpty { if (imgs == 0) "" else if (imgs == 1) "Sent an image" else "Sent $imgs images" }
            if (body.isEmpty()) return null
            return PushPayload("message", e.thread, "$who → ${threadTitle(e.thread)}", body, id)
        }
        // A question reaches both the project thread and main: notify once, for the project's copy.
        if (e.kind == "question" && s.notifyQuestions && (e.thread != "main" || e.str("project").isNullOrEmpty())) {
            val project = e.str("project")?.takeIf { it.isNotEmpty() } ?: threadTitle(e.thread)
            return PushPayload("question", e.thread, "Question · $project", clip(e.str("question") ?: "", 600), id, e.str("qid"), e.strings("options"))
        }
        if (e.kind == "notice" && e.str("source") == "worker_note" && s.notifyMilestones) {
            val body = clip(e.str("text") ?: "")
            return if (body.isEmpty()) null else PushPayload("milestone", e.thread, threadTitle(e.thread), body, id)
        }
        return null
    }

    /**
     * For a user message written by someone other than the owner (core Sender.fromOthers: actor guest|guest_agent, or
     * source group/guest with a non-owner actor), its author's label (Sender.label: "Sam", "Sam's Claude · AI"); else null.
     */
    fun guestAuthor(e: Event): String? {
        if (e.kind != "message" || e.str("role") != "user") return null
        val actor = e.data["actor"] as? kotlinx.serialization.json.JsonObject
        val type = (actor?.get("type") as? JsonPrimitive)?.contentOrNull?.takeIf { it in dev.nullsect0r.aetheris.core.Sender.ACTOR_TYPES }
        val others = type == "guest" || type == "guest_agent" || (e.str("source") in setOf("group", "guest") && type != null && type != "owner")
        if (!others) return null
        val name = e.str("sender_tag")?.takeIf { it.isNotBlank() }
            ?: (actor?.get("name") as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: if (type == "guest_agent") "Guest's AI" else "Guest"
        return if (type == "guest_agent" && !Regex("\\bAI\\b").containsMatchIn(name)) "$name · AI" else name
    }
}
