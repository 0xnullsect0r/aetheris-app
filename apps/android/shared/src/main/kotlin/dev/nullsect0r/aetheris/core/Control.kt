// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/** Aetheris on hold (GET control's `hold`; docs/protocol.md, "Owner controls"). */
data class HoldState(
    val active: Boolean = false,
    val since: Double? = null,
    val by: String = "",
    val reason: String = "",
    /** "flag", "directive" or "". */
    val source: String = "",
)

/** GET control: the hold, the main inbox and the agents. */
data class ControlState(
    val hold: HoldState = HoldState(),
    val busy: Boolean = false,
    val pending: Int = 0,
    val activity: String = "",
    val live: Int = 0,
    val cap: Int = 0,
)

/** POST control/hold: the new hold and, for "stop" (a hard kill of Aetheris's running turn), the short result. */
data class HoldReply(val hold: HoldState, val text: String = "")

/** POST control/stop-agents: [done] false is the preview (the 409 without confirm), [ids] who would stop / stopped. */
data class StopAgents(val done: Boolean, val ids: List<String>, val text: String = "")

/**
 * The owner's controls over Aetheris itself, pure (the web's lib/control.ts, same rules and tests): parse GET control,
 * fold `control` events ({hold} and/or {inbox}) into it, and the words the screens show.
 */
object Control {
    private fun obj(v: Any?): JsonObject = v as? JsonObject ?: JsonObject(emptyMap())
    private fun str(o: JsonObject, k: String) = (o[k] as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.contentOrNull ?: ""
    private fun bool(o: JsonObject, k: String) = (o[k] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true
    private fun count(o: JsonObject, k: String) = maxOf(0, ((o[k] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull ?: 0.0).toInt())

    fun hold(v: Any?): HoldState {
        val h = obj(v)
        val source = str(h, "source")
        return HoldState(
            active = bool(h, "active"),
            since = (h["since"] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull,
            by = str(h, "by"),
            reason = str(h, "reason"),
            source = if (source == "flag" || source == "directive") source else "",
        )
    }

    fun parse(o: JsonObject): ControlState {
        val m = obj(o["main"])
        val a = obj(o["agents"])
        return ControlState(hold(o["hold"]), bool(m, "busy"), count(m, "pending"), str(m, "activity"), count(a, "live"), count(a, "cap"))
    }

    /** A `control` event's data folded into [s]. */
    fun apply(s: ControlState?, data: JsonObject): ControlState {
        var out = s ?: ControlState()
        if ("hold" in data) out = out.copy(hold = hold(data["hold"]))
        if ("inbox" in data) {
            val i = obj(data["inbox"])
            if ("pending" in i) out = out.copy(pending = count(i, "pending"))
            if ("busy" in i) out = out.copy(busy = bool(i, "busy"))
        }
        return out
    }

    /** "Aetheris is on hold — <reason>". */
    fun holdText(h: HoldState) = "Aetheris is on hold" + (h.reason.trim().takeIf { it.isNotEmpty() }?.let { " — $it" } ?: "")

    /** "1 message waiting", "3 messages waiting"; null when nothing waits. */
    fun waitingText(s: ControlState?): String? {
        val n = s?.pending ?: 0
        return if (n > 0) "$n ${if (n == 1) "message" else "messages"} waiting" else null
    }

    /** The warning before Stop all agents, from the 409's would_stop. */
    fun stopAllText(ids: List<String>, titleOf: (String) -> String?): String {
        if (ids.isEmpty()) return "No agents are running; there is nothing to stop."
        val names = ids.map { titleOf(it) ?: it }
        return "This ends ${if (ids.size == 1) "1 agent" else "all ${ids.size} agents"} now: ${names.joinToString(", ")}. Their sessions end; a new message starts them again."
    }

    /** The 409's `would_stop`. */
    fun wouldStop(body: JsonObject): List<String> = (body["would_stop"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull } ?: emptyList()

    /**
     * The short result of Stop Aetheris (the web's stopResult). The control service (tried first by the web's
     * /api/a proxy) answers {ok, path: "brain"|"forced", killed: [pids], restarted, text}: its `text` says what
     * happened and is shown as it is. The orchestrator's own route answers {killed: boolean, tools, dropped}; an
     * older backend only a hold: "Stopped."
     */
    fun stopResult(o: JsonObject): String {
        text(o)?.let { return it }
        val k = (o["killed"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return "Stopped."
        if (!k) return "Nothing was running."
        val tools = count(o, "tools")
        val dropped = count(o, "dropped")
        return listOfNotNull(
            "Stopped.",
            if (tools > 0) "$tools tool call${if (tools == 1) "" else "s"} aborted." else null,
            if (dropped > 0) "$dropped queued message${if (dropped == 1) "" else "s"} dropped." else null,
        ).joinToString(" ")
    }

    /** The short result of Resume: the control service's `text` (e.g. the hold was cleared in the database), else "Resumed." */
    fun resumeResult(o: JsonObject): String = text(o) ?: "Resumed."

    /**
     * Why a 200 control answer is really a failure, or null: the control service answers `ok: false` when it could do
     * nothing (Stop Aetheris) or processes are left (Stop all agents), and its `text` says why (as the web shows it).
     */
    fun failure(o: JsonObject): String? {
        if ((o["ok"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull != false) return null
        return text(o) ?: str(o, "error").trim().ifEmpty { "That didn't work." }
    }

    private fun text(o: JsonObject): String? = str(o, "text").trim().ifEmpty { null }

    /** A worker a list row may offer Stop for: it has a live process. */
    fun stoppable(state: String?) = state == "running" || state == "background" || state == "idle"
}
