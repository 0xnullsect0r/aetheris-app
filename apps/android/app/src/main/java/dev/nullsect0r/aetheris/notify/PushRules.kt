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

/** What the server pushes (docs/push.md): `{"v":1,"kind","thread","title","body","event_id","qid"?}`. */
data class PushPayload(
    val kind: String,
    val thread: String,
    val title: String,
    val body: String,
    val eventId: Long,
    val qid: String? = null,
    /** A question's options, when the payload carries them (for the Answer action's choices). */
    val options: List<String> = emptyList(),
)

/**
 * Push payloads and the notification rules shared by UnifiedPush and the live connection. Pure,
 * unit-tested. [classify] is a port of apps/web/lib/push.ts so both paths notify the same things.
 */
object PushRules {
    val KINDS = setOf("message", "question", "milestone")

    /** A decrypted push message → its payload, or null for anything else. */
    fun parse(bytes: ByteArray): PushPayload? = runCatching {
        val o = Event.json.parseToJsonElement(bytes.decodeToString()).jsonObject
        fun s(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull
        val kind = s("kind")?.takeIf { it in KINDS } ?: return null
        val thread = s("thread")?.takeIf { it.isNotBlank() } ?: return null
        PushPayload(
            kind = kind,
            thread = thread,
            title = s("title")?.takeIf { it.isNotBlank() } ?: threadTitle(thread),
            body = s("body") ?: "",
            eventId = (o["event_id"] as? JsonPrimitive)?.longOrNull ?: 0,
            qid = s("qid")?.takeIf { it.isNotBlank() },
            options = (o["options"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList(),
        )
    }.getOrNull()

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

    fun threadTitle(t: String) = when {
        t == "main" -> "Aetheris"
        t.startsWith("project:") -> t.removePrefix("project:")
        else -> t
    }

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
}
