// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.coroutines.async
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
    /** The brain's live "still working" lines by lane key (event-only, never in GET control). */
    val status: Map<String, StatusLine> = emptyMap(),
)

/** One lane's `control.status`; [at] is when it last updated (ms, for the stale guard). */
data class StatusLine(val text: String, val elapsed: Int = 0, val activity: String = "", val background: Boolean = false, val at: Long = 0)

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

    /** A `control` event's data ({hold}, {inbox}, {status: {key, text, …}} / {status: {key, clear: true}}) folded into [s]. */
    fun apply(s: ControlState?, data: JsonObject, now: Long = System.currentTimeMillis()): ControlState {
        var out = s ?: ControlState()
        if ("hold" in data) out = out.copy(hold = hold(data["hold"]))
        if ("inbox" in data) {
            val i = obj(data["inbox"])
            if ("pending" in i) out = out.copy(pending = count(i, "pending"))
            if ("busy" in i) out = out.copy(busy = bool(i, "busy"))
        }
        val st = obj(data["status"])
        val key = str(st, "key")
        if (key.isNotEmpty()) out = out.copy(status = if (bool(st, "clear") || str(st, "text").isBlank()) out.status - key
            else out.status + (key to StatusLine(str(st, "text").trim(), count(st, "elapsed"), str(st, "activity"), bool(st, "background"), now)))
        return out
    }

    /** A status line with no update for this long is dropped (a lost clear). */
    const val STATUS_STALE_MS = 120_000L

    /** [s] without its status lines: all of them (a turn_end on main), or only the stale ones when [now] is given. */
    fun dropStatus(s: ControlState?, now: Long? = null): ControlState? {
        if (s == null || s.status.isEmpty()) return s
        val keep = if (now == null) emptyMap() else s.status.filterValues { now - it.at < STATUS_STALE_MS }
        return if (keep.size == s.status.size) s else s.copy(status = keep)
    }

    /** The newest owner-lane "Still working on: …" text, or null. */
    fun statusText(s: ControlState?, now: Long = System.currentTimeMillis()): String? =
        live(s, now).firstOrNull { !it.background }?.text

    /** The background lanes' texts, newest first (shown quieter). */
    fun backgroundStatus(s: ControlState?, now: Long = System.currentTimeMillis()): List<String> =
        live(s, now).filter { it.background }.map { it.text }

    private fun live(s: ControlState?, now: Long) = (s?.status?.values ?: emptyList()).filter { now - it.at < STATUS_STALE_MS }.sortedByDescending { it.at }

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

/*
 * A Stop that couldn't get through is retried on its own (the web's lib/control.ts, same rules and texts; Ari,
 * 2026-12-26: "clicked Stop and nothing happened"). Retried: 0 (unreachable or timed out), 502 (a proxy couldn't reach
 * it) and 504 (the control service was still working when the web server gave up: a repeated Stop is safe, it only
 * re-asserts the hold). Not retried: real answers (ok false, 401, 403, 409, 422) and 503 (no backend token).
 * [what] is "stop" (Stop Aetheris) or "stop-agents" (Stop all agents).
 */
const val STOP_RETRIES = 12
const val STOP_RETRY_MS = 5_000L

fun retryableStop(status: Int) = status == 0 || status == 502 || status == 504

private fun stopName(what: String) = if (what == "stop") "Stop Aetheris" else "Stop all agents"

/** What the owner sees between attempts: plain about what failed, and that it is trying again. */
fun stopRetryText(what: String, status: Int, attempt: Int, max: Int = STOP_RETRIES): String {
    val why = when (status) { 504 -> "the control service didn't finish in time"; 502 -> "the server couldn't reach Aetheris"; else -> "couldn't reach the server" }
    return "${stopName(what)} didn't get through ($why). Trying again in ${STOP_RETRY_MS / 1000} s (attempt ${attempt + 1} of $max)…"
}

fun stopGaveUpText(what: String, max: Int = STOP_RETRIES) =
    "${stopName(what)} did NOT get through after $max tries: nothing was stopped. Use the out-of-band stop: scripts/stop-aetheris on the workstation (or ssh to the VM and run .venv/bin/python -m aetheris.control_service stop)."

/** What a stop that got a real "no" says: the server's `text` / `error` when it sent one, else plain words for the status. */
fun stopErrorText(status: Int, data: JsonObject): String {
    fun s(k: String) = (data[k] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull?.trim().orEmpty()
    if (status == 401) return "You're signed out, so nothing was stopped. Sign in again, then Stop."
    if (status == 403) return s("error").takeIf { it.isNotEmpty() }?.let { "Not allowed: $it. Nothing was stopped." } ?: "Not allowed to stop from here. Nothing was stopped."
    s("text").takeIf { it.isNotEmpty() }?.let { return it }
    s("error").takeIf { it.isNotEmpty() }?.let { return it }
    if (status == 0) return "Couldn't reach the server. Nothing was stopped."
    if (status >= 500) return "The server answered $status. Nothing was confirmed stopped."
    return "That didn't work."
}

sealed class StopOutcome<out T> {
    /** The server answered (not a retryable failure): [result] is the send's own result, success or a real "no". */
    data class Answer<T>(val result: Result<T>) : StopOutcome<T>()
    data class GaveUp(val status: Int) : StopOutcome<Nothing>()
    /** The hold showed the stop took effect while a retry was pending. */
    data object Confirmed : StopOutcome<Nothing>()
}

/**
 * Send a stop; when it can't get through ([statusOf] the failure is retryable) say so via [onRetry] and try again every
 * [retryMs], up to [retries] attempts. Ends early, with no further request, when [done] says the stop already took
 * effect. Cancelling the calling coroutine (the screen went away) cancels the wait and ends the loop. Pure: tests pass
 * a fake send and sleep.
 */
suspend fun <T> stopWithRetry(
    what: String,
    send: suspend () -> Result<T>,
    statusOf: (Throwable) -> Int,
    onRetry: (String) -> Unit = {},
    done: (() -> Boolean)? = null,
    sleep: suspend (Long) -> Unit = { kotlinx.coroutines.delay(it) },
    retries: Int = STOP_RETRIES,
    retryMs: Long = STOP_RETRY_MS,
): StopOutcome<T> {
    var attempt = 1
    while (true) {
        val r = send()
        val status = r.exceptionOrNull()?.let { if (it is kotlin.coroutines.cancellation.CancellationException) throw it else statusOf(it) }
        if (status == null || !retryableStop(status)) return StopOutcome.Answer(r)
        if (done?.invoke() == true) return StopOutcome.Confirmed
        if (attempt >= retries) return StopOutcome.GaveUp(status)
        onRetry(stopRetryText(what, status, attempt, retries))
        sleep(retryMs)
        if (done?.invoke() == true) return StopOutcome.Confirmed
        attempt++
    }
}

/** A stop in flight for one target, and who wants its retry notes. */
class PendingStop<T>(val result: kotlinx.coroutines.Deferred<T>, val listeners: MutableSet<(String) -> Unit>)

/**
 * One stop per target at a time: a second Stop for a target whose stop is still pending (a double tap, the list's and
 * the main thread's buttons) joins it, gets its result and its retry notes, instead of starting a second retry loop.
 * [start] runs in [scope] (cancelled with it); the entry is removed when the stop settles.
 */
fun <T> joinStop(
    pending: MutableMap<String, PendingStop<T>>, key: String, onRetry: ((String) -> Unit)?,
    scope: kotlinx.coroutines.CoroutineScope, start: suspend (notify: (String) -> Unit) -> T,
): kotlinx.coroutines.Deferred<T> = synchronized(pending) {
    pending[key]?.let { cur ->
        if (onRetry != null) synchronized(cur.listeners) { cur.listeners.add(onRetry) }
        return cur.result
    }
    val listeners = mutableSetOf<(String) -> Unit>().apply { if (onRetry != null) add(onRetry) }
    val notify: (String) -> Unit = { t -> synchronized(listeners) { listeners.toList() }.forEach { it(t) } }
    val result = scope.async(start = kotlinx.coroutines.CoroutineStart.LAZY) { start(notify) }
    pending[key] = PendingStop(result, listeners)
    result.invokeOnCompletion { synchronized(pending) { if (pending[key]?.result === result) pending.remove(key) } }
    result.start()
    result
}
