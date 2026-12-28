// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.data

import android.content.Context
import dev.nullsect0r.aetheris.Prefs
import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.Change
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.Item
import dev.nullsect0r.aetheris.core.LiveTurn
import dev.nullsect0r.aetheris.core.ThreadStore
import dev.nullsect0r.aetheris.net.Api
import dev.nullsect0r.aetheris.net.ApiError
import dev.nullsect0r.aetheris.net.AppSettings
import dev.nullsect0r.aetheris.demo.DemoBackend
import dev.nullsect0r.aetheris.net.Backend
import dev.nullsect0r.aetheris.net.PairResult
import dev.nullsect0r.aetheris.net.StreamSignal
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.notify.CheckWorker
import dev.nullsect0r.aetheris.notify.Notifier
import dev.nullsect0r.aetheris.notify.PushRules
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

/** One thread's chat as the screen draws it. */
data class ThreadUi(
    val items: List<Item> = emptyList(),
    val live: Map<String, LiveTurn> = emptyMap(),
    val more: Boolean = true,
    val loaded: Boolean = false,
    val loading: Boolean = false,
    val loadingOlder: Boolean = false,
    val error: String? = null,
    /** The thread's activity feed (core/Activity.kt), newest first; never in [items]. */
    val activity: List<dev.nullsect0r.aetheris.core.ActivityEntry> = emptyList(),
)

enum class Conn { OFF, CONNECTING, LIVE, RETRYING }

/** Something a thread-list load said, for the screen. */
data class ListState(val loading: Boolean = false, val error: String? = null, val loadedOnce: Boolean = false)

/**
 * The app's single source of truth: the instance connection, the thread list, an in-memory cache
 * of open threads (a [ThreadStore] each, the newest [CACHE] kept), the live stream and settings.
 * Store mutations run one at a time on [serial], in stream order.
 */
@OptIn(ExperimentalCoroutinesApi::class, FlowPreview::class)
object Repo {
    private const val CACHE = 8

    lateinit var prefs: Prefs
        private set
    private lateinit var app: Context

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    const val SURFACE = "mobile-app"
    const val VOICE_SURFACE = "voice-assistant"
    private val serial = Dispatchers.Default.limitedParallelism(1)

    val foreground = MutableStateFlow(false)
    /** The thread on screen (its notifications are not shown). */
    val visibleThread = MutableStateFlow<String?>(null)
    /** The live-connection service is running: the stream notifies (PushRules), app open or not. */
    @Volatile var liveNotify = false
    val paired = MutableStateFlow(false)
    /** The token was refused (401): the device was removed on the website. */
    val authLost = MutableStateFlow(false)
    val conn = MutableStateFlow(Conn.OFF)
    val settings = MutableStateFlow(AppSettings())

    private val _threads = MutableStateFlow<List<ThreadInfo>>(emptyList())
    val threads: StateFlow<List<ThreadInfo>> = _threads.asStateFlow()
    val listState = MutableStateFlow(ListState())

    /** New assistant messages as they arrive on the stream (voice replies listen here). */
    private val _arrivals = MutableSharedFlow<Event>(extraBufferCapacity = 32)
    val arrivals: SharedFlow<Event> = _arrivals

    private val stores = LinkedHashMap<String, ThreadStore>(16, 0.75f, true)
    private val uis = HashMap<String, MutableStateFlow<ThreadUi>>()
    private val incoming = Channel<Event>(Channel.UNLIMITED)
    private val threadsRequests = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    private var streamJob: Job? = null

    fun init(context: Context): Repo {
        if (::app.isInitialized) return this
        app = context.applicationContext
        prefs = Prefs(app)
        Images.init(app)
        DemoBackend.assets = { path -> runCatching { app.assets.open(path).use { it.readBytes() } }.getOrNull() }
        paired.value = prefs.paired
        demo.value = prefs.demo
        settings.value = prefs.settings
        scope.launch(serial) { for (e in incoming) handle(e) }
        scope.launch { threadsRequests.debounce(400).collect { refreshThreads() } }
        return this
    }

    /** The instance, or the in-process demo (which never touches the network). */
    /** Messages from the phone app carry surface "mobile-app" (docs/protocol.md, "Surfaces"). */
    fun api(): Backend = if (prefs.demo) DemoBackend else Api(prefs.instanceUrl, prefs.token, SURFACE)

    /**
     * The voice assistant's client (assistant/): its messages carry surface "voice-assistant" and whether the phone
     * is locked. Null in the demo and when unpaired (the assistant needs a real instance).
     */
    fun voiceApi(locked: Boolean): Api? = if (prefs.demo || !prefs.paired) null else Api(prefs.instanceUrl, prefs.token, VOICE_SURFACE, locked)

    val demo = MutableStateFlow(false)

    // ------------------------------------------------------------------ pairing

    fun savePairing(server: String, r: PairResult) {
        prefs.instanceUrl = server
        prefs.instanceName = r.instance.name.ifBlank { "Aetheris" }
        prefs.deviceName = r.device.name
        prefs.deviceId = r.device.id
        prefs.token = r.token
        prefs.lastSeenId = -1
        prefs.demo = false
        demo.value = false
        authLost.value = false
        paired.value = true
        CheckWorker.schedule(app)
        if (foreground.value) startStream()
        dev.nullsect0r.aetheris.assistant.wake.WakeWord.start(app, "paired")
        scope.launch { refreshThreads(); refreshSettings() }
        scope.launch { dev.nullsect0r.aetheris.WatchSetup.announce(app) }
    }

    /** Setup → Try the demo. */
    fun startDemo() {
        DemoBackend.reset()
        Images.clear(demo = true)
        prefs.unpair()
        prefs.demo = true
        prefs.instanceName = "Aetheris"
        prefs.deviceName = "Demo"
        demo.value = true
        authLost.value = false
        paired.value = true
        if (foreground.value) startStream()
        scope.launch { refreshThreads(); refreshSettings() }
    }

    /** The demo bar's Exit demo: back to setup, nothing kept. */
    fun exitDemo() {
        unpair()
        DemoBackend.reset()
        Images.clear(demo = true)
    }

    fun unpair() {
        stopStream()
        Images.clear(demo = false)
        demo.value = false
        CheckWorker.cancel(app)
        prefs.unpair()
        scope.launch { dev.nullsect0r.aetheris.WatchSetup.withdraw(app) }
        dev.nullsect0r.aetheris.widget.AetherisWidget.clear(app)
        scope.launch(serial) {
            stores.clear()
            uis.values.forEach { it.value = ThreadUi() }
            uis.clear()
        }
        _threads.value = emptyList()
        listState.value = ListState()
        settings.value = AppSettings()
        control.value = null
        controlAvailable.value = false
        authLost.value = false
        paired.value = false
    }

    private fun noteError(e: Throwable) {
        if (e is ApiError && e.unauthorized) authLost.value = true
    }

    fun describe(e: Throwable): String = when (e) {
        is ApiError -> e.message ?: "Error ${e.code}"
        is java.net.UnknownHostException -> "Can't find the instance. Check the connection."
        is java.net.SocketTimeoutException -> "The instance didn't answer in time."
        is java.net.ConnectException -> "Can't connect to the instance."
        is javax.net.ssl.SSLException -> "Secure connection failed (${e.message ?: "TLS"})."
        else -> e.message ?: "Something went wrong."
    }

    // ------------------------------------------------------------------ threads

    fun requestThreads() { threadsRequests.tryEmit(Unit) }

    suspend fun refreshThreads() {
        if (!prefs.paired) return
        listState.value = listState.value.copy(loading = true)
        try {
            val t = withContext(Dispatchers.IO) { api().threads() }
            _threads.value = t
            listState.value = ListState(loading = false, error = null, loadedOnce = true)
            // The home-screen widget shows these numbers (and the newest question).
            dev.nullsect0r.aetheris.widget.AetherisWidget.refresh(app, t)
        } catch (e: Exception) {
            noteError(e)
            listState.value = listState.value.copy(loading = false, error = describe(e))
        }
    }

    /**
     * POST usage {action, …}: the answer replaces the main thread's usage at once, so the chip and
     * the sheet don't wait for the next list refresh.
     */
    suspend fun usage(action: String, extra: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit = {}): Result<dev.nullsect0r.aetheris.net.UsageInfo> =
        withContext(Dispatchers.IO) {
            runCatching {
                api().usage(kotlinx.serialization.json.buildJsonObject {
                    put("action", kotlinx.serialization.json.JsonPrimitive(action)); extra()
                })
            }.onSuccess { u ->
                _threads.value = _threads.value.map { if (it.isMain) it.copy(usage = u) else it }
            }.onFailure(::noteError)
        }

    fun threadInfo(id: String): ThreadInfo? = _threads.value.firstOrNull { it.id == id }

    // ------------------------------------------------------------------ one thread

    /** The thread's chat; loads its newest events the first time. */
    fun thread(id: String): StateFlow<ThreadUi> {
        val flow = synchronized(uis) { uis.getOrPut(id) { MutableStateFlow(ThreadUi(loading = true)) } }
        scope.launch(serial) {
            if (stores[id] == null || !flow.value.loaded) loadNewest(id)
        }
        return flow
    }

    private fun ui(id: String) = synchronized(uis) { uis.getOrPut(id) { MutableStateFlow(ThreadUi()) } }

    private fun store(id: String): ThreadStore = stores.getOrPut(id) { ThreadStore(id) }.also {
        while (stores.size > CACHE) {
            val oldest = stores.keys.first()
            stores.remove(oldest)
            synchronized(uis) { uis.remove(oldest) }
        }
    }

    private fun publish(id: String, f: (ThreadUi) -> ThreadUi = { it }) {
        val s = stores[id] ?: return
        val flow = ui(id)
        flow.value = f(flow.value).copy(items = s.timeline, live = s.liveTurns(), more = s.more, activity = s.activity)
    }

    private suspend fun loadNewest(id: String) {
        ui(id).value = ui(id).value.copy(loading = true, error = null)
        try {
            val page = withContext(Dispatchers.IO) { api().events(id) }
            val s = store(id)
            s.addPage(page.events, page.more, olderPage = s.size == 0)
            page.events.mapNotNull { it.id }.maxOrNull()?.let { seen(it) }
            publish(id) { it.copy(loaded = true, loading = false, error = null) }
        } catch (e: Exception) {
            noteError(e)
            store(id)
            publish(id) { it.copy(loading = false, error = describe(e)) }
            ui(id).value = ui(id).value.copy(loading = false, error = describe(e))
        }
    }

    fun reload(id: String) { scope.launch(serial) { loadNewest(id) } }

    /** Older history (scrolled to the top). */
    fun loadOlder(id: String) {
        scope.launch(serial) {
            val s = stores[id] ?: return@launch
            val flow = ui(id)
            if (!s.more || flow.value.loadingOlder || s.oldestId == null) return@launch
            flow.value = flow.value.copy(loadingOlder = true)
            try {
                val page = withContext(Dispatchers.IO) { api().events(id, before = s.oldestId) }
                s.addPage(page.events, page.more, olderPage = true)
                if (page.events.isEmpty()) s.more = false
                publish(id) { it.copy(loadingOlder = false) }
            } catch (e: Exception) {
                noteError(e)
                flow.value = flow.value.copy(loadingOlder = false, error = describe(e))
            }
        }
    }

    /** Server search in one thread, leaving out what's loaded already; empty when unreachable or unsupported. */
    suspend fun searchOlder(id: String, q: String): List<Event> {
        if (q.trim().length < 3) return emptyList()
        val hits = try {
            withContext(Dispatchers.IO) { api().search(q.trim(), id, 20) }
        } catch (e: Exception) {
            return emptyList()
        }
        val have = withContext(serial) { stores[id]?.let { s -> hits.mapNotNull { h -> h.id?.takeIf { s.has(it) } }.toSet() } ?: emptySet() }
        return hits.filter { it.id !in have }
    }

    /** Pages a thread back until it holds event [eventId] (an older search hit); at most [pages] pages. */
    suspend fun loadUntil(id: String, eventId: Long, pages: Int = 25) {
        withContext(serial) {
            val s = stores[id] ?: return@withContext
            repeat(pages) {
                val oldest = s.oldestId ?: return@withContext
                if (!s.more || oldest <= eventId) return@withContext
                val page = try {
                    withContext(Dispatchers.IO) { api().events(id, before = oldest) }
                } catch (e: Exception) {
                    noteError(e)
                    return@withContext
                }
                s.addPage(page.events, page.more, olderPage = true)
                if (page.events.isEmpty()) s.more = false
            }
        }
        withContext(serial) { publish(id) }
    }

    // ------------------------------------------------------------------ writing

    /** Optimistic send: shown at once, matched to the echo by its client_id. */
    fun send(id: String, text: String, to: String?, attachments: List<Attachment> = emptyList()) {
        val cid = "c-" + UUID.randomUUID().toString()
        scope.launch(serial) {
            store(id).addPending(text, cid, System.currentTimeMillis() / 1000.0, attachments)
            publish(id)
            post(id, text, cid, to, attachments.map { it.id })
        }
    }

    fun retry(id: String, clientId: String, to: String?) {
        scope.launch(serial) {
            val m = stores[id]?.retryPending(clientId) ?: return@launch
            publish(id)
            post(id, m.text, clientId, to, m.attachments.map { it.id })
        }
    }

    /** "No reply yet · Resend": the same text (and images) again, as a new message. */
    fun resend(id: String, m: dev.nullsect0r.aetheris.core.MessageItem) =
        send(id, m.text, prefs.composeTarget(id).takeIf { id != "main" }, m.attachments)

    /** POST attachments for a prepared image; keeps its bytes so it shows without a download. */
    suspend fun upload(p: Images.Prepared): Attachment = withContext(Dispatchers.IO) {
        try {
            api().uploadAttachment(p.bytes, p.mime, p.name).also { Images.put(it.id, p.bytes) }
        } catch (e: Exception) {
            noteError(e)
            throw e
        }
    }

    fun discard(id: String, clientId: String) {
        scope.launch(serial) { stores[id]?.dropPending(clientId); publish(id) }
    }

    private fun post(id: String, text: String, cid: String, to: String?, attachments: List<String>) {
        scope.launch(Dispatchers.IO) {
            try {
                api().send(id, text, cid, to, attachments)
                requestThreads()
            } catch (e: Exception) {
                noteError(e)
                withContext(serial) { stores[id]?.failPending(cid); publish(id) { it.copy(error = describe(e)) } }
            }
        }
    }

    /** POST threads/{id}/control → the backend's text, or an error. */
    suspend fun control(id: String, action: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching { api().control(id, action).text ?: "Done." }.onFailure(::noteError).also { requestThreads() }
    }

    suspend fun answer(qid: String, answer: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching { api().answer(qid, answer); Unit }.onFailure(::noteError)
    }

    // ------------------------------------------------------------------ the owner's controls over Aetheris

    /** GET control (docs/protocol.md, "Owner controls"); null until read. Polled while the app is in front. */
    val control = MutableStateFlow<dev.nullsect0r.aetheris.core.ControlState?>(null)
    /** The backend has the control routes (a 404 hides the controls). */
    val controlAvailable = MutableStateFlow(false)
    /** The newest live acknowledgement on main ("Got it — …"), for a few seconds. */
    val controlAck = MutableStateFlow<String?>(null)
    private var ackJob: Job? = null
    private var statusJob: Job? = null

    /** Plain requests, independent of the stream: they must work while Aetheris's own turn is hung. */
    suspend fun refreshControl() {
        if (!prefs.paired) return
        try {
            val got = withContext(Dispatchers.IO) { api().controlState() }
            control.value = got.copy(status = control.value?.status ?: emptyMap())   // status lines are event-only
            controlAvailable.value = true
        } catch (e: ApiError) {
            if (e.code == 404) controlAvailable.value = false
            noteError(e)
        } catch (_: Exception) { /* offline: keep the last state */ }
    }

    /** "stop" hard-kills Aetheris's running turn (it starts fresh on the owner's next message) → the short result. */
    suspend fun hold(action: String, reason: String? = null): Result<String> = withContext(Dispatchers.IO) {
        runCatching { val r = api().hold(action, reason); control.value = (control.value ?: dev.nullsect0r.aetheris.core.ControlState()).copy(hold = r.hold); r.text }
            .onFailure(::noteError).also { refreshControl() }
    }

    suspend fun stopAgents(): Result<String> = withContext(Dispatchers.IO) {
        runCatching { api().stopAgents(confirm = true).let { it.text.ifBlank { "Stopped ${it.ids.size}." } } }
            .onFailure(::noteError).also { refreshControl(); requestThreads() }
    }

    suspend fun readNow(): Result<String> = withContext(Dispatchers.IO) {
        runCatching { api().readNow().text ?: "Reading them now." }.onFailure(::noteError).also { refreshControl() }
    }

    private fun noteControl(e: Event) {
        if (e.thread != "main") return
        if (e.kind == "control") {
            control.value = dev.nullsect0r.aetheris.core.Control.apply(control.value, e.data)
            controlAvailable.value = true
            // stale guard: a still-working line with no update for 120 s (a lost clear) goes
            if ("status" in e.data) {
                statusJob?.cancel()
                statusJob = scope.launch {
                    kotlinx.coroutines.delay(dev.nullsect0r.aetheris.core.Control.STATUS_STALE_MS + 1_000)
                    control.value = dev.nullsect0r.aetheris.core.Control.dropStatus(control.value, System.currentTimeMillis())
                }
            }
        } else if (e.kind == "turn_end") {
            control.value = dev.nullsect0r.aetheris.core.Control.dropStatus(control.value)
        } else if (e.kind == "notice" && e.id == null) {
            controlAck.value = e.str("text") ?: return
            ackJob?.cancel()
            ackJob = scope.launch { kotlinx.coroutines.delay(8_000); controlAck.value = null }
        }
    }

    // ------------------------------------------------------------------ settings

    suspend fun refreshSettings() {
        if (!prefs.paired) return
        runCatching { withContext(Dispatchers.IO) { api().settings() } }
            .onSuccess { prefs.settings = it; settings.value = it }
            .onFailure(::noteError)
    }

    fun updateSettings(s: AppSettings) {
        prefs.settings = s
        settings.value = s
        scope.launch(Dispatchers.IO) { runCatching { api().putSettings(s) }.onFailure(::noteError) }
    }

    // ------------------------------------------------------------------ the stream

    private fun seen(id: Long) {
        if (id > prefs.lastSeenId) prefs.lastSeenId = id
    }

    fun startStream() {
        if (!prefs.paired || streamJob?.isActive == true) return
        conn.value = Conn.CONNECTING
        streamJob = scope.launch(Dispatchers.IO) {
            var since = prefs.lastSeenId.takeIf { it >= 0 }
            refreshThreads()
            if (since == null) since = _threads.value.mapNotNull { it.last?.eventId }.maxOrNull()?.also { seen(it) }
            launch { refreshSettings() }
            // The weekly usage (on the main thread) changes without a threads_changed: re-read the
            // list every 5 min while the stream runs (it stops with the stream, in the background).
            launch { while (true) { kotlinx.coroutines.delay(300_000); refreshThreads() } }
            // The owner's controls: GET control every 10 s, so the hold and the waiting count stay right even when
            // the stream misses a control event.
            launch { while (true) { refreshControl(); kotlinx.coroutines.delay(10_000) } }
            // Threads opened while the stream was off may have missed events: reload them after it's back.
            withContext(serial) { stores.keys.toList() }.forEach { reload(it) }
            api().stream(since,
                onEvent = { incoming.trySend(it) },
                onSignal = { sig ->
                    when (sig) {
                        StreamSignal.Connected -> conn.value = Conn.LIVE
                        is StreamSignal.Disconnected -> {
                            sig.error?.let(::noteError)
                            conn.value = if (sig.retryInMs < 0) Conn.OFF else Conn.RETRYING
                        }
                        is StreamSignal.Reset -> scope.launch(serial) {
                            sig.id?.let { prefs.lastSeenId = it }
                            val open = stores.keys.toList()
                            stores.values.forEach { it.clear() }
                            open.forEach { loadNewest(it) }
                            refreshThreads()
                        }
                    }
                },
            )
        }
    }

    // ------------------------------------------------------------------ presence (docs/protocol.md, "Presence")

    private var presenceJob: Job? = null
    @Volatile private var presenceCache: Pair<Long, dev.nullsect0r.aetheris.core.Presence>? = null

    /**
     * The app came to the front ([on]) or left it. While in front it heartbeats {"client": "android", "active": true}
     * every minute, so the owner's other clients (web, desktop, watch) hold their notifications; leaving sends
     * active:false at once. Nothing in the demo or unpaired.
     */
    fun presenceInFront(on: Boolean) {
        presenceJob?.cancel()
        presenceJob = null
        presenceJob = scope.launch(Dispatchers.IO) {
            if (on) {
                // Checks every few seconds, so pairing while the app is in front starts the heartbeat at once.
                var last = 0L
                while (true) {
                    val now = System.currentTimeMillis()
                    if (prefs.paired && !prefs.demo && now - last >= dev.nullsect0r.aetheris.core.Presence.EVERY_MS) {
                        last = now
                        runCatching { api().presence("android", true) }
                    }
                    kotlinx.coroutines.delay(5_000)
                }
            } else if (prefs.paired && !prefs.demo) runCatching { api().presence("android", false) }
        }
    }

    /** Should a notification this app is about to show be held (the owner is active on another client)? Cached briefly. */
    suspend fun heldElsewhere(): Boolean {
        if (!prefs.paired || prefs.demo) return false
        val now = System.currentTimeMillis()
        val p = presenceCache?.takeIf { now - it.first < dev.nullsect0r.aetheris.core.Presence.CACHE_MS }?.second
            ?: withContext(Dispatchers.IO) { runCatching { api().presenceState() }.getOrNull() }?.also { presenceCache = now to it }
        return dev.nullsect0r.aetheris.core.Presence.holds(p, now / 1000)
    }

    fun stopStream() {
        streamJob?.cancel()
        streamJob = null
        conn.value = Conn.OFF
    }

    private fun handle(e: Event) {
        e.id?.let(::seen)
        noteControl(e)
        if (liveNotify) PushRules.classify(e, settings.value)?.let { p ->
            // Not while the owner is active on another client (presence): checked just before showing.
            if (!PushRules.suppressed(p, foreground.value, visibleThread.value)) scope.launch { if (!heldElsewhere()) Notifier.show(app, p) }
        }
        // a project's run state, live (the threads_changed that follows re-reads the list)
        dev.nullsect0r.aetheris.core.RunStates.fromEvent(e)?.let { (project, run) ->
            _threads.value = dev.nullsect0r.aetheris.core.RunStates.withRun(_threads.value, project, run)
        }
        when (e.kind) {
            "threads_changed", "message", "turn_start", "turn_end", "question", "question_answered", "worker_state" -> requestThreads()
        }
        if (e.kind == "message" && e.id != null && e.str("role") == "assistant" &&
            System.currentTimeMillis() / 1000.0 - e.ts < 120
        ) _arrivals.tryEmit(e)
        val s = stores[e.thread] ?: return
        when (s.apply(e)) {
            Change.NONE -> {}
            Change.LIVE -> ui(e.thread).let { it.value = it.value.copy(live = s.liveTurns()) }
            Change.TIMELINE -> publish(e.thread)
        }
    }
}
