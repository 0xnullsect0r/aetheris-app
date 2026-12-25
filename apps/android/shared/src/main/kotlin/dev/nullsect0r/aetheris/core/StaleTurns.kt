// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlin.math.roundToLong

/**
 * Open turns that are really over (apps/web/lib/stale-turns.ts, the same rules). The backend can leave a turn open:
 * its turn_start goes out before the worker starts (a start that waits for capacity, then fails), and a restart, a
 * kill or a reattach doesn't always send the turn_end. The list then rightly says "stopped" or "suspended" while the
 * thread kept showing "working". Pure, unit-tested; phone and watch use it for project threads only (the main
 * conversation runs turns side by side).
 */
object StaleTurns {
    /** How long an open turn of an agent that isn't working may stay quiet before it reads as ended. */
    const val STALE_TURN_S = 90.0

    /** How often a screen showing a project thread looks again (a turn turns stale by the clock alone). */
    const val RECHECK_MS = 30_000L

    /**
     * An open turn is over when a later turn of the same actor has ended (a project thread holds Aetheris's turns as
     * well as the worker's), or, for the worker's turns only (actor isn't "aetheris"), when the worker isn't working
     * (WorkerStatus.working) and the turn has been quiet (its newest event, or streamed delta: [liveTs]) for [STALE_TURN_S].
     */
    fun isStale(t: TurnItem, turns: List<TurnItem>, workerState: String?, nowS: Double, liveTs: Double = 0.0): Boolean {
        if (t.end != null) return false
        if (turns.any { it !== t && it.actor == t.actor && it.end != null && it.ts > t.ts }) return true
        return t.actor != "aetheris" && !WorkerStatus.working(workerState) && nowS - maxOf(t.lastTs, liveTs) > STALE_TURN_S
    }

    /**
     * [items] as an agent's thread shows them: stale open turns get an "interrupted" end, so they stop spinning,
     * count as not running and their streamed text goes. Returns [items] and [live] themselves when nothing is stale.
     */
    fun settle(items: List<Item>, live: Map<String, LiveTurn>, workerState: String?, nowS: Double): Pair<List<Item>, Map<String, LiveTurn>> {
        val turns = items.filterIsInstance<TurnItem>()
        val stale = turns.filter { isStale(it, turns, workerState, nowS, live[it.turn]?.lastTs ?: 0.0) }
        if (stale.isEmpty()) return items to live
        val done = stale.associate { t ->
            val calls = TurnItem.allCalls(t.toolSteps)
            t.key to t.copy(end = TurnEnd(
                seconds = maxOf(0.0, (t.lastTs - t.ts).roundToLong().toDouble()), thinkingSeconds = 0.0,
                toolCalls = calls.count { !it.isBash }, bashCalls = calls.count { it.isBash }, status = "interrupted", costUsd = null,
            ))
        }
        val gone = stale.map { it.turn }.toSet()
        return items.map { (it as? TurnItem)?.let { t -> done[t.key] } ?: it } to live.filterKeys { it !in gone }
    }
}
