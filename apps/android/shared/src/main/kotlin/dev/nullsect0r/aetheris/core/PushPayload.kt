// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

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
) {
    /** The shared notification key (core/Notify.kt). */
    val key: String get() = NotifyKeys.of(kind, eventId, qid)
}

/** Push payload parsing, shared by the phone and the watch. Pure, unit-tested. */
object PushPayloads {
    val KINDS = setOf("message", "question", "milestone")

    fun threadTitle(t: String) = when {
        t == "main" -> "Aetheris"
        t.startsWith("project:") -> t.removePrefix("project:")
        else -> t
    }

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
}
