// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * Presence across the owner's clients (docs/protocol.md, "Presence"): the app heartbeats while it is in front;
 * whichever client is active holds the notifications of every other one. [hold] = this client's own
 * notifications should be held now (another client is active), until [heldUntil] (unix seconds).
 */
data class Presence(val hold: Boolean, val heldUntil: Long?) {
    companion object {
        /** Heartbeat interval while the app is in front (the server holds for 3 minutes after the last one). */
        const val EVERY_MS = 60_000L
        /** How long a "should I hold?" answer is reused before asking again. */
        const val CACHE_MS = 20_000L
        val NONE = Presence(false, null)

        /** The server's answer; anything unreadable is "not held" (default-safe: notify as usual). */
        fun parse(body: String): Presence = runCatching {
            val o: JsonObject = Json.parseToJsonElement(body).jsonObject
            Presence(o["hold"]?.jsonPrimitive?.booleanOrNull == true, o["held_until"]?.jsonPrimitive?.longOrNull)
        }.getOrDefault(NONE)

        /** Hold at [nowSec]? Only while held and not past [heldUntil] (a stale answer expires by itself). */
        fun holds(p: Presence?, nowSec: Long): Boolean = p != null && p.hold && (p.heldUntil == null || p.heldUntil > nowSec)
    }
}
