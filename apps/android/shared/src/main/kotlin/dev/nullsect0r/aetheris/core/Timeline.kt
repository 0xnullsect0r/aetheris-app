// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import java.util.TreeMap

/* ------------------------------------------------------------------ the chat model */

/** One row of a thread's chat, oldest first. */
sealed interface Item {
    val key: String
    val ts: Double
}

data class MessageItem(
    override val key: String,
    val eventId: Long?,
    override val ts: Double,
    val role: String,
    val text: String,
    val source: String?,
    val clientId: String?,
    val turn: String?,
    /** Optimistic (not yet echoed by the server). */
    val pending: Boolean = false,
    val failed: Boolean = false,
    /** Images under the text (data.attachments; for a pending send, the uploaded ones). */
    val attachments: List<Attachment> = emptyList(),
    /** Set on deliveries outside a reply (notify, digests); such a message is not a reply. */
    val urgency: String? = null,
    /** Who wrote it, as the backend signs it (data.sender_tag): "Sam", "Sam's Claude", "Launcher (agent)". */
    val senderTag: String? = null,
    /** data.actor.type: owner | guest | guest_agent | agent | aetheris (null when absent or unknown). */
    val actorType: String? = null,
    val actorName: String? = null,
    /** Addressing (data.reply_to, to, addresses, to_names, to_all). */
    val replyTo: Party? = null,
    val to: String? = null,
    val addresses: List<String> = emptyList(),
    val toNames: List<String> = emptyList(),
    val toAll: Boolean = false,
) : Item {
    /** The owner's own message; a guest's (or a guest AI's) message written into this thread is not. */
    val mine get() = role == "user" && !Sender.fromOthers(this)
}

/** A party of a message's addressing or authorship ({type, id, name}). */
data class Party(val type: String, val name: String, val id: String? = null)

/** Who wrote a message and whom it is addressed to (the web's fromOthers / senderLabel / toTag). */
object Sender {
    val ACTOR_TYPES = setOf("owner", "guest", "guest_agent", "agent", "aetheris")

    /**
     * `to` values that aren't someone to name (the web's NO_TARGET): the old rooms' "room", the composer's "worker", and
     * the orchestrator's "agent" (a guest's message for the thread's agent) and "people" (`addresses` names them).
     */
    private val NO_TARGET = setOf("room", "worker", "agent", "people", "everyone", "all")

    /**
     * Written by someone other than the owner: a guest or a guest's AI. source "group" is what a guest's post carries
     * (and what messages moved from the old rooms keep), so a non-owner actor with it is someone else's too.
     */
    fun fromOthers(m: MessageItem): Boolean =
        m.actorType == "guest" || m.actorType == "guest_agent" ||
            (m.source in setOf("group", "guest") && m.actorType != null && m.actorType != "owner")

    /** Who wrote it, for a message from someone else: "Sam", "Sam's Claude · AI". */
    fun label(m: MessageItem): String {
        val name = m.senderTag?.takeIf { it.isNotBlank() } ?: m.actorName?.takeIf { it.isNotBlank() }
            ?: when (m.actorType) { "owner" -> "Owner"; "guest_agent" -> "Guest's AI"; else -> "Guest" }
        return if (m.actorType == "guest_agent" && !Regex("\\bAI\\b").containsMatchIn(name)) "$name · AI" else name
    }

    /** Written by one of the owner's agents: its worker's reply, or its ping to guests (ping_guest: agent_ping). */
    fun byAgent(m: MessageItem): Boolean = m.source == "worker" || m.source == "agent_ping" || m.actorType == "agent"

    /**
     * Who a message is from, for a row's header: "You", "Sam", "Sam's Claude · AI", "Worker", "Aetheris",
     * "Aetheris → worker" (what Aetheris writes to a worker). The phone upper-cases it.
     */
    fun who(m: MessageItem): String = when {
        m.role == "user" && m.source == "aetheris" -> "Aetheris → worker"
        m.role == "user" && fromOthers(m) -> label(m)
        m.role == "user" -> "You"
        byAgent(m) -> "Worker"
        else -> "Aetheris"
    }

    /**
     * The small "to …" tag, seen by the owner: "to you" for a reply to the owner, else "to Sam", "to Sam's Claude".
     * From reply_to; else to_all / to_names / addresses (an agent's or Aetheris's ping names people even without an
     * actor); the raw `to` only for a message with an actor. Null: nothing to show.
     */
    fun toTag(m: MessageItem): String? {
        m.replyTo?.let { r ->
            if (r.type == "owner") return "to you"
            if (r.name.isNotBlank()) return "to ${r.name}"
        }
        if (m.actorType == null && m.addresses.isEmpty() && m.toNames.isEmpty()) return null
        if (m.toAll) return "to everyone"
        if (m.toNames.isNotEmpty()) return "to ${m.toNames.joinToString(", ")}"
        if (m.addresses.isNotEmpty()) return "to ${m.addresses.joinToString(", ")}"
        if (m.actorType == null) return null
        val to = m.to?.takeIf { it.isNotBlank() && it.lowercase() !in NO_TARGET } ?: return null
        return "to ${if (to == "aetheris") "Aetheris" else to}"
    }

    internal fun party(v: JsonElement?): Party? {
        val o = v as? JsonObject ?: return null
        val type = text(o["type"]).orEmpty()
        val name = text(o["name"]).orEmpty()
        if (type.isEmpty() && name.isEmpty()) return null
        return Party(type, name, text(o["id"]))
    }

    internal fun names(v: JsonElement?): List<String> =
        (v as? JsonArray)?.mapNotNull { x -> (if (x is JsonObject) party(x)?.name else text(x))?.takeIf { it.isNotBlank() } }?.take(20) ?: emptyList()

    private fun text(v: JsonElement?): String? = (v as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

    /** The authorship and addressing fields of a message event, onto [m]. */
    internal fun parse(m: MessageItem, e: Event): MessageItem {
        val actor = party(e.data["actor"])
        return m.copy(
            senderTag = e.str("sender_tag")?.takeIf { it.isNotBlank() },
            actorType = actor?.type?.takeIf { it in ACTOR_TYPES },
            actorName = actor?.name?.takeIf { it.isNotBlank() },
            replyTo = party(e.data["reply_to"]),
            to = e.str("to")?.takeIf { it.isNotBlank() },
            addresses = names(e.data["addresses"]),
            toNames = names(e.data["to_names"]),
            toAll = (e.data["to_all"] as? JsonPrimitive)?.booleanOrNull == true,
        )
    }
}

data class TurnEnd(
    val seconds: Double,
    val thinkingSeconds: Double,
    val toolCalls: Int,
    val bashCalls: Int,
    val status: String,
    val costUsd: Double?,
)

sealed interface Step
data class ThinkingStep(val block: Int, val text: String, val seconds: Double) : Step
data class ToolResult(val output: String, val isError: Boolean, val truncated: Boolean, val attachments: List<Attachment> = emptyList())
data class ToolStep(
    val callId: String,
    val name: String,
    val kind: String,
    val summary: String,
    val input: JsonObject,
    val parent: String?,
    val result: ToolResult?,
    val children: List<ToolStep> = emptyList(),
) : Step {
    val isBash get() = kind == "bash"
    /** The command of a Bash call (input.command), else null. */
    val command: String? get() = (input["command"] as? JsonPrimitive)?.contentOrNull
}

data class TurnItem(
    override val key: String,
    val turn: String,
    val actor: String?,
    val label: String?,
    override val ts: Double,
    val steps: List<Step>,
    val end: TurnEnd?,
    /** A later turn of the same actor started without this one's turn_end: it is over. */
    val superseded: Boolean = false,
    /** The newest persisted event of this turn (live deltas: [LiveTurn.lastTs]); see [Receipts]. */
    val lastTs: Double = ts,
) : Item {
    /** A tool call without its result yet (a long build): the turn is waiting, not stalled. */
    val openTool: Boolean get() = allCalls(toolSteps).any { it.result == null }
    val running get() = end == null && !superseded
    val toolSteps: List<ToolStep> get() = steps.filterIsInstance<ToolStep>()
    val thinkingSteps: List<ThinkingStep> get() = steps.filterIsInstance<ThinkingStep>()

    /** The collapsed line ("Thought for 12 s, ran 3 tool calls and 1 bash script"). */
    fun summary(): String {
        end?.let { return TurnSummary.text(it.thinkingSeconds, it.toolCalls, it.bashCalls, it.seconds, it.status) }
        val all = allCalls(toolSteps)
        return TurnSummary.text(thinkingSteps.sumOf { it.seconds }, all.count { !it.isBash }, all.count { it.isBash }, 0.0, null)
    }

    /** The newest call (any depth), for the running row's activity line. */
    fun lastCall(): ToolStep? = allCalls(toolSteps).lastOrNull()

    companion object {
        fun allCalls(steps: List<ToolStep>): List<ToolStep> = steps.flatMap { listOf(it) + allCalls(it.children) }
    }
}

data class QuestionItem(
    override val key: String,
    val qid: String,
    override val ts: Double,
    val question: String,
    val options: List<String>,
    val project: String?,
    val workerId: String?,
    val urgency: String?,
    val answer: String? = null,
    val answeredBy: String? = null,
) : Item {
    val answered get() = answer != null
}

data class SystemItem(override val key: String, override val ts: Double, val text: String, val level: String) : Item

/* ------------------------------------------------------------------ summary text */

object TurnSummary {
    /** "12 s", "1 min 5 s", "2 min". */
    fun duration(seconds: Double): String {
        val s = Math.round(seconds).coerceAtLeast(if (seconds > 0) 1 else 0)
        if (s < 60) return "$s s"
        val m = s / 60
        val r = s % 60
        return if (r == 0L) "$m min" else "$m min $r s"
    }

    private fun count(n: Int, one: String, many: String) = "$n ${if (n == 1) one else many}"

    /**
     * The finished turn's line, zero parts left out:
     *   "Thought for 12 s, ran 3 tool calls and 1 bash script" · "Thought for 4 s" · "Ran 2 tool calls"
     * With neither thinking nor calls: "Worked for 3 s" (or "Done"). An interrupted or failed turn
     * says so at the end.
     */
    fun text(thinkingSeconds: Double, toolCalls: Int, bashCalls: Int, seconds: Double, status: String?): String {
        val ran = listOfNotNull(
            if (toolCalls > 0) count(toolCalls, "tool call", "tool calls") else null,
            if (bashCalls > 0) count(bashCalls, "bash script", "bash scripts") else null,
        ).joinToString(" and ")
        val thought = if (thinkingSeconds > 0) "Thought for ${duration(thinkingSeconds)}" else null
        val base = when {
            thought != null && ran.isNotEmpty() -> "$thought, ran $ran"
            thought != null -> thought
            ran.isNotEmpty() -> "Ran $ran"
            seconds > 0 -> "Worked for ${duration(seconds)}"
            else -> "Done"
        }
        return base + when (status) {
            "interrupted" -> " · interrupted"
            "error" -> " · ended with an error"
            else -> ""
        }
    }
}

/* ------------------------------------------------------------------ the reducer */

/** Streaming text of a running turn: block index → text so far. */
data class LiveTurn(val thinking: Map<Int, String> = emptyMap(), val text: Map<Int, String> = emptyMap(), val lastTs: Double = 0.0) {
    val thinkingText get() = thinking.toSortedMap().values.joinToString("\n\n")
    val replyText get() = text.toSortedMap().values.joinToString("\n\n")
    val empty get() = thinking.isEmpty() && text.isEmpty()
}

/** What [ThreadStore.apply] changed: nothing, only live text, or the timeline. */
enum class Change { NONE, LIVE, TIMELINE }

/**
 * One thread's events → its chat (docs/protocol.md). Persisted events are kept by id (so a page,
 * a stream replay and a reconnect can overlap freely); deltas go to [live]; messages the owner
 * sent from this phone wait in [pending] until the server echoes their client_id.
 * Pure Kotlin, unit-tested; the UI layer holds one per open thread.
 */
class ThreadStore(val threadId: String) {
    private val events = TreeMap<Long, Event>()
    private val live = HashMap<String, LiveTurn>()
    private val liveOnlyTurns = LinkedHashMap<String, Double>()
    private val pending = ArrayList<MessageItem>()

    var timeline: List<Item> = emptyList()
        private set
    /** The activity feed of this thread (core/Activity.kt), newest first; never part of [timeline]. */
    var activity: List<ActivityEntry> = emptyList()
        private set
    /** More history before [oldestId] on the server. */
    var more: Boolean = true
    val oldestId: Long? get() = events.firstEntry()?.key
    val newestId: Long? get() = events.lastEntry()?.key
    val size get() = events.size

    /** Holds the persisted event [id] already. */
    fun has(id: Long): Boolean = events.containsKey(id)

    fun live(turn: String): LiveTurn? = live[turn]
    fun liveTurns(): Map<String, LiveTurn> = HashMap(live)

    /** A page from GET events (oldest first). [olderPage]: it came from paging backwards. */
    fun addPage(page: List<Event>, more: Boolean, olderPage: Boolean = true): Change {
        if (olderPage || events.isEmpty()) this.more = more
        var changed = false
        for (e in page) if (e.thread == threadId && e.id != null && events.put(e.id, e) == null) {
            settle(e)
            changed = true
        }
        if (changed) rebuild()
        return if (changed) Change.TIMELINE else Change.NONE
    }

    /** One event from the stream. */
    fun apply(e: Event): Change {
        if (e.thread != threadId) return Change.NONE
        if (e.id == null) return applyLive(e)
        if (events.containsKey(e.id)) return Change.NONE
        events[e.id] = e
        settle(e)
        rebuild()
        return Change.TIMELINE
    }

    /** Forget everything (a stream `reset`). */
    fun clear() {
        events.clear(); live.clear(); liveOnlyTurns.clear(); more = true
        rebuild()
    }

    // Optimistic sends
    fun addPending(text: String, clientId: String, ts: Double, attachments: List<Attachment> = emptyList()) {
        pending += MessageItem("c$clientId", null, ts, "user", text, "app", clientId, null, pending = true, attachments = attachments)
        rebuild()
    }

    fun failPending(clientId: String) {
        val i = pending.indexOfFirst { it.clientId == clientId }
        if (i >= 0) { pending[i] = pending[i].copy(failed = true); rebuild() }
    }

    fun retryPending(clientId: String): MessageItem? {
        val i = pending.indexOfFirst { it.clientId == clientId }
        if (i < 0) return null
        pending[i] = pending[i].copy(failed = false)
        rebuild()
        return pending[i]
    }

    fun dropPending(clientId: String) {
        if (pending.removeAll { it.clientId == clientId }) rebuild()
    }

    fun pendingCount() = pending.size

    /** The newest [n] persisted events, oldest first (what an offline cache keeps). */
    fun recent(n: Int): List<Event> = events.values.toList().takeLast(n)

    /** Persisted events retire live text and pending sends. */
    private fun settle(e: Event) {
        val t = e.turn
        when (e.kind) {
            "message" -> {
                e.str("client_id")?.let { cid -> pending.removeAll { it.clientId == cid } }
                if (t != null && e.str("role") == "assistant") live[t]?.let { live[t] = it.copy(text = emptyMap()) }
            }
            // A block of null could not be matched to its deltas: it supersedes all streamed thinking.
            "thinking" -> if (t != null) live[t]?.let { live[t] = it.copy(thinking = if (e.num("block") == null) emptyMap() else it.thinking - e.int("block")) }
            "turn_end" -> if (t != null) { live.remove(t) }
            "turn_start" -> if (t != null) liveOnlyTurns.remove(t)
        }
        if (t != null && live[t]?.empty == true) live.remove(t)
        if (t != null && e.kind != "message") liveOnlyTurns.remove(t)
    }

    private fun applyLive(e: Event): Change {
        val t = e.turn ?: return Change.NONE
        val block = e.int("block")
        val piece = e.str("text") ?: ""
        val cur = live[t] ?: LiveTurn()
        live[t] = when (e.kind) {
            "thinking_delta" -> cur.copy(thinking = cur.thinking + (block to (cur.thinking[block].orEmpty() + piece)), lastTs = maxOf(cur.lastTs, e.ts))
            "text_delta" -> cur.copy(text = cur.text + (block to (cur.text[block].orEmpty() + piece)), lastTs = maxOf(cur.lastTs, e.ts))
            else -> return Change.NONE
        }
        // A delta for a turn whose turn_start we don't hold: show a running row for it.
        if (timeline.none { it is TurnItem && it.turn == t }) {
            liveOnlyTurns.getOrPut(t) { e.ts }
            rebuild()
            return Change.TIMELINE
        }
        return Change.LIVE
    }

    private fun rebuild() {
        // Held by id (pages and the stream overlap by id; paging older asks before=[oldestId]) but shown by time:
        // messages moved from the old rooms got new ids and kept their original ts.
        val items = Timeline.build(Timeline.byTime(events.values))
        val known = items.filterIsInstance<TurnItem>().map { it.turn }.toSet()
        val extra = liveOnlyTurns.filterKeys { it !in known }.map { (t, ts) -> TurnItem("t$t", t, null, null, ts, emptyList(), null) }
        timeline = items + extra + pending
        activity = Activity.feed(events.values)
    }
}

/** Persisted events → chat items. */
object Timeline {
    /** worker_state lines worth a system line; running/idle are already told by the turn rows. */
    private val NOTABLE_STATES = setOf("suspended", "exited", "stopped", "new", "paused")

    private class TurnB(val turn: String, val ts: Double, var actor: String?, var label: String?) {
        val thinking = LinkedHashMap<Int, ThinkingStep>()
        val order = ArrayList<Any>() // Int (thinking block) or String (call id), in arrival order
        val calls = LinkedHashMap<String, Event>()
        val results = HashMap<String, ToolResult>()
        var end: TurnEnd? = null
        var superseded = false
        var lastTs = ts

        fun build(): TurnItem {
            val made = HashMap<String, ToolStep>()
            fun step(id: String): ToolStep {
                made[id]?.let { return it }
                val e = calls.getValue(id)
                val kids = calls.filter { (k, v) -> k != id && v.str("parent") == id }.keys.map { step(it) }
                return ToolStep(
                    callId = id, name = e.str("name") ?: "tool", kind = e.str("kind") ?: "tool",
                    summary = e.str("summary") ?: "", input = e.obj("input"), parent = e.str("parent"),
                    result = results[id], children = kids,
                ).also { made[id] = it }
            }
            val steps = order.mapNotNull { o ->
                when (o) {
                    is Int -> thinking[o]
                    is String -> {
                        val parent = calls[o]?.str("parent")
                        if (parent != null && calls.containsKey(parent)) null else step(o)
                    }
                    else -> null
                }
            }
            return TurnItem("t$turn", turn, actor, label, ts, steps, end, superseded, lastTs)
        }
    }

    /** [events] by ts, ties by id (a stable sort: events without an id keep their place among equal ts). */
    fun byTime(events: Collection<Event>): List<Event> = events.sortedWith(compareBy<Event> { it.ts }.thenBy { it.id ?: Long.MAX_VALUE })

    /** A message event as a chat message (search hits outside the timeline). */
    fun message(e: Event): MessageItem = Sender.parse(MessageItem(
        "m${e.id}", e.id, e.ts, e.str("role") ?: "system", e.str("text") ?: "",
        e.str("source"), e.str("client_id"), e.turn, attachments = e.attachments(), urgency = e.str("urgency"),
    ), e)

    /** Persisted [events], in the order given (a [ThreadStore] passes them [byTime]). */
    fun build(events: Collection<Event>): List<Item> {
        val out = ArrayList<Any>() // Item or TurnB, in order
        val turns = HashMap<String, TurnB>()
        val questions = HashMap<String, Int>()

        fun turnOf(e: Event): TurnB {
            val t = e.turn ?: "?${e.id}"
            return turns.getOrPut(t) { TurnB(t, e.ts, null, null).also { out += it } }
        }

        for (e in events) {
            if (Internal.isInternal(e)) continue   // injected/system turns never render (core/Internal.kt)
            if (Activity.isActivity(e)) continue   // system notices go to the activity feed (core/Activity.kt)
            e.turn?.let { t -> turns[t]?.let { if (e.ts > it.lastTs) it.lastTs = e.ts } }
            when (e.kind) {
                "message" -> out += message(e)
                "turn_start" -> {
                    val actor = e.str("actor")
                    turns.values.filter { it.end == null && !it.superseded && it.actor == actor }.forEach { it.superseded = true }
                    val b = turns[e.turn ?: ""]
                    if (b != null) { b.actor = actor; b.label = e.str("label") } else {
                        val nb = TurnB(e.turn ?: "?${e.id}", e.ts, actor, e.str("label"))
                        turns[nb.turn] = nb
                        out += nb
                    }
                }
                "thinking" -> {
                    val b = turnOf(e)
                    val block = if (e.num("block") == null) -(e.id ?: 0L).toInt() - 1 else e.int("block")
                    if (!b.thinking.containsKey(block)) b.order += block
                    b.thinking[block] = ThinkingStep(block, e.str("text") ?: "", e.num("seconds") ?: 0.0)
                }
                "tool_call" -> {
                    val b = turnOf(e)
                    val id = e.str("call_id") ?: "?${e.id}"
                    if (!b.calls.containsKey(id)) b.order += id
                    b.calls[id] = e
                }
                "tool_result" -> {
                    val b = turnOf(e)
                    val id = e.str("call_id") ?: continue
                    b.results[id] = ToolResult(e.str("output") ?: "", e.bool("is_error"), e.bool("truncated"), e.attachments())
                }
                "turn_end" -> turnOf(e).end = TurnEnd(
                    e.num("seconds") ?: 0.0, e.num("thinking_seconds") ?: 0.0, e.int("tool_calls"), e.int("bash_calls"),
                    e.str("status") ?: "done", e.num("cost_usd"),
                )
                "question" -> {
                    val qid = e.str("qid") ?: continue
                    questions[qid] = out.size
                    out += QuestionItem(
                        "q$qid", qid, e.ts, e.str("question") ?: "", e.strings("options"),
                        e.str("project"), e.str("worker_id"), e.str("urgency"),
                    )
                }
                "question_answered" -> {
                    val i = questions[e.str("qid") ?: continue] ?: continue
                    out[i] = (out[i] as QuestionItem).copy(answer = e.str("answer") ?: "", answeredBy = e.str("by"))
                }
                "notice" -> out += SystemItem("s${e.id}", e.ts, e.str("text") ?: "", e.str("level") ?: "info")
                "worker_state" -> {
                    val state = e.str("state") ?: continue
                    if (state in NOTABLE_STATES) out += SystemItem("s${e.id}", e.ts, WorkerWords.line(state, e.str("project")), "info")
                }
            }
        }
        return out.map { if (it is TurnB) it.build() else it as Item }
    }
}

/** Words for worker states (chips and system lines). */
object WorkerWords {
    fun state(s: String?): String = when (s) {
        "running" -> "Running"
        "background" -> "Waiting"
        "idle" -> "Idle"
        "suspended" -> "Suspended"
        "exited" -> "Exited"
        "stopped" -> "Stopped"
        "new" -> "Starting"
        "paused" -> "Paused"
        null, "" -> "No worker"
        else -> s.replaceFirstChar { it.uppercase() }
    }

    fun line(state: String, project: String?): String {
        val who = if (project.isNullOrBlank()) "Worker" else "$project worker"
        return when (state) {
            "suspended" -> "$who suspended; it resumes with the next message"
            "exited" -> "$who exited"
            "stopped" -> "$who stopped"
            "new" -> "$who starting"
            "paused" -> "$who paused"
            else -> "$who ${state(state).lowercase()}"
        }
    }
}
