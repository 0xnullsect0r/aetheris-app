// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

/** One dispatched server-sent event. [id] is the event's own id: line (null for live-only events). */
data class SseEvent(val id: String?, val event: String, val data: String)

/**
 * The text/event-stream line parser (WHATWG rules, the subset the Aetheris stream uses). Feed it
 * lines without their terminator; it returns an event on each blank line that ends one.
 * [lastEventId] follows the spec: an id: line sets it and it sticks until the next id: line, so
 * after a live event (no id:) it still names the last persisted event, which is what a reconnect
 * sends as Last-Event-ID. Comments (": ping") are counted in [comments] and otherwise ignored.
 */
class SseParser {
    var lastEventId: String? = null
        private set
    var comments = 0
        private set
    private var eventId: String? = null
    private var type = ""
    private val data = StringBuilder()
    private var hasData = false

    fun line(raw: String): SseEvent? {
        val line = raw.removeSuffix("\r")
        if (line.isEmpty()) return dispatch()
        if (line.startsWith(":")) { comments++; return null }
        val field: String
        var value: String
        val colon = line.indexOf(':')
        if (colon < 0) { field = line; value = "" } else {
            field = line.substring(0, colon)
            value = line.substring(colon + 1)
            if (value.startsWith(" ")) value = value.substring(1)
        }
        when (field) {
            "event" -> type = value
            "data" -> { if (hasData) data.append('\n'); data.append(value); hasData = true }
            "id" -> if (!value.contains('\u0000')) { eventId = value; lastEventId = value.ifEmpty { null } }
            else -> {} // retry: and unknown fields are ignored
        }
        return null
    }

    private fun dispatch(): SseEvent? {
        val ev = if (hasData) SseEvent(eventId?.ifEmpty { null }, type.ifEmpty { "message" }, data.toString()) else null
        eventId = null
        type = ""
        data.setLength(0)
        hasData = false
        return ev
    }

    /** Resume point set from outside (e.g. the saved last-seen id before the first connect). */
    fun resumeFrom(id: String?) { lastEventId = id }
}

/** Reconnect delays: 1 s, 2 s, 4 s … capped at 30 s, with up to 20 % jitter from [rand] (0..1). */
object Backoff {
    fun delayMs(attempt: Int, rand: Double = 0.0): Long {
        val base = (1000L shl attempt.coerceIn(0, 5)).coerceAtMost(30_000L)
        return base + (base * 0.2 * rand.coerceIn(0.0, 1.0)).toLong()
    }
}
