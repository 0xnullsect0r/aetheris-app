// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.demo

import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.ImageInfo
import dev.nullsect0r.aetheris.core.Uploads
import dev.nullsect0r.aetheris.net.ApiError
import dev.nullsect0r.aetheris.net.AppSettings
import dev.nullsect0r.aetheris.net.Backend
import dev.nullsect0r.aetheris.net.BackendInfo
import dev.nullsect0r.aetheris.net.BackgroundInfo
import dev.nullsect0r.aetheris.net.EventPage
import dev.nullsect0r.aetheris.net.LastInfo
import dev.nullsect0r.aetheris.net.OkText
import dev.nullsect0r.aetheris.net.StreamSignal
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.UsageInfo
import dev.nullsect0r.aetheris.net.UsageQueued
import dev.nullsect0r.aetheris.net.VoiceInfo
import dev.nullsect0r.aetheris.net.WorkerInfo
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The offline demo (setup → Try the demo): the whole app API answered in this process with
 * scripted data, ported from apps/web/scripts/mock-backend.mjs. It never opens a socket. State
 * lives in memory and starts over each time the demo is entered.
 *
 * Worker states as on a real instance: lapboard waits on background jobs ("background"), infra is
 * "running" with no open turn in its history (the turn began before the replay window), and a worker
 * whose turn just ended stays "background" for [RECENT_S] of recent activity, then reads "idle".
 *
 * Receipts demo (docs/protocol.md, "Client behaviour: receipts"), as in the web mock: a message with
 * "#silent" is echoed but never answered, "#stall" starts a turn with one tool call and its result
 * and then goes quiet, "#noreply" runs a turn that ends without a reply.
 */
object DemoBackend : Backend {
    private class T(
        val id: String, val kind: String, val title: String, val project: String?,
        var worker: WorkerInfo?, var paused: Boolean, var state: String = "active",
    )

    private class Stored(val attachment: Attachment, val bytes: ByteArray)
    private val attachments = HashMap<String, Stored>()
    private var nextAtt = 1

    /** Reads a bundled file (assets/demo/…) for the seeded images; set by the app (null in tests). */
    @Volatile var assets: ((String) -> ByteArray?)? = null

    private class Q(val qid: String, val workerId: String, val project: String, val question: String, val options: List<String>, var answer: String? = null)

    private val lock = Any()
    private var nextId = 1L
    private var nextTurn = 1
    private var nextCall = 1
    private val events = ArrayList<Event>()
    private val subs = CopyOnWriteArrayList<(Event) -> Unit>()
    private val threads = LinkedHashMap<String, T>()
    private val questions = LinkedHashMap<String, Q>()
    private val running = HashMap<String, Pair<String, Job>>() // thread → (turn, job)
    private var settings = AppSettings()
    private var usage: UsageInfo? = null
    private var scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var seeded = false

    private fun now() = System.currentTimeMillis() / 1000.0

    /** Recent activity that still counts as background (docs/protocol.md, worker.state). */
    const val RECENT_S = 180.0

    /** A worker as the API reports it: recent activity ages into idle, its activity line follows. */
    fun view(w: WorkerInfo?, nowS: Double = now()): WorkerInfo? {
        if (w == null || w.state != "background" || (w.background?.jobs ?: 0) > 0) return w
        val age = nowS - (w.lastActivity ?: 0.0)
        if (age > RECENT_S) return w.copy(state = "idle", activity = "")
        val m = (age / 60).toLong()
        return w.copy(activity = if (m < 1) "Active just now" else "Active $m min ago")
    }

    /** Start over (entering or leaving the demo). */
    fun reset() {
        synchronized(lock) {
            scope.cancel()
            scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            events.clear(); threads.clear(); questions.clear(); running.clear(); attachments.clear()
            nextId = 1; nextTurn = 1; nextCall = 1; nextAtt = 1
            settings = AppSettings()
            usage = null
            seeded = false
        }
    }

    private fun emit(thread: String, kind: String, data: JsonObject, turn: String?, persist: Boolean = true, ts: Double = now()): Event {
        val e: Event
        synchronized(lock) {
            e = Event(if (persist) nextId++ else null, ts, thread, kind, turn, data)
            if (persist) events += e
        }
        subs.forEach { it(e) }
        return e
    }

    private fun ids(calls: Int): Pair<String, List<String>> = synchronized(lock) {
        "demo-t${nextTurn++}" to (1..calls).map { "demo-call-${nextCall++}" }
    }

    private fun steps(thread: String, text: String, actor: String, images: List<Attachment> = emptyList()): List<DemoStep> {
        val w = threads[thread]?.worker
        val (turn, callIds) = ids(DemoScript.calls.size + if (images.isEmpty()) 0 else 1)
        return DemoScript.turn(text, actor, w?.id, w?.kind, turn, callIds, images)
    }

    /** Stores an image as an attachment (uploads, and the seeded ones). */
    private fun store(bytes: ByteArray, mime: String, name: String): Attachment = synchronized(lock) {
        val dims = ImageInfo.size(bytes)
        val a = Attachment("att_demo${nextAtt++}", name, mime, bytes.size.toLong(), dims?.first, dims?.second)
        attachments[a.id] = Stored(a, bytes)
        a
    }

    private fun json(a: List<Attachment>) = JsonArray(a.map { Event.json.encodeToJsonElement(Attachment.serializer(), it) })

    /** History so a fresh demo has something to show: the scripts replayed in the past, instantly. */
    private fun seed() {
        if (seeded) return
        seeded = true
        threads["main"] = T("main", "main", "Aetheris", null, null, false)
        threads["project:lapboard"] = T("project:lapboard", "project", "lapboard", "lapboard",
            WorkerInfo("w1a2b", "builder", "idle", 12, 340, "", "Navigate review fixes", "lapboard", BackgroundInfo(0, emptyList())), false)
        threads["project:infra"] = T("project:infra", "project", "infra", "infra",
            WorkerInfo("w4b5c", "builder", "idle", 7, 212, "", "Build the VM image", "infra", BackgroundInfo(0, emptyList())), false)
        threads["project:aetheris-app"] = T("project:aetheris-app", "project", "aetheris-app", "aetheris-app",
            WorkerInfo("w7c3d", "builder", "idle", 3, 88, "", "Build the Aetheris app", "aetheris-app"), false)
        threads["project:route-planner"] = T("project:route-planner", "project", "route-planner", "route-planner",
            WorkerInfo("w9e01", "planner", "suspended", 4, 52, "", "Plan the route planner", "route-planner"), true, "paused")
        threads["project:old-site"] = T("project:old-site", "project", "old-site", "old-site",
            WorkerInfo("w3f10", "builder", "suspended", 9, 210, "", "Retire the old site", "old-site"), false, "done")

        var ts = now() - 3 * 3600
        fun past(thread: String, kind: String, data: JsonObject, turn: String? = null) { emit(thread, kind, data, turn, ts = ts); ts += 5 }
        fun pastTurn(thread: String, text: String, actor: String) {
            for (s in steps(thread, text, actor)) {
                ts += s.delayMs / 1000.0
                if (s.persist) emit(thread, s.kind, s.data, s.turn, ts = ts)
            }
        }
        fun msg(role: String, text: String, source: String) = buildJsonObject { put("role", role); put("text", text); put("source", source) }

        past("main", "message", msg("user", "What's running right now?", "discord"))
        pastTurn("main", "What's running right now?", "aetheris")
        // Background inputs: one worker note, then a host event re-sent unchanged (folds into "×3").
        past("main", "message", msg("system", "(system: worker events, not a message from you.) You just checked on the workers and found the following.\n\n- the lapboard thread's agent sent a MILESTONE: v0.9.2 is out on GitHub and in the Play closed test.", "events"))
        repeat(3) { past("main", "message", msg("system", "(system: worker events, not a message from you.) Host events:\n\n- AriPC is back, but copying the standby's work back to it failed, so the workers stay on the standby.", "events")) }
        ts += 1800
        past("project:lapboard", "message", msg("user", "Brief: re-sync the vendored brand package and check the share sheet still matches the new tokens.", "aetheris"))
        pastTurn("project:lapboard", "re-sync the vendored brand package", "worker")
        past("project:lapboard", "message", msg("assistant",
            "Share sheet against the new tokens:\n\n| Surface | Token | Contrast |\n| --- | --- | ---: |\n" +
                "| Background | ink | 19.8 |\n| Title | bone | 14.2 |\n| Link | accent-bright | 9.6 |\n| Hairline between rows | line-strong | 3.1 |\n\n" +
                "All match; nothing to change.", "worker"))
        past("project:lapboard", "notice", buildJsonObject { put("text", "Pushed v0.18.1; watching CI and running the full test suite."); put("level", "info") })
        ts += 1800
        // infra: a finished turn, then the current one, whose turn_start is older than the replay.
        // A long history: the plan is older than the first page of 200 events, so only search finds it at first.
        past("project:infra", "message", msg("assistant", "Kernel rollout plan: canary on the build VM first, then the rest after a day.", "worker"))
        past("project:infra", "turn_start", buildJsonObject { put("actor", "w9e8f"); put("label", "builder w9e8f") }, "t-old")
        repeat(130) { i ->
            past("project:infra", "tool_call", buildJsonObject {
                put("call_id", "old$i"); put("name", "Bash"); put("kind", "bash")
                put("input", buildJsonObject { put("command", "uptime # $i") }); put("summary", "Bash uptime")
            }, "t-old")
            past("project:infra", "tool_result", buildJsonObject {
                put("call_id", "old$i"); put("output", "up 3 days"); put("is_error", false); put("truncated", false)
            }, "t-old")
        }
        past("project:infra", "turn_end", buildJsonObject {
            put("seconds", 650.0); put("thinking_seconds", 0.0); put("tool_calls", 130); put("bash_calls", 130); put("status", "done")
        }, "t-old")
        past("project:infra", "message", msg("user", "Rebuild the VM image with the new kernel.", "aetheris"))
        pastTurn("project:infra", "Rebuild the VM image", "worker")
        ts += 1800
        past("project:old-site", "message", msg("user", "Redirect every old page to the new site, then shut it down.", "app"))
        pastTurn("project:old-site", "Redirect every old page", "worker")
        past("project:old-site", "message", msg("assistant", "All 41 old URLs now redirect; the server is off. Marked done.", "worker"))
        ts += 1800
        past("project:aetheris-app", "message", msg("user", "Build the web app first, then Android.", "app"))
        pastTurn("project:aetheris-app", "Build the web app first", "worker")
        // A worker sending images (send_image): screenshots of the app, bundled in assets/demo.
        val shots = listOf("demo/threads.jpg" to "threads.jpg", "demo/chat.jpg" to "chat.jpg")
            .mapNotNull { (path, name) -> assets?.invoke(path)?.let { store(it, "image/jpeg", name) } }
        if (shots.isNotEmpty()) {
            past("project:aetheris-app", "message", buildJsonObject {
                put("role", "assistant"); put("source", "worker")
                put("text", "The Android app on the emulator: the thread list and a chat with a finished turn.")
                put("attachments", json(shots))
            })
        }
        val q = Q("demo-q1", "w7c3d", "aetheris-app",
            "Should the Android app use the same package-name style as Lapboard (dev.nullsect0r.aetheris)?",
            listOf("Yes, dev.nullsect0r.aetheris", "Use com.aricummings.aetheris"))
        questions[q.qid] = q
        val qd = buildJsonObject {
            put("qid", q.qid); put("worker_id", q.workerId); put("project", q.project); put("question", q.question)
            put("options", JsonArray(q.options.map { JsonPrimitive(it) })); put("urgency", "normal")
        }
        past("project:aetheris-app", "question", qd)
        past("main", "question", qd)

        // Now: lapboard's turn ended but its CI watch and test run go on; infra is mid-turn.
        val n = now()
        threads.getValue("project:lapboard").worker = threads.getValue("project:lapboard").worker?.copy(
            state = "background", activity = "Waiting on cargo test, gh run watch",
            background = BackgroundInfo(2, listOf("cargo test", "gh run watch")), lastActivity = n - 40,
        )
        threads.getValue("project:infra").worker = threads.getValue("project:infra").worker?.copy(
            state = "running", activity = "14 steps this turn, last activity 0 min ago: `Bash` cargo build --release", lastActivity = n,
        )
        for (id in listOf("project:lapboard", "project:infra")) {
            val w = threads.getValue(id).worker!!
            emit(id, "worker_state", buildJsonObject {
                put("worker_id", w.id); put("project", w.project); put("state", w.state); put("activity", w.activity)
                put("background", buildJsonObject { put("jobs", w.background?.jobs ?: 0); put("waiting_on", JsonArray(w.background?.waitingOn.orEmpty().map { JsonPrimitive(it) })) })
                put("last_activity", w.lastActivity)
            }, null, ts = n)
        }
    }

    /** Plays a scripted turn in real time; worker turns mark the worker running, then idle. */
    private fun play(thread: String, text: String, actor: String, images: List<Attachment> = emptyList()) {
        val t = threads[thread] ?: return
        val byWorker = actor == "worker" && t.worker != null
        val steps = steps(thread, text, actor, images)
        val turn = steps.first().turn!!
        val job = scope.launch {
            try {
                if (byWorker) { t.worker = t.worker?.copy(state = "running", activity = "", background = BackgroundInfo(0, emptyList()), lastActivity = now()); t.paused = false }
                for (s in steps) {
                    if (s.delayMs > 0) delay(s.delayMs)
                    emit(thread, s.kind, s.data, s.turn, s.persist)
                }
            } catch (e: CancellationException) {
                withContext(NonCancellable) {
                    emit(thread, "turn_end", buildJsonObject {
                        put("seconds", 1); put("thinking_seconds", 0); put("tool_calls", 0); put("bash_calls", 0); put("status", "interrupted")
                    }, turn)
                }
                throw e
            } finally {
                synchronized(lock) { if (running[thread]?.first == turn) running.remove(thread) }
                // The turn is over; recent activity reads as background for a while, then idle.
                if (byWorker && t.worker?.state == "running") t.worker = t.worker?.copy(state = "background", activity = "", lastActivity = now())
                emit(thread, "threads_changed", JsonObject(emptyMap()), null, persist = false)
            }
        }
        synchronized(lock) { running[thread] = turn to job }
    }

    /** A turn that never replies: one tool call and its result, then nothing (stall) or a bare turn_end. */
    private fun quiet(thread: String, actor: String, end: Boolean) {
        val t = threads[thread] ?: return
        val w = t.worker.takeIf { actor == "worker" }
        val (turn, calls) = ids(1)
        scope.launch {
            emit(thread, "turn_start", buildJsonObject { put("actor", w?.id ?: "aetheris"); put("label", w?.let { "${it.kind} ${it.id}" } ?: "") }, turn)
            if (w != null) { t.worker = w.copy(state = "running", activity = "Turn started", lastActivity = now()); t.paused = false }
            emit(thread, "threads_changed", JsonObject(emptyMap()), null, persist = false)
            delay(600)
            emit(thread, "tool_call", buildJsonObject {
                put("call_id", calls[0]); put("name", "workers"); put("kind", "tool"); put("summary", "workers list")
                put("input", buildJsonObject { put("action", "list") })
            }, turn)
            delay(500)
            emit(thread, "tool_result", buildJsonObject { put("call_id", calls[0]); put("output", "w1a2b [builder] lapboard — idle"); put("is_error", false); put("truncated", false) }, turn)
            if (!end) return@launch
            delay(400)
            emit(thread, "turn_end", buildJsonObject {
                put("seconds", 1.5); put("thinking_seconds", 0); put("tool_calls", 1); put("bash_calls", 0); put("status", "done")
            }, turn)
            if (w != null) t.worker = t.worker?.copy(state = "idle", activity = "", lastActivity = now() - RECENT_S - 1)
            emit(thread, "threads_changed", JsonObject(emptyMap()), null, persist = false)
        }
    }

    // ------------------------------------------------------------------ Backend

    override fun threads(): List<ThreadInfo> = synchronized(lock) {
        seed()
        threads.values.sortedBy { it.state == "done" }.map { t ->
            val last = events.lastOrNull { it.thread == t.id && it.kind == "message" }
            ThreadInfo(
                id = t.id, kind = t.kind, title = t.title, project = t.project,
                cwd = t.project?.let { "~/Projects/$it" }, worker = view(t.worker), paused = t.paused,
                pendingQuestions = questions.values.count { it.answer == null && "project:${it.project}" == t.id },
                last = last?.let { LastInfo(it.ts, it.str("text")?.takeIf { x -> x.isNotBlank() }?.take(100) ?: "Image", it.id) },
                state = t.state.takeIf { t.kind == "project" }, archived = t.state == "done",
                usage = if (t.kind == "main") usageNow() else null,
            )
        }
    }

    override fun events(thread: String, before: Long?, limit: Int): EventPage = synchronized(lock) {
        seed()
        val all = events.filter { it.thread == thread && (before == null || it.id!! < before) }
        EventPage(all.takeLast(limit.coerceIn(1, 500)), all.size > limit)
    }

    override fun search(q: String, thread: String?, limit: Int): List<Event> = synchronized(lock) {
        seed()
        val needle = q.trim().lowercase()
        if (needle.length < 3) throw ApiError(422, "q needs at least 3 characters")
        events.asReversed().filter { e ->
            e.kind == "message" && (thread == null || e.thread == thread) && e.str("role") in setOf("user", "assistant") &&
                (e.str("text") ?: "").lowercase().contains(needle)
        }.take(limit.coerceIn(1, 50))
    }

    override fun send(thread: String, text: String, clientId: String, to: String?, attachments: List<String>): OkText {
        val t = synchronized(lock) { seed(); threads[thread] } ?: throw ApiError(404, "Unknown thread")
        if (attachments.size > Uploads.MAX_PER_MESSAGE) throw ApiError(422, "At most ${Uploads.MAX_PER_MESSAGE} images")
        val images = synchronized(lock) { attachments.map { this.attachments[it]?.attachment ?: throw ApiError(422, "Unknown attachment") } }
        if (text.isBlank() && images.isEmpty()) throw ApiError(422, "Text required")
        val e = emit(thread, "message", buildJsonObject {
            put("role", "user"); put("text", text); put("source", "app"); put("client_id", clientId)
            if (images.isNotEmpty()) put("attachments", json(images))
        }, null)
        // A worker-bound message answers its pending question, as on a real instance.
        if (t.kind == "project" && to != "aetheris") {
            questions.values.firstOrNull { it.answer == null && "project:${it.project}" == thread }?.let { answerQuestion(it, text) }
        }
        val actor = if (t.kind == "project" && to != "aetheris") "worker" else "aetheris"
        when {
            "#silent" in text -> {}
            "#stall" in text || "#noreply" in text -> quiet(thread, actor, end = "#noreply" in text)
            else -> play(thread, text.ifBlank { "(images)" }, if (t.kind == "project" && to != "aetheris") "worker" else "aetheris", images)
        }
        return OkText(true, null, e.id)
    }

    override fun control(thread: String, action: String): OkText {
        val t = synchronized(lock) { seed(); threads[thread] } ?: throw ApiError(404, "Unknown thread")
        if (t.kind == "main") throw ApiError(409, "Not for the main conversation")
        val text = when (action) {
            "pause" -> { t.paused = true; "Project paused" }
            "resume" -> { t.paused = false; "Project resumed" }
            "stop" -> { synchronized(lock) { running[thread] }?.second?.cancel(); t.worker = t.worker?.copy(state = "stopped"); "Worker stopped" }
            "archive" -> {
                if (t.state == "done") throw ApiError(409, "Already archived")
                t.state = "done"
                if (t.worker?.state == "idle") t.worker = t.worker?.copy(state = "suspended")
                "Project archived"
            }
            "unarchive" -> {
                if (t.state != "done") throw ApiError(409, "Not archived")
                t.state = "active"; "Project restored"
            }
            "interrupt" -> {
                val job = synchronized(lock) { running[thread] }?.second
                when {
                    job != null -> job.cancel()
                    // infra's turn began before the demo: no script to cancel, just end it.
                    t.worker?.state == "running" -> t.worker = t.worker?.copy(state = "idle", activity = "", lastActivity = now())
                    else -> throw ApiError(409, "Nothing is running")
                }
                "Turn interrupted"
            }
            else -> throw ApiError(422, "Unknown action")
        }
        emit(thread, "notice", buildJsonObject { put("text", "$text (demo)"); put("level", "info") }, null)
        emit(thread, "threads_changed", JsonObject(emptyMap()), null, persist = false)
        return OkText(true, "$text.", null)
    }

    private fun answerQuestion(q: Q, answer: String) {
        q.answer = answer
        val d = buildJsonObject { put("qid", q.qid); put("answer", answer); put("by", "owner") }
        emit("project:${q.project}", "question_answered", d, null)
        emit("main", "question_answered", d, null)
    }

    override fun answer(qid: String, answer: String): OkText {
        val q = synchronized(lock) { seed(); questions[qid] } ?: throw ApiError(404, "Unknown question")
        if (q.answer != null) throw ApiError(409, "Already answered")
        answerQuestion(q, answer)
        return OkText(true, null, null)
    }

    // ------------------------------------------------------------------ usage (in memory)

    /** Next Sunday 07:00 here (the demo's weekly reset). */
    private fun nextReset(): Double {
        val z = java.time.ZoneId.systemDefault()
        var d = java.time.LocalDate.now(z).with(java.time.temporal.TemporalAdjusters.nextOrSame(java.time.DayOfWeek.SUNDAY))
        if (d.atTime(7, 0).atZone(z).toEpochSecond() <= now()) d = d.plusWeeks(1)
        return d.atTime(7, 0).atZone(z).toEpochSecond().toDouble()
    }

    /** The level from how far usage runs ahead of the pace, and the agent cap that goes with it. */
    private fun levelled(u: UsageInfo): UsageInfo {
        val ahead = (u.used ?: 0.0) - (u.budget ?: 0.0)
        val level = when { ahead <= 0 -> "green"; ahead <= 10 -> "yellow"; ahead <= 20 -> "orange"; else -> "red" }
        val cap = mapOf("green" to 4, "yellow" to 3, "orange" to 2, "red" to 1).getValue(level)
        val pct = (u.used ?: 0.0).toInt()
        return u.copy(level = level, maxRunning = cap, queued = u.queue.size,
            line = "Week ${pct}% used, pace ${(u.budget ?: 0.0).toInt()}% · up to $cap agents")
    }

    private fun usageNow(): UsageInfo = synchronized(lock) {
        val n = now()
        val u = usage ?: levelled(UsageInfo(
            enabled = true, known = true, used = 58.0, budget = 51.0, day = 4, resetsAt = nextReset(), source = "claude",
            fable = 31.0, asOf = n - 300, queue = listOf(UsageQueued("start", "infra", "budget yellow", n - 900)),
        ))
        // Overrides end on their own.
        u.copy(overrides = u.overrides.filterValues { it > n }).also { usage = it }
    }

    override fun usage(request: JsonObject): UsageInfo {
        synchronized(lock) { seed() }
        fun str(k: String) = (request[k] as? JsonPrimitive)?.contentOrNull
        fun num(k: String) = (request[k] as? JsonPrimitive)?.doubleOrNull
        val projects = synchronized(lock) { threads.keys.filter { it.startsWith("project:") }.map { it.removePrefix("project:") } }
        val u = usageNow()
        val next = when (str("action")) {
            "refresh" -> u.copy(asOf = now())
            "set" -> {
                val p = num("percent")?.takeIf { it in 0.0..100.0 } ?: throw ApiError(422, "percent must be 0-100")
                levelled(u.copy(used = p, known = true, source = "owner", asOf = now()))
            }
            "override" -> {
                val p = str("project")?.takeIf { it in projects } ?: throw ApiError(422, "Unknown project")
                val h = num("hours") ?: 24.0
                if (h <= 0 || h > 168) throw ApiError(422, "hours must be 1-168")
                u.copy(overrides = u.overrides + (p to now() + h * 3600))
            }
            "clear-override" -> u.copy(overrides = u.overrides - (str("project") ?: throw ApiError(422, "project required")))
            "clear-queue" -> levelled(u.copy(queue = emptyList()))
            "priorities" -> {
                val list = (request["projects"] as? JsonArray)?.map { (it as? JsonPrimitive)?.contentOrNull ?: throw ApiError(422, "projects must be strings") }
                    ?: throw ApiError(422, "projects required")
                list.firstOrNull { it !in projects }?.let { throw ApiError(422, "Unknown project: $it") }
                u.copy(priorityProjects = list.distinct(), priorityChosen = true)
            }
            else -> throw ApiError(422, "Unknown action")
        }
        synchronized(lock) { usage = next }
        emit("main", "threads_changed", JsonObject(emptyMap()), null, persist = false)
        return next
    }

    override fun info() = BackendInfo("Aetheris", "demo", "You", VoiceInfo(false, null), false)

    override fun uploadAttachment(bytes: ByteArray, mime: String, name: String): Attachment {
        if (bytes.size > Uploads.MAX_BYTES) throw ApiError(413, "Images can be at most 10 MB")
        if (mime !in Uploads.TYPES) throw ApiError(415, "Not an image type the backend takes")
        return store(bytes, mime, name)
    }

    override fun attachment(id: String): Pair<ByteArray, String> = synchronized(lock) {
        val s = attachments[id] ?: throw ApiError(404, "Unknown attachment")
        s.bytes to s.attachment.mime
    }

    override fun tts(text: String): Pair<ByteArray, String> = throw ApiError(404, "Voice replies aren't available in the demo")

    override fun settings(): AppSettings = synchronized(lock) { settings }

    override fun putSettings(s: AppSettings): AppSettings = synchronized(lock) { settings = s; s }

    override suspend fun stream(since: Long?, onEvent: (Event) -> Unit, onSignal: (StreamSignal) -> Unit) {
        val ch = Channel<Event>(Channel.UNLIMITED)
        val sub: (Event) -> Unit = { ch.trySend(it) }
        val replay = synchronized(lock) {
            seed()
            subs += sub
            if (since == null) emptyList() else events.filter { it.id!! > since }
        }
        try {
            onSignal(StreamSignal.Connected)
            replay.forEach(onEvent)
            for (e in ch) onEvent(e)
        } finally {
            subs -= sub
        }
    }
}
