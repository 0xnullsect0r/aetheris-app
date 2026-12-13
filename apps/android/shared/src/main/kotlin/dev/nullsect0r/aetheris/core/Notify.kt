// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

/**
 * The notification key scheme the phone and the watch share, so one thing never shows twice:
 *
 * - a question is `q:<qid>` (it reaches the project thread and main as two events with one qid);
 * - anything else (a message, a milestone) is `ev:<event id>`.
 *
 * The phone puts the key in its notifications' Wear bridge tag (`aetheris:<key>`) and dismissal
 * id; the watch, when it posts its own notification for a key, excludes that bridge tag from
 * bridging, and it doesn't post its own at all while a phone paired with the same instance is
 * connected (its notifications arrive bridged). Pure, unit-tested.
 */
object NotifyKeys {
    const val TAG_PREFIX = "aetheris:"

    fun question(qid: String) = "q:$qid"
    fun event(id: Long) = "ev:$id"

    /** The key for a pushed or classified notification. */
    fun of(kind: String, eventId: Long, qid: String?): String = if (kind == "question" && !qid.isNullOrBlank()) question(qid) else event(eventId)

    fun bridgeTag(key: String) = TAG_PREFIX + key

    /** A stable Android notification id for a key (tag [TAG] + this id). */
    fun id(key: String): Int = key.hashCode() and 0x7fffffff

    /** The notification tag both apps post under. */
    const val TAG = "ae"
}

/**
 * Keys already notified, newest last, at most [max] kept (so a check that sees the same open
 * question again, or a push and a check for the same event, notify once). Serialises to one line.
 */
class SeenKeys(keys: List<String> = emptyList(), private val max: Int = 200) {
    private val keys = LinkedHashSet(keys.takeLast(max))

    /** True the first time [key] is offered (and remembers it); false after. */
    fun first(key: String): Boolean {
        if (key in keys) return false
        keys += key
        while (keys.size > max) keys.remove(keys.first())
        return true
    }

    operator fun contains(key: String) = key in keys
    fun toList(): List<String> = keys.toList()
    fun encode(): String = keys.joinToString("\n")

    companion object {
        fun decode(s: String?, max: Int = 200) = SeenKeys(s.orEmpty().split('\n').filter { it.isNotBlank() }, max)
    }
}

/** Whether the watch shows its own notifications (pure, unit-tested). */
object WatchNotifyPolicy {
    /**
     * @param enabled the watch's Settings → Notifications
     * @param phoneSameInstance the phone app says it is paired with the instance this watch uses
     * @param phoneConnected that phone is connected right now (its notifications bridge to the watch)
     * @param appOnScreen the watch app is open (it shows things itself)
     */
    fun ownNotifications(enabled: Boolean, phoneSameInstance: Boolean, phoneConnected: Boolean, appOnScreen: Boolean): Boolean =
        enabled && !appOnScreen && !(phoneSameInstance && phoneConnected)

    /** Instance URLs compare without scheme case, trailing slashes or a default port. */
    fun sameInstance(a: String?, b: String?): Boolean {
        fun n(u: String?) = u?.trim()?.lowercase()?.removeSuffix("/")?.replace(":443", "")?.takeIf { it.isNotEmpty() }
        val x = n(a) ?: return false
        return x == n(b)
    }
}
