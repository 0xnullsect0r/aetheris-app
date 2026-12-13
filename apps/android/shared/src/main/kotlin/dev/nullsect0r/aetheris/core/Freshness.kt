// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/** How old cached data is, in words for a small screen. Pure, unit-tested. */
object Freshness {
    /** Data older than this is refreshed even when the app thinks it is online. */
    const val STALE_MS = 5 * 60_000L

    /** "Updated just now", "Updated 2 min ago", "Updated 3 h ago", "Updated yesterday", "Updated 4 d ago"; null when never saved. */
    fun label(savedAtMs: Long, nowMs: Long): String? {
        if (savedAtMs <= 0) return null
        val s = ((nowMs - savedAtMs) / 1000).coerceAtLeast(0)
        return "Updated " + when {
            s < 60 -> "just now"
            s < 3600 -> "${s / 60} min ago"
            s < 86400 -> "${s / 3600} h ago"
            s < 2 * 86400 -> "yesterday"
            else -> "${s / 86400} d ago"
        }
    }

    /** The line under a cached screen: nothing while live and fresh, the age when offline or stale. */
    fun note(savedAtMs: Long, nowMs: Long, online: Boolean): String? = when {
        savedAtMs <= 0 -> null
        online && nowMs - savedAtMs < STALE_MS -> null
        else -> label(savedAtMs, nowMs)?.let { if (online) it else "Offline · $it" }
    }

    fun stale(savedAtMs: Long, nowMs: Long) = savedAtMs <= 0 || nowMs - savedAtMs >= STALE_MS
}

/** Events to and from JSON text (an offline cache keeps them as the server sent them). */
object EventCodec {
    fun toJson(e: Event): JsonObject = JsonObject(buildMap {
        put("id", e.id?.let { JsonPrimitive(it) } ?: JsonNull)
        put("ts", JsonPrimitive(e.ts))
        put("thread", JsonPrimitive(e.thread))
        put("kind", JsonPrimitive(e.kind))
        put("turn", e.turn?.let { JsonPrimitive(it) } ?: JsonNull)
        put("data", e.data)
    })

    fun encode(events: List<Event>): JsonElement = kotlinx.serialization.json.JsonArray(events.map(::toJson))

    fun decode(e: JsonElement?): List<Event> = runCatching { e!!.jsonArray.mapNotNull { (it as? JsonObject)?.let(Event::from) } }.getOrDefault(emptyList())

    fun decodeObject(e: JsonElement?): JsonObject? = runCatching { e!!.jsonObject }.getOrNull()
}
