// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.RunInfo
import dev.nullsect0r.aetheris.net.StatusInfo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.WorkerInfo

/**
 * A project's ONE status tag (docs/protocol.md, "Project status"): every phone and watch screen shows only this, so
 * no two indicators can disagree. A port of the web app's lib/project-status.ts; both run the shared cases in
 * spec/project-status-cases.json.
 *
 * The backend computes the same status itself (the thread's `status`, aetheris/appview.py): when present it is THE
 * status, shown as is; the rules below only serve older backends.
 *
 * Precedence: archived (the flag only) › blocked (paused, held, compute, budget) › working (a turn in flight) › awaiting approval › scheduled › alert
 * (run state archived without the flag, violation, a suspended worker) › restarting (starting, a worker that exited) › between turns (the brain says running, the worker
 * idles or waits on background work) › needs answer (open questions while nothing is in flight) › alert.
 */
data class ProjectStatus(val kind: Kind, val label: String, val detail: String, val tone: Tone) {
    /** REVIEWING: the backend's own kind (a done step under review); the local rules never produce it. */
    enum class Kind { WORKING, BETWEEN, RESTARTING, AWAITING, SCHEDULED, REVIEWING, BLOCKED, ARCHIVED, ALERT }
    enum class Tone { OK, INFO, WARN, MUTED, DANGER }

    /** Counts as running in summaries (a turn in flight, between turns, or restarting). */
    val running get() = kind == Kind.WORKING || kind == Kind.BETWEEN || kind == Kind.RESTARTING

    companion object {
        private val BLOCKERS = mapOf("paused" to "paused", "held" to "on hold", "compute" to "no compute", "budget" to "budget")

        private fun tone(kind: Kind) = when (kind) {
            Kind.WORKING -> Tone.OK
            Kind.BETWEEN, Kind.RESTARTING, Kind.AWAITING, Kind.SCHEDULED, Kind.REVIEWING -> Tone.INFO
            Kind.BLOCKED -> Tone.WARN
            Kind.ARCHIVED -> Tone.MUTED
            Kind.ALERT -> Tone.DANGER
        }

        private fun make(kind: Kind, label: String, detail: String) = ProjectStatus(kind, label, detail, tone(kind))

        private fun q(n: Int) = if (n > 0) " $n open ${if (n == 1) "question" else "questions"} for you." else ""

        fun of(t: ThreadInfo): ProjectStatus = backend(t.status) ?: of(t.archived, t.paused, t.pendingQuestions, t.worker, t.run)

        /** The backend's status, or null when absent or malformed. A kind this client doesn't know keeps its label and
         *  tone (an alert flag reads as alert). */
        fun backend(s: StatusInfo?): ProjectStatus? {
            if (s == null || s.label.isBlank()) return null
            val kind = Kind.entries.firstOrNull { it.name.equals(s.kind, ignoreCase = true) } ?: if (s.alert) Kind.ALERT else Kind.BETWEEN
            val tone = Tone.entries.firstOrNull { it.name.equals(s.tone, ignoreCase = true) } ?: if (s.alert) Tone.DANGER else tone(kind)
            return ProjectStatus(kind, s.label.trim(), s.detail.trim(), tone)
        }

        fun of(archived: Boolean, paused: Boolean, pendingQuestions: Int, worker: WorkerInfo?, runIn: RunInfo?): ProjectStatus {
            val run = RunStates.valid(runIn)
            val reason = run?.reason ?: ""
            val ws = worker?.state?.takeIf { it.isNotEmpty() }
            val questions = if (pendingQuestions > 0) pendingQuestions else 0
            fun say(s: String) = (s + q(questions)).trim()
            val answer = { make(Kind.BLOCKED, "blocked · your answer", "Waiting for your answer:" + q(questions)) }

            if (archived) return make(Kind.ARCHIVED, "archived", "Done, and archived with your approval.")
            val blocker = if (paused) "paused" else run?.state?.takeIf { it in BLOCKERS }
            if (blocker != null) {
                val word = BLOCKERS.getValue(blocker)
                return make(Kind.BLOCKED, "blocked · $word", say(reason.ifEmpty { if (blocker == "paused") "You paused this project." else "Blocked: $word." }))
            }
            if (ws == "running") return make(Kind.WORKING, "working", say(WorkerStatus.plain(worker?.activity).ifEmpty { "A turn is in flight." }))
            if (run?.state == "approval") return make(Kind.AWAITING, "awaiting approval", say(reason.ifEmpty { "Verified done: waiting for your 'Do you approve this as done?'" }))
            if (run?.state == "scheduled") return make(Kind.SCHEDULED, if (reason.startsWith("scheduled")) reason.substringBefore(",") else "scheduled", say(reason.ifEmpty { "A timer-driven job: it runs on its schedule." }))
            // the loop counts it done, but it isn't archived (approved): neither resting nor running
            if (run?.state == "archived") return make(Kind.ALERT, "alert · not archived", say("The brain counts it done and archived, but it isn't archived (approved) here: approve the archive or give it a next step."))
            if (run?.state == "violation") return make(Kind.ALERT, "alert · not running", say(reason.ifEmpty { "Not running and no valid reason applies; the loop is fixing it." }))
            if (ws == "suspended") return make(Kind.ALERT, "alert · suspended", say(if (reason.isNotEmpty()) "The worker is suspended. $reason" else "The worker is suspended; it should be running or archived."))
            if (run?.state == "starting" || ((ws == "exited" || ws == "stopped" || ws == "new") && run?.state == "running")) {
                return make(Kind.RESTARTING, "restarting", say(reason.ifEmpty { "The loop is starting the next step." }))
            }
            if (run?.state == "running" && (ws == "idle" || ws == "background" || ws == null)) {
                if (questions > 0) return answer()
                val waiting = WorkerStatus.waitingOn(worker)
                return make(Kind.BETWEEN, "between turns", reason.ifEmpty { if (waiting.isNotEmpty()) "Between turns, waiting on ${waiting.joinToString(", ")}." else "Between turns; the next one starts soon." })
            }
            if (questions > 0) return answer()
            // nothing says it runs: the data claims a resting state, which no longer exists
            val what = if (ws == "background") "waiting" else ws ?: "no worker"
            return make(Kind.ALERT, "alert · $what", "The brain reports ${if (what == "no worker") "no worker" else "the worker $what"} and no run state; a project should be running or archived.")
        }
    }
}
