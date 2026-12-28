// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

/** One system notice of the activity feed (archived, resumed, a stuck or exited agent, a raw relay). */
data class ActivityEntry(
    val key: String,
    val id: Long?,
    val ts: Double,
    val text: String,
    val level: String,
    val urgency: String,
    val kind: String?,
)

/**
 * The activity feed (docs/protocol.md, `notice` with `source: "activity"`): the orchestrator's system notices, kept
 * out of the chat and listed on their own, newest first. Mirrors the web app's lib/timeline.ts isActivity.
 */
object Activity {
    const val CAP = 200

    fun isActivity(e: Event): Boolean = e.kind == "notice" && e.str("source") == "activity"

    fun entry(e: Event): ActivityEntry = ActivityEntry(
        "a${e.id ?: e.ts}", e.id, e.ts, e.str("text") ?: "",
        e.str("level")?.takeIf { it == "warn" || it == "error" } ?: "info",
        e.str("urgency") ?: "normal", e.str("kind")?.ifBlank { null },
    )

    /** The feed of [events]: activity notices (not internal ones), newest first, at most [CAP]. */
    fun feed(events: Collection<Event>): List<ActivityEntry> = events.asSequence()
        .filter { isActivity(it) && !Internal.isInternal(it) }
        .sortedWith(compareByDescending<Event> { it.ts }.thenByDescending { it.id ?: 0L })
        .take(CAP)
        .map(::entry)
        .toList()

    /** How many entries are newer than [since] (unix seconds). */
    fun unread(feed: List<ActivityEntry>, since: Double): Int = feed.count { it.ts > since }
}
