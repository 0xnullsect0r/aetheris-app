// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * The assistant's voices (docs/PLAN-ASSISTANT.md, M4 "voice picker"): `GET voices` answers
 * `{"voices":[{"id","name","provider"?}],"current":id?}`. Not on the brain yet: a failure means no picker.
 */
object Voices {
    data class Voice(val id: String, val name: String, val provider: String? = null)
    data class List(val voices: kotlin.collections.List<Voice>, val current: String?)

    /** The list, or null when the body isn't that shape or has no voices. Entries without an id are skipped. */
    fun parse(body: String): List? {
        val o = runCatching { Json.parseToJsonElement(body) as? JsonObject }.getOrNull() ?: return null
        val arr = o["voices"] as? JsonArray ?: return null
        val vs = arr.mapNotNull { e ->
            val v = e as? JsonObject ?: return@mapNotNull null
            val id = v.str("id")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            Voice(id, v.str("name")?.takeIf { it.isNotBlank() } ?: id, v.str("provider")?.takeIf { it.isNotBlank() })
        }.distinctBy { it.id }
        if (vs.isEmpty()) return null
        return List(vs, o.str("current")?.takeIf { it.isNotBlank() })
    }

    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
}
