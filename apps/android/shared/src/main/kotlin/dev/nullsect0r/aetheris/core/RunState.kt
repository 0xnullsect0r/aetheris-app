// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.RunInfo
import dev.nullsect0r.aetheris.net.ThreadInfo

/**
 * Why a project is or isn't running (docs/protocol.md, "Run state"): a project thread's `run` and the stream's
 * `run_state` event (thread "project:<key>", data {project, state, reason, at}). Older backends send neither:
 * nothing is shown then. Mirrors the web app's lib/run-state.ts.
 */
object RunStates {
    val STATES = listOf("running", "archived", "paused", "held", "compute", "budget", "starting", "violation", "approval", "scheduled")

    /** The chip's colour group: running ok (green), starting info (blue), compute/budget warn (amber), paused/held
     *  idle (grey), archived muted, violation danger (red). */
    enum class Tone { OK, INFO, WARN, IDLE, MUTED, DANGER }

    fun tone(state: String): Tone = when (state) {
        "running" -> Tone.OK
        "starting", "approval", "scheduled" -> Tone.INFO
        "compute", "budget" -> Tone.WARN
        "paused", "held" -> Tone.IDLE
        "archived" -> Tone.MUTED
        else -> Tone.DANGER
    }

    fun word(state: String): String = when (state) { "compute" -> "no compute"; "approval" -> "awaiting approval"; else -> state }

    /** The run state to show: null when absent or an unknown state (never guessed). */
    fun valid(run: RunInfo?): RunInfo? = run?.takeIf { it.state in STATES }?.let { it.copy(reason = it.reason.trim()) }

    /** A `run_state` event: the project key and its run state, or null for anything else. */
    fun fromEvent(e: Event): Pair<String, RunInfo>? {
        if (e.kind != "run_state") return null
        val project = e.str("project")?.takeIf { it.isNotBlank() } ?: e.thread.removePrefix("project:").takeIf { e.thread.startsWith("project:") && it.isNotBlank() } ?: return null
        val run = valid(RunInfo(e.str("state") ?: return null, e.str("reason") ?: "", e.num("at") ?: 0.0)) ?: return null
        return project to run
    }

    /** The thread list with that project's run state replaced (the same list when nothing matched or changed; an
     *  event older than the list's value doesn't win). */
    fun withRun(threads: List<ThreadInfo>, project: String, run: RunInfo): List<ThreadInfo> {
        var changed = false
        val out = threads.map { t ->
            if (t.kind != "project" || (t.id != "project:$project" && t.project != project)) t
            else if (t.run == run || (t.run != null && t.run.at > run.at)) t
            // the backend's status was computed from the old run state: dropped until the list is read again
            else { changed = true; t.copy(run = run, status = null) }
        }
        return if (changed) out else threads
    }
}
