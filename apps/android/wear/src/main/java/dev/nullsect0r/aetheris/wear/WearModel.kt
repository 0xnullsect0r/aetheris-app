// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.Gerunds
import dev.nullsect0r.aetheris.core.InstanceUrl
import dev.nullsect0r.aetheris.core.Item
import dev.nullsect0r.aetheris.core.Markdown
import dev.nullsect0r.aetheris.core.MdCode
import dev.nullsect0r.aetheris.core.MdHeading
import dev.nullsect0r.aetheris.core.MdList
import dev.nullsect0r.aetheris.core.MdParagraph
import dev.nullsect0r.aetheris.core.MdQuote
import dev.nullsect0r.aetheris.core.MdRule
import dev.nullsect0r.aetheris.core.MdTable
import dev.nullsect0r.aetheris.core.MessageItem
import dev.nullsect0r.aetheris.core.PairCode
import dev.nullsect0r.aetheris.core.QuestionItem
import dev.nullsect0r.aetheris.core.TurnItem
import dev.nullsect0r.aetheris.core.Receipts
import dev.nullsect0r.aetheris.core.RunStates
import dev.nullsect0r.aetheris.core.Sender
import dev.nullsect0r.aetheris.core.StaleTurns
import dev.nullsect0r.aetheris.core.TurnSummary
import dev.nullsect0r.aetheris.core.WorkerStatus
import dev.nullsect0r.aetheris.net.RunInfo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.WorkerInfo
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** What the watch shows, from the shared models. Pure, unit-tested. */
object WearModel {
    /** Default quick replies (editable on the watch: Settings → Quick replies). */
    val QUICK = listOf("Yes", "No", "Go ahead", "Status?", "Stop", "Thanks")

    /** Quick replies for a thread: an open question's options first, then the owner's list. */
    fun quickReplies(question: QuestionItem?, custom: List<String>): List<String> =
        ((question?.takeIf { !it.answered }?.options ?: emptyList()) + custom.ifEmpty { QUICK }).distinct()

    /** Markdown → plain text for a small screen: code blocks become "[code]", lists keep a dash. */
    fun plain(md: String): String = Markdown.parse(md).joinToString("\n") { b ->
        when (b) {
            is MdHeading -> inline(b.text)
            is MdParagraph -> inline(b.text)
            is MdCode -> "[code]"
            is MdList -> b.items.joinToString("\n") { "- " + inline(it.text) }
            is MdQuote -> inline(b.text)
            MdRule -> ""
            is MdTable -> "[table]"
        }
    }.replace(Regex("\n{3,}"), "\n\n").trim()

    private fun inline(s: String) = Markdown.inline(s).joinToString("") { it.text }

    /** Long messages start folded; tap to read the rest. */
    const val FOLD = 280

    fun folded(text: String, open: Boolean): String = if (open || text.length <= FOLD) text else text.take(FOLD).trimEnd() + "…"

    /** "now", "5 min", "3 h", "2 d": short, under a bubble. */
    fun ago(ts: Double, nowS: Double): String {
        val s = (nowS - ts).toLong().coerceAtLeast(0)
        return when {
            s < 60 -> "now"
            s < 3600 -> "${s / 60} min"
            s < 86400 -> "${s / 3600} h"
            else -> "${s / 86400} d"
        }
    }

    /** A message as one bubble: who, text, time and images. */
    data class Bubble(
        val key: String, val mine: Boolean, val who: String, val text: String,
        val ts: Double = 0.0, val attachments: List<Attachment> = emptyList(),
    ) {
        val images get() = attachments.size
    }

    /** One row of the conversation: a message, or a finished turn's line. */
    sealed interface Row { val key: String }
    data class Msg(val b: Bubble) : Row { override val key get() = b.key }
    data class Turn(override val key: String, val line: String) : Row

    /** A thread's items with an agent's stale open turns ended as interrupted (core/StaleTurns.kt); the main thread as is. */
    fun settled(items: List<Item>, isMain: Boolean, workerState: String?, nowS: Double): List<Item> =
        if (isMain) items else StaleTurns.settle(items, emptyMap(), workerState, nowS).first

    /** Messages and finished turns, oldest first, the last [n] (all loaded ones by default). */
    fun rows(items: List<Item>, n: Int = Int.MAX_VALUE): List<Row> = items.mapNotNull { i ->
        when (i) {
            is MessageItem -> if (i.role == "system") null else Msg(bubble(i))
            is TurnItem -> if (i.running) null else Turn(i.key, turnLine(i))
            else -> null
        }
    }.takeLast(n)

    /** The last [n] messages as bubbles (oldest first). */
    fun bubbles(items: List<Item>, n: Int = 20): List<Bubble> =
        items.filterIsInstance<MessageItem>().filter { it.role != "system" }.takeLast(n).map(::bubble)

    private fun bubble(m: MessageItem): Bubble {
        return Bubble(m.key, m.mine && m.source != "aetheris", Sender.who(m), plain(m.text), m.ts, m.attachments)
    }

    /** A finished turn in one short line: "Worked 2 min · 5 steps". */
    fun turnLine(t: TurnItem): String {
        val steps = t.end?.let { it.toolCalls + it.bashCalls }?.takeIf { it > 0 } ?: TurnItem.allCalls(t.toolSteps).size
        val secs = t.end?.seconds ?: 0.0
        val head = if (secs > 0) "Worked ${TurnSummary.duration(secs)}" else "Worked"
        val tail = if (steps > 0) " · $steps ${if (steps == 1) "step" else "steps"}" else ""
        val status = when (t.end?.status) { "interrupted" -> " · stopped"; "error" -> " · failed"; else -> "" }
        return head + tail + status
    }

    /**
     * The calm status line of the running turn ("Pondering… 12 s"), or null when nothing runs. A
     * [worker] that runs with no open turn here (it began before the replay window) still gets the
     * working line ("Combobulating…"), so the header and the conversation agree.
     */
    fun status(items: List<Item>, nowS: Double, worker: WorkerInfo? = null): String? {
        val t = items.filterIsInstance<TurnItem>().lastOrNull { it.running }
            ?: return if (WorkerStatus.needsLiveRow(worker, items)) "${Gerunds.at(0)}…" else null
        // No new events for 2 min: it stopped making progress (core/Receipts.kt).
        Receipts.stallText(t.lastTs, t.openTool, nowS)?.let { return it }
        val elapsed = (nowS - t.ts).toLong().coerceAtLeast(0)
        return "${Gerunds.at(elapsed)}… ${TurnSummary.duration(elapsed.toDouble())}"
    }

    /** The running turn has gone quiet ([status] then says so, calmly). */
    fun stalled(items: List<Item>, nowS: Double): Boolean =
        items.filterIsInstance<TurnItem>().lastOrNull { it.running }?.let { Receipts.stallText(it.lastTs, it.openTool, nowS) != null } ?: false

    /** The watch's receipt chip under the owner's last message: "Sent", "No reply yet", "Not sent". */
    fun receipts(items: List<Item>, isMain: Boolean, workerState: String?, nowS: Double): Receipts.Result =
        Receipts.of(items, emptyMap(), !isMain, workerState, nowS)

    /** What the running turn is doing now: its newest tool call's summary ("pnpm test"), else the worker's own step. */
    fun runningStep(items: List<Item>, worker: WorkerInfo? = null): String? {
        val t = items.filterIsInstance<TurnItem>().lastOrNull { it.running }
        if (t != null) return t.lastCall()?.let { c -> c.summary.ifBlank { c.name } }
        return if (WorkerStatus.needsLiveRow(worker, items)) activityStep(worker?.activity) else null
    }

    /** The quiet last line while the worker waits on background work, or null. */
    fun backgroundNote(worker: WorkerInfo?, nowS: Double): String? =
        if (WorkerStatus.normalize(worker?.state) == "background") WorkerStatus.footer(worker, nowS) else null

    /** One line of a finished turn's timeline: what kind of step, and what it did (no output). */
    data class StepLine(val kind: String, val text: String, val failed: Boolean = false, val depth: Int = 0)

    /** A turn as a short list of step summaries: thinking, each tool call (sub-agents' indented). */
    fun steps(t: TurnItem): List<StepLine> {
        val out = ArrayList<StepLine>()
        fun call(c: dev.nullsect0r.aetheris.core.ToolStep, depth: Int) {
            val kind = when (c.kind) { "bash" -> "Shell"; "agent" -> "Agent"; "mcp" -> "Tool"; else -> c.name.ifBlank { "Tool" } }
            val text = c.summary.ifBlank { c.command?.lineSequence()?.firstOrNull() ?: c.name }.let { if (it.length > 90) it.take(89).trimEnd() + "…" else it }
            out += StepLine(kind, text, c.result?.isError == true, depth)
            c.children.forEach { call(it, depth + 1) }
        }
        for (s in t.steps) when (s) {
            is dev.nullsect0r.aetheris.core.ThinkingStep -> out += StepLine("Thought", if (s.seconds > 0) "for ${TurnSummary.duration(s.seconds)}" else "a moment")
            is dev.nullsect0r.aetheris.core.ToolStep -> call(s, 0)
            else -> {}
        }
        return out
    }

    /**
     * A running worker's current step for the home list, from its activity line
     * ("9 steps this turn, last activity 0 min ago: `Bash` pnpm test" → "pnpm test…"), or null.
     */
    fun projectStep(t: ThreadInfo, nowS: Double = System.currentTimeMillis() / 1000.0): String? {
        val w = t.worker
        // Background: "In background · cargo test, gh run watch" (calm, not a step in flight).
        if (WorkerStatus.normalize(w?.state) == "background") {
            val waiting = WorkerStatus.waitingOn(w)
            return "In background · " + (if (waiting.isNotEmpty()) waiting.joinToString(", ") else WorkerStatus.backgroundLine(w, nowS).replaceFirstChar { it.lowercase() })
        }
        if (w?.state != "running") return null
        return activityStep(w.activity)
    }

    /** "9 steps this turn, last activity 0 min ago: `Bash` pnpm test" → "pnpm test…", or null. */
    fun activityStep(activity: String?): String? {
        val a = activity?.trim().orEmpty()
        if (a.isEmpty()) return null
        val tail = a.substringAfterLast(": ", a).trim()
        val m = Regex("^`([^`]+)`\\s*(.*)$").matchEntire(tail)
        val what = (if (m != null) m.groupValues[2].ifBlank { m.groupValues[1] } else tail).replace("`", "").lineSequence().firstOrNull().orEmpty().trim()
        if (what.isEmpty() || Regex("^\\d+ steps?( this turn)?$").matches(what)) return null
        return (if (what.length > 36) what.take(35).trimEnd() else what) + "…"
    }

    /** The complication's long text: "1 question · 2 working", or "All quiet". */
    fun longText(counts: Pair<Int, Int>): String = listOfNotNull(
        counts.second.takeIf { it > 0 }?.let { "$it ${if (it == 1) "question" else "questions"}" },
        counts.first.takeIf { it > 0 }?.let { "$it working" },
    ).joinToString(" · ").ifEmpty { "All quiet" }

    /** The control actions a project offers from the home list (long-press). */
    fun controls(t: ThreadInfo): List<String> = buildList {
        if (t.archived) return@buildList
        if (t.running) add("interrupt")
        add(if (t.paused) "resume" else "pause")
    }

    fun controlLabel(action: String) = when (action) {
        "interrupt" -> "Interrupt"
        "pause" -> "Pause"
        "resume" -> "Resume"
        else -> action.replaceFirstChar { it.uppercase() }
    }

    /** The confirm dialog: a title that asks ("Pause lapboard?") and what it will do. */
    fun controlTitle(action: String, title: String) = "${controlLabel(action)} $title?"

    fun controlConfirm(action: String) = when (action) {
        "interrupt" -> "The current turn ends. The session stays and picks up with your next message."
        "pause" -> "Aetheris leaves it alone until you resume it."
        "resume" -> "Aetheris and its worker pick it up again."
        else -> ""
    }

    /** Unanswered questions in a thread, newest first. */
    fun openQuestions(items: List<Item>): List<QuestionItem> = items.filterIsInstance<QuestionItem>().filter { !it.answered }.reversed()

    /** The newest open question across threads, with its thread (for the tile). */
    fun newestQuestion(byThread: Map<String, List<Item>>): Pair<String, QuestionItem>? =
        byThread.flatMap { (t, items) -> openQuestions(items).map { t to it } }.maxByOrNull { it.second.ts }

    /** A question's first line, short enough for a tile. */
    fun firstLine(s: String, n: Int = 60): String =
        plain(s).lineSequence().firstOrNull().orEmpty().let { if (it.length > n) it.take(n - 1).trimEnd() + "…" else it }

    /** Projects for the list: archived ones left out, those waiting on the owner first. */
    fun projects(all: List<ThreadInfo>): List<ThreadInfo> =
        all.filter { !it.isMain && !it.archived }.sortedByDescending { it.pendingQuestions > 0 }

    /** Agents working and questions waiting. */
    fun counts(all: List<ThreadInfo>): Pair<Int, Int> =
        all.count { it.working && !it.archived } to all.filter { !it.archived }.sumOf { it.pendingQuestions }

    /** The home header: "2 agents working · 1 question", or "All quiet"; then "· 58% week" when the budget is known. */
    fun summary(all: List<ThreadInfo>): String {
        val (running, questions) = counts(all)
        val head = listOfNotNull(
            if (running > 0) "$running ${if (running == 1) "agent" else "agents"} working" else null,
            if (questions > 0) "$questions ${if (questions == 1) "question" else "questions"}" else null,
        ).joinToString(" · ").ifEmpty { "All quiet" }
        val week = dev.nullsect0r.aetheris.core.Usage.of(all)?.takeIf { it.known && it.used != null }
            ?.let { " · ${dev.nullsect0r.aetheris.core.Usage.percent(it)} week" }.orEmpty()
        return head + week
    }

    /** Words for a state. */
    fun state(t: ThreadInfo): String? = when (val s = t.chipState) {
        null -> null
        "running" -> "Running"
        "background" -> "Waiting"
        "idle" -> "Idle"
        "paused" -> "Paused"
        "suspended" -> "Asleep"
        "exited", "stopped" -> "Stopped"
        else -> s.replaceFirstChar { it.uppercase() }
    }

    /** A project's run-state chip on the watch: a coloured dot and a short label, the reason as secondary text. */
    data class RunChip(val label: String, val reason: String, val tone: RunStates.Tone)

    /** The run-state chip for a project thread (core/RunStates), or null: not a project, no `run` (older
     *  backends) or a state the app doesn't know (never guessed). */
    fun runChip(t: ThreadInfo?): RunChip? {
        if (t?.kind != "project") return null
        val r = RunStates.valid(t.run) ?: return null
        return RunChip(RunStates.word(r.state), r.reason, RunStates.tone(r.state))
    }

    /** Spoken words for the chip: "run state no compute: The desktop has no headroom." */
    fun runWords(c: RunChip): String = "run state ${c.label}" + if (c.reason.isNotEmpty()) ": ${c.reason}" else ""

    /** The thread list after a live `run_state` event (the same list for any other event or no change). */
    fun withRunEvent(threads: List<ThreadInfo>, e: Event): List<ThreadInfo> {
        val (project, run: RunInfo) = RunStates.fromEvent(e) ?: return threads
        return RunStates.withRun(threads, project, run)
    }

    /** The pairing message from the phone: {"url","name","token"}. */
    data class Pairing(val url: String, val name: String, val token: String)

    fun parsePairing(json: String): Pairing? = runCatching {
        val o = Event.json.parseToJsonElement(json) as JsonObject
        fun s(k: String) = (o[k] as? JsonPrimitive)?.content
        val url = InstanceUrl.normalize(s("url") ?: return null) ?: return null
        val token = s("token")?.takeIf { it.isNotBlank() } ?: return null
        Pairing(url, s("name")?.ifBlank { null } ?: "Aetheris", token)
    }.getOrNull()

    /**
     * Pairing on the watch: what was spoken or typed → an instance address. Voice gives
     * "aetheris dot example dot com"; spaces go, spoken dots and slashes become real ones.
     */
    fun spokenUrl(input: String): String? {
        val s = input.trim().lowercase()
            .replace(Regex("\\s+dot\\s+"), ".").replace(Regex("\\s+colon\\s+"), ":").replace(Regex("\\s+slash\\s+"), "/")
            .replace(" ", "")
        return InstanceUrl.normalize(s)
    }

    /** A spoken or typed pairing code ("A B C D 2 3 4 5", "abcd-2345") → 8 characters, or null. */
    fun spokenCode(input: String): String? = PairCode.clean(input).takeIf { it.length == PairCode.LENGTH }
}
