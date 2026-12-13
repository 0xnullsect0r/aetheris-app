// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.WorkerInfo

/**
 * A worker's state as every screen shows it (docs/protocol.md, worker.state): the thread list,
 * the chat header and the conversation read it through here so they agree. Pure, unit-tested;
 * apps/web/lib/worker-status.ts is the same rules.
 */
object WorkerStatus {
    /** States this build knows. Anything else (a newer backend) reads as idle. */
    val KNOWN = setOf("running", "background", "idle", "suspended", "exited", "stopped", "new")

    /** The state to show: null for no worker, an unknown value as "idle". */
    fun normalize(state: String?): String? = when {
        state.isNullOrBlank() -> null
        state in KNOWN -> state
        else -> "idle"
    }

    /** Busy for counts and summaries: a turn in flight, or background work. */
    fun working(state: String?): Boolean = normalize(state).let { it == "running" || it == "background" }

    /** Up to three short command names the worker waits on. */
    fun waitingOn(w: WorkerInfo?): List<String> =
        w?.background?.waitingOn.orEmpty().map { it.trim() }.filter { it.isNotEmpty() }.take(3)

    /** An activity line without its markdown backticks ("`Bash` pnpm test" → "Bash pnpm test"). */
    fun plain(activity: String?): String = activity.orEmpty().replace("`", "").trim()

    /** What a background worker is doing: "Waiting on cargo test, gh run watch" or "Active 1 min ago". */
    fun backgroundLine(w: WorkerInfo?, nowS: Double): String {
        val waiting = waitingOn(w)
        if (waiting.isNotEmpty()) return "Waiting on " + waiting.joinToString(", ")
        plain(w?.activity).takeIf { it.isNotEmpty() }?.let { return it }
        val jobs = w?.background?.jobs ?: 0
        if (jobs > 0) return "Waiting on $jobs background ${if (jobs == 1) "job" else "jobs"}"
        w?.lastActivity?.let { la ->
            val m = ((nowS - la) / 60).toLong().coerceAtLeast(0)
            return if (m < 1) "Active just now" else "Active $m min ago"
        }
        return "Background work"
    }

    /** The conversation's quiet last line: "Waiting on background work: cargo test, gh run watch". */
    fun footer(w: WorkerInfo?, nowS: Double): String {
        val waiting = waitingOn(w)
        return if (waiting.isNotEmpty()) "Waiting on background work: " + waiting.joinToString(", ") else backgroundLine(w, nowS)
    }

    /** The list row's status line ("In background · waiting on cargo test"), or null to show the preview. */
    fun rowLine(w: WorkerInfo?, nowS: Double): String? = when (normalize(w?.state)) {
        "running" -> plain(w?.activity).ifEmpty { "Working" }
        "background" -> "In background · " + backgroundLine(w, nowS).replaceFirstChar { it.lowercase() }
        else -> null
    }

    /**
     * The conversation's working row without a turn: the worker runs but the timeline holds no open
     * turn (it began before the replay window, or turn_start was missed), so header and body agree.
     */
    fun needsLiveRow(w: WorkerInfo?, items: List<Item>): Boolean =
        normalize(w?.state) == "running" && items.none { it is TurnItem && it.running }
}
