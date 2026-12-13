// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.demo

import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.Event
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.math.max
import kotlin.math.roundToLong

/** One event of a scripted turn, emitted [delayMs] after the previous one. */
data class DemoStep(
    val delayMs: Long,
    val kind: String,
    val data: JsonObject,
    val turn: String?,
    /** false for live-only events (deltas, threads_changed): they get no id. */
    val persist: Boolean = true,
)

/**
 * The demo's scripted turn, ported from apps/web/scripts/mock-backend.mjs: streamed thinking, a
 * first message, three tool calls (one Bash) each answered after a pause, the streamed reply, the
 * reply message and turn_end. Pure and deterministic (ids and timings are inputs), unit-tested.
 */
object DemoScript {
    const val CHUNK_MS = 70L
    const val TOOL_MS = 1200L

    /** Text split the way the mock streams it: pieces of a little over 12 characters, on word boundaries. */
    fun chunks(text: String): List<String> {
        val out = ArrayList<String>()
        val buf = StringBuilder()
        for (w in Regex("\\s+|\\S+").findAll(text).map { it.value }) {
            buf.append(w)
            if (buf.length > 12) { out += buf.toString(); buf.clear() }
        }
        if (buf.isNotEmpty()) out += buf.toString()
        return out
    }

    data class Call(val name: String, val kind: String, val input: JsonObject, val summary: String, val output: String)

    val calls = listOf(
        Call(
            "workers", "tool", buildJsonObject { put("action", "list") }, "workers list",
            "w1a2b [builder] lapboard — idle, 12 turns\nw7c3d [builder] aetheris-app — running, 3 turns, 88 steps",
        ),
        Call(
            "Bash", "bash",
            buildJsonObject { put("command", "cd ~/Projects/lapboard && git log --oneline -5"); put("description", "Last five commits") },
            "Last five commits",
            "3141a2e Vendored brand re-synced\nff41fad Icons: Lapboard's mark in its accent\n17a461a Restyle: after set\n1dff9b6 Vendored brand re-synced\n1786130 View-as: links scanners can't spend",
        ),
        Call(
            "Read", "tool", buildJsonObject { put("file_path", "~/Projects/lapboard/README.md") }, "~/Projects/lapboard/README.md",
            "# LAPBOARD\n\nA self-hosted logbook for TrackAddict drives…",
        ),
    )

    const val FIRST = "On it: checking the workers and the repo."

    val reply = "Here's where things stand:\n\n" +
        "- **lapboard** — idle after 12 turns; last commit `3141a2e` re-synced the brand.\n" +
        "- **aetheris-app** — the builder is running (88 steps so far).\n\n" +
        "```sh\ngit log --oneline -1\n3141a2e Vendored brand re-synced\n```\n\n" +
        "Want me to start anything else?"

    fun thinking(text: String) =
        "The owner asked: \"${text.take(80)}\". I should check what's actually running before answering, " +
            "rather than relying on memory. Let me look at the worker states and the git log of the repo, " +
            "then summarize in two or three sentences."

    /**
     * The steps of one turn. [actor]: "aetheris", or "worker" with its [workerId] and [workerKind].
     * [turn] and [callIds] (one per entry of [calls]) are the ids to use.
     */
    /** The image-reading call that comes first when the owner sent images: its result carries them. */
    fun imageCall(images: List<Attachment>) = Call(
        "Read", "tool",
        buildJsonObject { put("file_path", "attachments/" + images.first().name) },
        if (images.size == 1) images.first().name else "${images.size} images",
        images.joinToString("\n") { "[image ${it.name}" + (if (it.width != null && it.height != null) ", ${it.width}×${it.height}" else "") + "]" },
    )

    fun imageReply(n: Int) = if (n == 1) "Got the screenshot: I can see it fine. " else "Got all $n images: I can see them fine. "

    /**
     * [images]: what the owner attached to the message that started the turn. With any, the turn
     * reads them first (that call's result carries them, as a worker reading an image file does)
     * and the reply says so. [callIds] needs one id per call ([calls], plus one with images).
     */
    fun turn(text: String, actor: String, workerId: String?, workerKind: String?, turn: String, callIds: List<String>, images: List<Attachment> = emptyList()): List<DemoStep> {
        val turnCalls = (if (images.isEmpty()) emptyList() else listOf(imageCall(images))) + calls
        val answer = (if (images.isEmpty()) "" else imageReply(images.size)) + this.reply
        val byWorker = actor == "worker" && workerId != null
        val source = if (byWorker) "worker" else "aetheris"
        val steps = ArrayList<DemoStep>()
        steps += DemoStep(0, "turn_start", buildJsonObject {
            put("actor", if (byWorker) workerId else "aetheris")
            if (byWorker) put("label", "$workerKind $workerId") else put("label", JsonNull)
        }, turn)
        steps += DemoStep(0, "threads_changed", JsonObject(emptyMap()), null, persist = false)

        val th = thinking(text)
        val thChunks = chunks(th)
        thChunks.forEach { c -> steps += DemoStep(CHUNK_MS, "thinking_delta", buildJsonObject { put("block", 0); put("text", c) }, turn, persist = false) }
        val thinkingSeconds = (thChunks.size * CHUNK_MS) / 1000.0
        steps += DemoStep(0, "thinking", buildJsonObject { put("block", 0); put("text", th); put("seconds", round1(thinkingSeconds)) }, turn)
        steps += DemoStep(CHUNK_MS, "message", buildJsonObject { put("role", "assistant"); put("text", FIRST); put("source", source) }, turn)

        turnCalls.forEachIndexed { i, c ->
            val id = callIds[i]
            steps += DemoStep(CHUNK_MS, "tool_call", buildJsonObject {
                put("call_id", id); put("name", c.name); put("input", c.input); put("kind", c.kind); put("summary", c.summary); put("parent", JsonNull)
            }, turn)
            steps += DemoStep(TOOL_MS, "tool_result", buildJsonObject {
                put("call_id", id); put("output", c.output); put("is_error", false); put("truncated", false)
                if (i == 0 && images.isNotEmpty()) put("attachments", JsonArray(images.map { Event.json.encodeToJsonElement(Attachment.serializer(), it) }))
            }, turn)
        }

        chunks(answer).forEach { c -> steps += DemoStep(CHUNK_MS, "text_delta", buildJsonObject { put("block", 1); put("text", c) }, turn, persist = false) }
        steps += DemoStep(0, "message", buildJsonObject { put("role", "assistant"); put("text", answer); put("source", source) }, turn)

        val total = steps.sumOf { it.delayMs } / 1000.0
        steps += DemoStep(0, "turn_end", buildJsonObject {
            put("seconds", round1(total))
            put("thinking_seconds", max(1.0, thinkingSeconds.roundToLong().toDouble()))
            put("tool_calls", turnCalls.count { it.kind != "bash" })
            put("bash_calls", turnCalls.count { it.kind == "bash" })
            put("status", "done")
        }, turn)
        steps += DemoStep(0, "threads_changed", JsonObject(emptyMap()), null, persist = false)
        return steps
    }

    private fun round1(x: Double) = (x * 10).roundToLong() / 10.0
}
