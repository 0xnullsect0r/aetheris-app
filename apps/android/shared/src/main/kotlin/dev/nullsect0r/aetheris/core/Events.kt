// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull

/**
 * One thread event (docs/protocol.md "Events"). [id] is null on live-only events (deltas).
 * [data] stays a JsonObject: each kind reads its own fields through the helpers below.
 */
data class Event(
    val id: Long?,
    val ts: Double,
    val thread: String,
    val kind: String,
    val turn: String?,
    val data: JsonObject,
) {
    fun str(k: String): String? = (data[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    fun num(k: String): Double? = (data[k] as? JsonPrimitive)?.doubleOrNull
    fun int(k: String): Int = num(k)?.toInt() ?: 0
    fun bool(k: String): Boolean = (data[k] as? JsonPrimitive)?.booleanOrNull ?: false
    fun obj(k: String): JsonObject = data[k] as? JsonObject ?: JsonObject(emptyMap())
    fun strings(k: String): List<String> = (data[k] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()

    companion object {
        val json = Json { ignoreUnknownKeys = true; isLenient = true }

        fun parse(text: String): Event? = runCatching { from(json.parseToJsonElement(text).jsonObject) }.getOrNull()

        fun from(o: JsonObject): Event? {
            val kind = (o["kind"] as? JsonPrimitive)?.contentOrNull ?: return null
            return Event(
                id = (o["id"] as? JsonPrimitive)?.longOrNull,
                ts = (o["ts"] as? JsonPrimitive)?.doubleOrNull ?: 0.0,
                thread = (o["thread"] as? JsonPrimitive)?.contentOrNull ?: "",
                kind = kind,
                turn = (o["turn"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull,
                data = o["data"] as? JsonObject ?: JsonObject(emptyMap()),
            )
        }
    }
}

/** Pretty JSON for tool inputs. */
object PrettyJson {
    private val pretty = Json { prettyPrint = true }
    fun format(e: JsonElement): String = pretty.encodeToString(JsonElement.serializer(), e)
}
