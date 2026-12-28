// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.content.Context
import android.content.Intent
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.Uri
import dev.nullsect0r.aetheris.assistant.actions.DeviceChannel
import dev.nullsect0r.aetheris.assistant.actions.DeviceRequest
import dev.nullsect0r.aetheris.assistant.actions.DeviceResult
import dev.nullsect0r.aetheris.assistant.actions.PhoneActions
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.assistant.Closing
import dev.nullsect0r.aetheris.core.assistant.Confirm
import dev.nullsect0r.aetheris.core.assistant.Doing
import dev.nullsect0r.aetheris.core.assistant.Endpointer
import dev.nullsect0r.aetheris.core.assistant.LocalIntents
import dev.nullsect0r.aetheris.core.assistant.SpeechChunker
import dev.nullsect0r.aetheris.core.assistant.Wav
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.Api
import dev.nullsect0r.aetheris.net.ApiError
import dev.nullsect0r.aetheris.net.EventStream
import dev.nullsect0r.aetheris.net.StreamSignal
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.IOException
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

/** What the sheet shows. */
enum class Phase { LISTENING, HEARING, TRANSCRIBING, THINKING, SPEAKING, CONFIRMING, UNLOCKING, FAILED, CLOSED }

data class AssistState(
    val phase: Phase = Phase.LISTENING,
    /** Mic level 0..1 for the orb. */
    val level: Float = 0f,
    /** What Ari said (the last transcript). */
    val heard: String = "",
    /** What Aetheris is saying (speakable text so far). */
    val reply: String = "",
    /** The yes/no question being asked (CONFIRMING). */
    val question: String? = null,
    /** A short status line ("Fallback voice", "Can't reach Aetheris", …). */
    val note: String? = null,
    /**
     * What Aetheris is doing right now, from the moment the words are sent until the reply is spoken ("Thinking",
     * "Running a command", "Still working…"); null when there is nothing in progress (core/assistant/Doing.kt).
     */
    val doing: String? = null,
)

/**
 * One voice conversation (docs/PLAN-ASSISTANT.md, decisions 3–8): listen → transcribe on the brain → send to `main`
 * as surface "voice-assistant" → speak the streamed reply sentence by sentence → listen again for a follow-up, until
 * a closing phrase, the brain's `voice end`, a hand-off or 7 s of silence. The device channel runs alongside, so the
 * brain's `phone`/`voice` requests reach this conversation (spoken confirmation, unlock, hand-off).
 */
class Conversation(private val ctx: Context, private val scope: CoroutineScope, private val host: Host) {
    interface Host {
        val locked: Boolean
        /** Show the bouncer; true once unlocked. */
        suspend fun unlock(): Boolean
        /** Start an activity (another app, or ours). */
        fun launch(intent: Intent): Boolean
        /** The conversation is over: close the sheet. */
        fun close()
    }

    val state = MutableStateFlow(AssistState())
    init { AssistLog.init(ctx) }
    @Volatile private var retryTap: CompletableDeferred<Boolean>? = null
    /** The room level from the last listen: a follow-up right after the reply can't measure it (the voice's tail). */
    @Volatile private var lastFloorDb: Double? = null
    /** The last reply ended with a question: listen longer for the answer, with a cue. */
    @Volatile private var replyAsked = false
    private val mic = Mic(ctx)
    private val out = SpeechOut(ctx, scope) { api() }
    private val earcons = Earcons()
    private val haptics = Haptics(ctx)
    private val micLock = Mutex()
    private var job: Job? = null
    @Volatile private var endAfterReply = false
    @Volatile private var handoffTo: String? = null
    private val requestsInFlight = AtomicInteger()
    @Volatile private var tap: CompletableDeferred<Confirm.Answer>? = null
    private var focus: AudioFocusRequest? = null

    private fun api(): Api? = Repo.voiceApi(host.locked)

    private val actions = PhoneActions(ctx, object : PhoneActions.Host {
        override val locked get() = host.locked
        override suspend fun confirm(question: String) = askYesNo(question)
        override suspend fun unlock(why: String) = unlockSaying(why)
        override fun launch(intent: Intent) = launchVisible(intent)
    })
    private val channel = DeviceChannel({ api() }) { onRequest(it) }

    fun start() {
        if (job != null) return
        job = scope.launch(Dispatchers.Main) {
            // The sheet shows the reply as it is spoken, and "speaking" when audio really plays (not when text arrives).
            val ui = launch { out.shown.collect { t -> state.update { it.copy(reply = t) } } }
            val playing = launch {
                out.speaking.collect { on ->
                    if (on) state.update { it.copy(phase = Phase.SPEAKING, doing = null, note = if (out.fallbackVoice.value) "Fallback voice" else it.note) }
                }
            }
            try { run() } finally { ui.cancel(); playing.cancel() }
        }
    }

    /** Close now (tap outside, back, the sheet hidden). */
    fun stop() {
        val j = job ?: return
        job = null
        j.cancel()
        out.shutdown()
        earcons.release(); haptics.release()
        releaseFocus()
        Repo.presenceInFront(Repo.foreground.value)
        state.update { it.copy(phase = Phase.CLOSED) }
    }

    /** The sheet went away mid-unlock: finish this turn headless (no more listening), then stop. */
    fun detach() { endAfterReply = true; detached = true }
    @Volatile private var detached = false

    /** The mic button: stop talking and listen (manual barge-in). */
    fun interrupt() { out.stop() }

    /** "Try again" after a failure: listen again instead of closing. */
    fun retry() { retryTap?.complete(true) }

    /** The Yes / No buttons on a confirmation. */
    fun answer(yes: Boolean) { tap?.complete(if (yes) Confirm.Answer.YES else Confirm.Answer.NO) }

    /** "Open in app": the whole thread on the phone. */
    fun openInApp() { handoffTo = "main"; out.stop(); scope.launch(Dispatchers.Main) { handoff("main") } }

    private suspend fun run() {
        AssistLog.i("session start (locked=${host.locked}, pause ${Repo.prefs.assistantPauseMs} ms)")
        Repo.presenceInFront(true)
        takeFocus()
        try {
            if (api() == null) {
                say("Pair this phone with your Aetheris first."); out.drain(); return
            }
            coroutineScope {
                val chan = launch { channel.run() }
                try { loop() } finally { chan.cancel() }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Mic.NoPermission) {
            state.update { it.copy(note = "Aetheris needs the microphone: allow it in the app") }
            say("I need the microphone. Allow it in the Aetheris app."); out.drain()
        } catch (e: Exception) {
            AssistLog.w("conversation failed", e)
            state.update { it.copy(phase = Phase.FAILED, note = "Something went wrong: ${e.javaClass.simpleName} ${e.message.orEmpty()}".trim(), doing = null) }
            kotlinx.coroutines.delay(6_000)   // long enough to read it
        } finally {
            AssistLog.i("session end (${state.value.phase}${state.value.note?.let { ", $it" } ?: ""})")
            if (job != null) { earcons.closed(); haptics.closed(); if (detached) stop() else host.close() }
        }
    }

    private suspend fun loop() {
        var misses = 0
        var first = true
        earcons.listening(); haptics.listening()
        while (true) {
            if (!first) {
                kotlinx.coroutines.delay(250)            // let the reply's echo die before listening
                if (replyAsked) { earcons.listening(); haptics.listening() }   // your turn: it asked something
            }
            val clip = listen(followUp = !first, noSpeechMs = if (first) FOLLOW_UP_MS else followUpMs(asked = replyAsked))   // the opening listen isn't the setting
                ?: run { AssistLog.i("nobody spoke${if (replyAsked) " after its question" else ""}: closing"); return }
            replyAsked = false
            first = false
            state.update { it.copy(phase = Phase.TRANSCRIBING, doing = "Turning your words into text") }
            val t0 = System.currentTimeMillis()
            val text = try {
                transcribe(clip).let { if (fromWake) dev.nullsect0r.aetheris.core.assistant.WakeName.strip(it) else it }
            } catch (e: IOException) {
                AssistLog.w("stt failed after ${System.currentTimeMillis() - t0} ms", e)
                say("I couldn't turn that into text: ${why(e)}."); out.drain()
                if (failed("Speech recognition failed: ${why(e)}")) continue else return
            }
            AssistLog.i("stt ${clip.size / 16} ms of audio -> ${System.currentTimeMillis() - t0} ms")
            if (fromWake && dev.nullsect0r.aetheris.core.assistant.WakeName.isOnlyName(text)) {
                // Only the name was heard (the request comes after the tone): listen again, don't send "Aetheris".
                AssistLog.i("heard only the name: listening for the request")
                state.update { it.copy(doing = null) }
                replyAsked = true                        // its turn: the listening tone and the longer window
                continue
            }
            if (text.isBlank()) {
                state.update { it.copy(doing = null) }
                if (++misses >= 2) return
                say("Sorry, I didn't catch that."); out.drain(); continue
            }
            misses = 0
            earcons.heard(); haptics.heard()
            out.newReply()
            state.update { it.copy(heard = text, reply = "", phase = Phase.THINKING, doing = "Sending it to Aetheris") }
            if (Closing.isClosing(text, Closing.effective(Repo.prefs.closingCustom, Repo.prefs.closingOff))) return
            val turn = brainTurn(text)
            state.update { it.copy(doing = null) }
            AssistLog.i("turn $turn handoff=$handoffTo end=$endAfterReply")
            when (turn) {
                Turn.Done -> {}
                is Turn.Offline -> { offline(text, turn.why); if (failed("Couldn't send it: ${turn.why}")) continue else return }
                Turn.Slow -> { say("This is taking a while. I'll notify you."); out.drain(); return }
            }
            if (!BARGE_IN) out.drain()
            handoffTo?.let { out.drain(); handoff(it); return }
            if (endAfterReply) { out.drain(); return }
        }
    }

    // ---- listening

    /** The clip being transcribed began with the wake word's hand-over: it may start with the end of the name. */
    private var fromWake = false

    private suspend fun listen(followUp: Boolean, noSpeechMs: Int = FOLLOW_UP_MS): ShortArray? = micLock.withLock {
        // Opened by the wake word: what it heard after the name comes first (and its room level).
        val handover = if (!followUp) dev.nullsect0r.aetheris.assistant.wake.WakeWord.takeHandover() else null
        fromWake = handover != null
        handover?.let { AssistLog.i("wake hand-over: ${it.first.size / 16} ms of audio after the name, room ${"%.0f".format(it.second)} dB") }
        val ep = Endpointer(hangoverMs = Repo.prefs.assistantPauseMs, noSpeechMs = noSpeechMs,
            knownFloorDb = handover?.second ?: if (followUp) lastFloorDb else null)
        val playing = followUp && BARGE_IN && out.pending.value > 0
        if (!playing) state.update { it.copy(phase = Phase.LISTENING, level = 0f) }
        coroutineScope {
            val rearm = if (playing) launch { out.drain(); ep.rearm(); state.update { it.copy(phase = Phase.LISTENING) } } else null
            try {
                val t0 = System.currentTimeMillis()
                mic.record(ep, echoCancel = BARGE_IN, preroll = handover?.first,
                    onLevel = { db -> state.update { it.copy(level = ((db + 60) / 50).toFloat().coerceIn(0f, 1f)) } },
                    onSpeechStart = { if (playing) out.stop(); state.update { it.copy(phase = Phase.HEARING) } })
                    .also { clip ->
                        if (lastFloorDb == null || !followUp) lastFloorDb = ep.floorDb
                        AssistLog.i("listened ${System.currentTimeMillis() - t0} ms: ${ep.state}, speech from ${ep.speechStartMs} ms, " +
                            "clip ${(clip?.size ?: 0) / 16} ms, room ${"%.0f".format(ep.floorDb)} dB, peak ${"%.0f".format(ep.peakDb)} dB")
                    }
            } finally { rearm?.cancel() }
        }
    }

    private suspend fun transcribe(pcm: ShortArray): String {
        val a = api() ?: throw IOException("Not paired")
        return withContext(Dispatchers.IO) { a.stt(Wav.encode(pcm)) }.text.trim()
    }

    // ---- the brain turn

    private sealed interface Turn {
        data object Done : Turn
        data object Slow : Turn
        /** The message couldn't be sent; [why] is said aloud. */
        data class Offline(val why: String) : Turn
    }

    /** Send [text] to main and speak the reply as it streams; returns when the turn ends. */
    private suspend fun brainTurn(text: String): Turn = coroutineScope {
        val voice = api() ?: return@coroutineScope Turn.Offline("this phone isn't paired")
        val events = Channel<Event>(Channel.UNLIMITED)
        val connected = CompletableDeferred<Unit>()
        val es = EventStream({ voice }, null)
        val stream = launch(Dispatchers.IO) {
            es.run({ events.trySend(it) }, { if (it is StreamSignal.Connected) connected.complete(Unit) })
        }
        try {
            // The backend subscribes a stream before it answers, so the reply can't be missed once the request is
            // there: wait briefly for it to open, then send regardless (an older web server sends no bytes until the
            // first ping, 15 s, and waiting for those made every turn fail).
            val t0 = System.currentTimeMillis()
            val open = withTimeoutOrNull(CONNECT_MS) { connected.await() } != null
            withTimeoutOrNull(1500) { channel.ready.await() }   // let the device channel say hello first (phone actions)
            AssistLog.i("stream ${if (open) "open" else "not confirmed"} after ${System.currentTimeMillis() - t0} ms; device channel ${channel.online.value}")
            val cid = "c-voice-" + UUID.randomUUID().toString().take(12)
            try {
                withContext(Dispatchers.IO) { voice.send("main", text, cid, null, emptyList()) }
            } catch (e: IOException) {
                AssistLog.w("send failed", e)
                return@coroutineScope Turn.Offline(why(e))
            }
            AssistLog.i("sent after ${System.currentTimeMillis() - t0} ms")
            state.update { it.copy(doing = Doing.THINKING) }
            follow(events, cid)
        } finally {
            es.cancel()      // the blocking read only notices a cancelled coroutine at the next ping (15 s)
            stream.cancel()
        }
    }

    private suspend fun follow(events: Channel<Event>, cid: String): Turn {
        val chunker = SpeechChunker()
        val started = System.currentTimeMillis()
        var echoed = false
        var turn: String? = null
        var fed = false
        var deltasSinceMessage = false
        var block: String? = null
        var filler = false
        var lastEvent = System.currentTimeMillis()
        val open = LinkedHashMap<String, String>()   // call id -> phrase, for the status line
        val reply = StringBuilder()
        fun doing(d: String?) { if (state.value.doing != d) state.update { it.copy(doing = d) } }
        fun speak(parts: List<String>) {
            // Queued for the voice; the sheet shows each sentence as it is spoken (SpeechOut.shown).
            parts.forEach { out.say(it); reply.append(if (reply.isEmpty()) "" else " ").append(it) }
            replyAsked = reply.trimEnd().endsWith("?")
        }
        while (true) {
            val e = withTimeoutOrNull(500) { events.receive() }
            val waited = System.currentTimeMillis() - started
            if (e == null) {
                // Honest when nothing has come for a while: the brain or the connection is slow, not stuck silently.
                val quiet = System.currentTimeMillis() - lastEvent
                if (!fed && quiet > 8_000) doing(if (quiet > 25_000) "Still working… this one is slow" else "Still working…")
                val busy = requestsInFlight.get() > 0
                if (!fed && !busy && !filler && waited > FILLER_MS) { filler = true; out.say("On it.", show = false) }
                if (!fed && !busy && waited > SLOW_MS) return Turn.Slow
                if (waited > MAX_TURN_MS) { speak(chunker.finish()); return Turn.Done }
                continue
            }
            if (e.thread != "main") continue
            if (turn == null || e.turn == turn) lastEvent = System.currentTimeMillis()
            if (e.kind != "text_delta" && e.kind != "thinking_delta") AssistLog.i("event ${e.kind} turn=${e.turn} after ${waited}ms")
            when (e.kind) {
                "message" -> when (e.str("role")) {
                    "user" -> if (e.str("client_id") == cid) echoed = true
                    // A message whose text didn't stream as deltas (some turns say a line before their tools).
                    "assistant" -> if (turn != null && e.turn == turn && e.str("urgency") == null) {
                        if (!deltasSinceMessage) { fed = true; speak(chunker.feed(e.str("text").orEmpty() + "\n")) }
                        deltasSinceMessage = false
                    }
                }
                "turn_start" -> if (echoed && turn == null && e.str("actor") == "aetheris") { turn = e.turn; doing(Doing.THINKING); AssistLog.i("turn started after ${waited} ms") }
                "thinking_delta", "thinking" -> if (turn != null && e.turn == turn && open.isEmpty()) doing(Doing.THINKING)
                "tool_call" -> if (turn != null && e.turn == turn) {
                    val input = (e.data["input"] as? JsonObject)?.mapValues { (_, v) -> (v as? JsonPrimitive)?.contentOrNull } ?: emptyMap()
                    val phrase = Doing.of(e.str("name").orEmpty(), e.str("kind"), input)
                    if (phrase != null) { open[e.str("call_id") ?: "c${open.size}"] = phrase; doing(phrase) }
                }
                "tool_result" -> if (turn != null && e.turn == turn) {
                    // The subscription path's results don't carry the call's id: then the oldest open call ended.
                    val id = e.str("call_id")
                    if (id != null && open.containsKey(id)) open.remove(id) else open.keys.firstOrNull()?.let { open.remove(it) }
                    doing(open.values.lastOrNull() ?: Doing.THINKING)
                }
                "text_delta" -> if (turn != null && e.turn == turn) {
                    if (!fed) AssistLog.i("first words after ${waited} ms")
                    val b = e.str("block")
                    if (block != null && b != block) speak(chunker.feed("\n"))   // a new text block is a new sentence
                    block = b
                    fed = true; deltasSinceMessage = true
                    speak(chunker.feed(e.str("text").orEmpty()))
                }
                "turn_end" -> if (turn != null && e.turn == turn) {
                    speak(chunker.finish())
                    if (!fed && e.str("status") != "done") { say("Something went wrong on my side.") }
                    return Turn.Done
                }
            }
        }
    }

    /** The brain can't be reached: the on-phone grammar for the simple things, else say so. */
    private suspend fun offline(text: String, why: String) {
        state.update { it.copy(note = "Couldn't send: $why") }
        val local = LocalIntents.parse(text)
        if (local == null) { say("I couldn't send that to Aetheris: $why."); out.drain(); return }
        val args = JsonObject(local.args.mapValues { (_, v) -> when (v) { is Number -> JsonPrimitive(v); is Boolean -> JsonPrimitive(v); else -> JsonPrimitive(v?.toString()) } })
        val r = actions.run(local.action, args)
        say(if (r.status == "approved") (r.output ?: "Done.") else if (r.status == "denied") "Okay, I won't." else "I couldn't do that: ${r.error}")
        out.drain()
    }

    // ---- the device channel

    private suspend fun onRequest(req: DeviceRequest): DeviceResult {
        AssistLog.i("request ${req.action} ${req.args}")
        requestsInFlight.incrementAndGet()
        try {
            val action = req.args.str("action").orEmpty()
            return when (req.action) {
                "phone" -> actions.run(action, JsonObject(req.args - "action"))
                "voice" -> when (action) {
                    "end" -> { endAfterReply = true; DeviceResult.done("The conversation ends after this reply") }
                    "open_thread" -> {
                        val t = req.args.str("thread")?.takeIf { it.isNotBlank() } ?: "main"
                        handoffTo = t; DeviceResult.done("The app opens $t after this reply")
                    }
                    "ask_unlock" -> if (!host.locked) DeviceResult.done("Already unlocked")
                        else if (unlockSaying(null)) DeviceResult.done("Unlocked") else DeviceResult.denied("Not unlocked")
                    else -> DeviceResult.failed("Unknown voice command: $action")
                }
                "open_url" -> openUrl(req.args)
                else -> DeviceResult.failed("The phone can't do ${req.action}")
            }
        } finally {
            requestsInFlight.decrementAndGet()
        }
    }

    private suspend fun openUrl(args: JsonObject): DeviceResult {
        val url = args.str("url")
        if (url != null) {
            if (!url.startsWith("https://") && !url.startsWith("http://")) return DeviceResult.failed("Only web links")
            if (askYesNo("Open ${Uri.parse(url).host}? Say yes to open it.") != Confirm.Answer.YES) return DeviceResult.denied()
            return if (launchVisible(Intent(Intent.ACTION_VIEW, Uri.parse(url)))) DeviceResult.done("Opened") else DeviceResult.failed("No browser")
        }
        val app = args.str("app") ?: return DeviceResult.failed("open_url needs url or app")
        return actions.run("open_app", JsonObject(mapOf("name" to JsonPrimitive(app))))
    }

    /** Ask aloud (and on the sheet, with Yes/No buttons); the first answer wins. Unclear or silence is no. */
    private suspend fun askYesNo(question: String): Confirm.Answer = coroutineScope {
        out.drain()
        state.update { it.copy(phase = Phase.CONFIRMING, question = question, doing = null) }
        out.say(question, show = false); out.drain()      // the question shows on its own line
        val t = CompletableDeferred<Confirm.Answer>().also { tap = it }
        val voice = async {
            val clip = listen(followUp = false, noSpeechMs = 6000) ?: return@async Confirm.Answer.UNCLEAR
            state.update { it.copy(phase = Phase.TRANSCRIBING) }
            val heard = runCatching { transcribe(clip) }.getOrDefault("")
            state.update { it.copy(heard = heard) }
            Confirm.answer(heard)
        }
        val r = select { t.onAwait { it }; voice.onAwait { it } }
        voice.cancel(); tap = null
        state.update { it.copy(question = null, phase = Phase.THINKING) }
        if (r != Confirm.Answer.YES) say("Okay, I won't.")
        r
    }

    private suspend fun unlockSaying(why: String?): Boolean {
        if (!host.locked) return true
        why?.let { say(it); out.drain() }
        state.update { it.copy(phase = Phase.UNLOCKING) }
        val ok = host.unlock()
        state.update { it.copy(phase = Phase.THINKING) }
        return ok
    }

    /** Another app's screen: it needs an unlocked phone to be seen (timers and alarms set without one). */
    private fun launchVisible(intent: Intent): Boolean {
        // Another app's screen takes over: the sheet closes once the reply has been said.
        if (!intent.getBooleanExtra(android.provider.AlarmClock.EXTRA_SKIP_UI, false)) endAfterReply = true
        if (host.locked && !intent.getBooleanExtra(android.provider.AlarmClock.EXTRA_SKIP_UI, false)) {
            scope.launch(Dispatchers.Main) { if (unlockSaying(null)) host.launch(intent) }
            return true
        }
        return host.launch(intent)
    }

    private suspend fun handoff(thread: String) {
        AssistLog.i("handoff to $thread locked=${host.locked}")
        if (host.locked && !unlockSaying(null)) return
        host.launch(Intent(Intent.ACTION_VIEW, Uri.parse("aetheris://thread/" + Uri.encode(thread))).setPackage(ctx.packageName))
    }

    /**
     * Something failed: it stays on the sheet with the reason and a "Try again" button (it used to close at once, and
     * the reason went with it). -> true when the owner tapped Try again within 20 s.
     */
    private suspend fun failed(why: String): Boolean {
        AssistLog.w("failed: $why")
        state.update { it.copy(phase = Phase.FAILED, note = why, doing = null) }
        val d = CompletableDeferred<Boolean>().also { retryTap = it }
        val again = withTimeoutOrNull(20_000) { d.await() } ?: false
        retryTap = null
        if (again) { out.newReply(); state.update { it.copy(note = null, reply = "") } }
        return again
    }

    /** What failed, said the way it can be heard ("the server took too long", "no connection to your server"). */
    private fun why(e: Throwable): String = when (e) {
        is ApiError -> when (e.code) {
            401 -> "this phone isn't paired any more"
            403 -> "this phone isn't allowed to (${e.message})"
            404 -> "your server doesn't have that"
            413 -> "the recording was too long"
            502 -> "your website can't reach the Aetheris server"
            503 -> "the server isn't ready (${e.message})"
            else -> "the server answered with an error ${e.code}"
        }
        is java.net.SocketTimeoutException -> "the server took too long"
        is java.net.UnknownHostException, is java.net.ConnectException -> "there's no connection to your server"
        is javax.net.ssl.SSLException -> "a secure connection failed"
        else -> e.message ?: "something failed"
    }

    private fun say(text: String) {
        out.newReply()
        out.say(text)          // shown as it is spoken
    }

    private fun takeFocus() {
        val am = ctx.getSystemService(AudioManager::class.java)
        val f = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(SpeechOut.ATTRS).build()
        focus = f
        runCatching { am.requestAudioFocus(f) }
    }

    private fun releaseFocus() {
        val f = focus ?: return
        focus = null
        runCatching { ctx.getSystemService(AudioManager::class.java).abandonAudioFocusRequest(f) }
    }

    companion object {
        /** Listen while the reply plays and stop it when Ari talks. Off until the M0 spike shows echo cancellation works. */
        @Volatile var BARGE_IN = false
        /** How long it keeps listening after it answers (the default of Settings → Voice → Keep listening). */
        const val FOLLOW_UP_MS = 7_000
        /** After a reply that asked something ("What do you want it to say?"): this much longer for the answer. */
        const val ASKED_EXTRA_MS = 5_000
        /** The follow-up window choices: ms to label. */
        val FOLLOW_UPS = listOf(4_000 to "Short", FOLLOW_UP_MS to "Normal", 12_000 to "Long")

        /** The no-speech window for the next turn: the setting, plus [ASKED_EXTRA_MS] after a question. */
        fun followUpMs(asked: Boolean, setting: Int = Repo.prefs.assistantFollowUpMs): Int =
            setting.coerceIn(2_000, 30_000) + if (asked) ASKED_EXTRA_MS else 0
        private const val TAG = "AetherisAssist"
        const val CONNECT_MS = 3_000L
        const val FILLER_MS = 4_000L
        const val SLOW_MS = 25_000L
        const val MAX_TURN_MS = 180_000L

        private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull
    }
}
