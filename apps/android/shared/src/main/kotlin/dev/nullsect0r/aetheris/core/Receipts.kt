// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

/**
 * Message receipts and the no-reply nudge (docs/protocol.md, "Client behaviour: receipts"),
 * computed only from the timeline and the clock, so they survive background/foreground and thread
 * switches without running timers. Pure, unit-tested; phone and watch use it, and
 * apps/web/lib/receipts.ts is the same rules.
 *
 *   Sending… → Sent (echo by client_id) → Seen (a turn started after the echo) → nothing (replied)
 *   POST failed: "Not sent · Retry"
 *   Sent, no turn and no reply for 45 s (main) / 90 s (project, unless the worker is busy): "No reply yet"
 *   Seen, but the turn has had no events for 120 s: "No reply yet" (the turn stalled)
 *   The turn ended without a reply: "Finished without a reply"
 */
object Receipts {
    const val NO_REPLY_MAIN_S = 45.0
    const val NO_REPLY_PROJECT_S = 90.0
    /** A turn with no new events for this long is stalled… */
    const val STALL_S = 120.0
    /** …unless it waits on a tool call still running (a long build): then this long. */
    const val STALL_TOOL_S = 600.0

    sealed interface Entry { val ts: Double }
    /** One of the owner's own messages. */
    data class Out(val key: String, override val ts: Double, val pending: Boolean = false, val failed: Boolean = false) : Entry
    /** The input of a background turn (a system message): the next turn is its, not the owner's. */
    data class Input(override val ts: Double) : Entry
    data class Turn(val id: String, override val ts: Double, val lastTs: Double, val ended: Boolean, val openTool: Boolean = false) : Entry
    /** An assistant message (not a delivery with urgency) or a question to the owner. */
    data class Reply(override val ts: Double, val turn: String? = null) : Entry

    enum class State(val text: String) {
        SENDING("Sending…"), SENT("Sent"), SEEN("Seen"), FAILED("Not sent"),
        NO_REPLY("No reply yet"), STALLED("No reply yet"), FINISHED("Finished without a reply"),
    }

    data class Receipt(val key: String, val state: State, val project: Boolean) {
        val text get() = state.text
        val retry get() = state == State.FAILED
        val resend get() = state == State.NO_REPLY || state == State.STALLED || state == State.FINISHED
        /** "Ask Aetheris" (project threads). */
        val ask get() = project && (state == State.NO_REPLY || state == State.STALLED)
    }

    /** [receipts] to show; [nextAt]: when a shown state changes by itself (look again then), or null. */
    data class Result(val receipts: List<Receipt>, val nextAt: Double?) {
        fun of(key: String): Receipt? = receipts.firstOrNull { it.key == key }
    }

    data class Idle(val idle: Double, val limit: Double) { val stalled get() = idle >= limit }

    fun idle(lastTs: Double, openTool: Boolean, now: Double) = Idle((now - lastTs).coerceAtLeast(0.0), if (openTool) STALL_TOOL_S else STALL_S)

    /** The running turn's line when it stalled: "Stalled · no activity for 2 min", else null. */
    fun stallText(lastTs: Double, openTool: Boolean, now: Double): String? {
        val i = idle(lastTs, openTool, now)
        return if (i.stalled) "Stalled · no activity for ${(i.idle / 60).toLong().coerceAtLeast(1)} min" else null
    }

    /** "Ask Aetheris" from a project thread: the text sent to main. */
    fun askText(project: String, text: String) = "No reply from $project to: " + text.replace(Regex("\\s+"), " ").trim().take(80)

    /** Every failed message, and the newest outgoing message's state (none once replied). */
    fun compute(entries: List<Entry>, project: Boolean, workerBusy: Boolean, now: Double): Result {
        val outs = entries.filterIsInstance<Out>()
        val shown = outs.filter { it.failed }.map { Receipt(it.key, State.FAILED, project) }
        // Pending sends carry the local clock; they are newer than anything echoed.
        val latest = outs.sortedWith(compareBy<Out>({ it.pending }, { it.ts })).lastOrNull()
        if (latest == null || latest.failed) return Result(shown, null)
        if (latest.pending) return Result(shown + Receipt(latest.key, State.SENDING, project), null)

        val after = entries.filter { it !is Out && it.ts >= latest.ts }.sortedBy { it.ts }
        val mine = HashSet<String>()
        val turns = ArrayList<Turn>()
        var input = false
        for (e in after) when (e) {
            is Input -> input = true
            is Turn -> if (input) input = false else { mine += e.id; turns += e }
            else -> {}
        }
        val known = entries.filterIsInstance<Turn>().map { it.id }.toSet()
        if (after.any { it is Reply && (it.turn == null || it.turn !in known || it.turn in mine) }) return Result(shown, null)

        fun add(s: State, next: Double? = null) = Result(shown + Receipt(latest.key, s, project), next)
        turns.lastOrNull()?.let { t ->
            if (t.ended) return add(State.FINISHED)
            val i = idle(t.lastTs, t.openTool, now)
            return if (i.stalled) add(State.STALLED) else add(State.SEEN, t.lastTs + i.limit)
        }
        if (project && workerBusy) return add(State.SENT)
        val due = latest.ts + if (project) NO_REPLY_PROJECT_S else NO_REPLY_MAIN_S
        return if (now >= due) add(State.NO_REPLY) else add(State.SENT, due)
    }

    /** A thread's timeline (and its live turns, for the newest delta) → entries. */
    fun entries(items: List<Item>, live: Map<String, LiveTurn> = emptyMap()): List<Entry> = items.mapNotNull { it ->
        when (it) {
            is MessageItem -> when {
                it.role == "user" && it.source != "aetheris" -> Out(it.key, it.ts, it.pending, it.failed)
                it.role == "system" -> Input(it.ts)
                it.role == "assistant" && it.urgency == null -> Reply(it.ts, it.turn)
                else -> null
            }
            is TurnItem -> Turn(it.turn, it.ts, maxOf(it.lastTs, live[it.turn]?.lastTs ?: 0.0), !it.running, it.openTool)
            is QuestionItem -> Reply(it.ts)
            else -> null
        }
    }

    /** The whole thing for one thread. */
    fun of(items: List<Item>, live: Map<String, LiveTurn>, project: Boolean, workerState: String?, now: Double): Result =
        compute(entries(items, live), project, WorkerStatus.working(workerState), now)
}
