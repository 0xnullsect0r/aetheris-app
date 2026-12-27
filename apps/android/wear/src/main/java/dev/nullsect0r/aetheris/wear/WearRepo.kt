// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import dev.nullsect0r.aetheris.core.Change
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.Item
import dev.nullsect0r.aetheris.core.SeenKeys
import dev.nullsect0r.aetheris.core.ThreadStore
import dev.nullsect0r.aetheris.net.Api
import dev.nullsect0r.aetheris.net.StreamSignal
import dev.nullsect0r.aetheris.net.ThreadInfo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.ui.graphics.asImageBitmap
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * A thread on the watch: its chat items, whether it has loaded, and where they came from.
 * [savedAt] > 0 means the items are the offline cache's (saved then) until the network answers.
 */
data class WearThread(
    val items: List<Item> = emptyList(),
    val loaded: Boolean = false,
    val error: String? = null,
    val more: Boolean = false,
    val loadingOlder: Boolean = false,
    val savedAt: Long = 0,
)

/**
 * The watch's connection to the instance: its own device token (set up from the phone), the
 * thread list, the threads opened (a ThreadStore each, from :shared), the live stream while
 * the app is on screen, and the offline cache ([WearCache]) behind all of it.
 */
@OptIn(ExperimentalCoroutinesApi::class)
object WearRepo {
    private lateinit var p: SharedPreferences
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val serial = Dispatchers.Default.limitedParallelism(1)

    val paired = MutableStateFlow(false)
    val threads = MutableStateFlow<List<ThreadInfo>>(emptyList())
    val error = MutableStateFlow<String?>(null)
    /** The last thread-list load worked (false: showing the cache, or nothing). */
    val online = MutableStateFlow(true)
    /** When the thread list on screen was fetched (ms; 0 = never). */
    val homeSavedAt = MutableStateFlow(0L)
    /** The app is on screen (its own notifications stay quiet then). */
    @Volatile var onScreen = false

    private var presenceJob: kotlinx.coroutines.Job? = null

    /**
     * The watch app is open ([on]) or closed: heartbeat {"client": "wear", "active": true} every minute while open,
     * so the phone, web and desktop hold their notifications; active:false when it closes (docs/protocol.md, "Presence").
     */
    fun presenceOnScreen(on: Boolean) {
        presenceJob?.cancel()
        presenceJob = null
        presenceJob = scope.launch(Dispatchers.IO) {
            if (on) {
                // Checks every few seconds, so setting the watch up while it's open starts the heartbeat at once.
                var last = 0L
                while (true) {
                    val now = System.currentTimeMillis()
                    if (paired.value && now - last >= dev.nullsect0r.aetheris.core.Presence.EVERY_MS) {
                        last = now
                        runCatching { api().presence("wear", true) }
                    }
                    kotlinx.coroutines.delay(5_000)
                }
            } else if (paired.value) runCatching { api().presence("wear", false) }
        }
    }
    private val stores = HashMap<String, ThreadStore>()
    private val flows = HashMap<String, MutableStateFlow<WearThread>>()
    /** Threads loaded from the network in this session (the others show their cache first). */
    private val fresh = HashSet<String>()
    private val saves = HashMap<String, Job>()
    private val incoming = Channel<Event>(Channel.UNLIMITED)
    private var streamJob: Job? = null

    private lateinit var app: Context

    fun init(ctx: Context): WearRepo {
        if (::p.isInitialized) return this
        app = ctx.applicationContext
        p = app.getSharedPreferences("aetheris-wear", Context.MODE_PRIVATE)
        WearCache.init(app)
        paired.value = url.isNotEmpty() && token.isNotEmpty()
        // Open at once: the last thread list (a few KB) is on screen before the network answers.
        if (paired.value) WearCache.loadHome()?.let { threads.value = it.threads; homeSavedAt.value = it.savedAt }
        scope.launch(serial) { for (e in incoming) handle(e) }
        return this
    }

    val url: String get() = p.getString("url", "") ?: ""
    val name: String get() = p.getString("name", "Aetheris") ?: "Aetheris"
    private val token: String get() = p.getString("token", "")?.takeIf { it.isNotEmpty() }?.let { Vault.open(it) } ?: ""

    /** Stores the instance and token (from the phone, or the debug receiver). */
    fun pair(url: String, token: String, name: String) {
        p.edit().putString("url", url).putString("name", name).putString("token", Vault.seal(token)).apply()
        paired.value = true
        error.value = null
        scope.launch { refresh() }
        WatchChecks.sync(app)
    }

    // ---- watch settings (kept on the watch)

    /** Settings → Send dictation immediately: no confirm screen after speaking. */
    var sendImmediately: Boolean
        get() = p.getBoolean("sendImmediately", false)
        set(v) { p.edit().putBoolean("sendImmediately", v).apply(); settingsVersion.value++ }

    /** Settings → Notifications on the watch (when the phone isn't around): on by default. */
    var notifyOwn: Boolean
        get() = p.getBoolean("notifyOwn", true)
        set(v) { p.edit().putBoolean("notifyOwn", v).apply(); settingsVersion.value++; WatchChecks.sync(app) }

    /** The watch's own UnifiedPush endpoint registered with the instance (empty: none). */
    var pushEndpoint: String
        get() = p.getString("pushEndpoint", "") ?: ""
        set(v) { p.edit().putString("pushEndpoint", v).apply(); settingsVersion.value++ }

    var pushError: String
        get() = p.getString("pushError", "") ?: ""
        set(v) { p.edit().putString("pushError", v).apply(); settingsVersion.value++ }

    /** Notification keys already shown or seen on screen (core/Notify.kt), so each shows once. */
    @Synchronized fun firstTime(key: String): Boolean {
        val seen = SeenKeys.decode(p.getString("seenKeys", null))
        val first = seen.first(key)
        if (first) p.edit().putString("seenKeys", seen.encode()).apply()
        return first
    }

    /** Keys this watch notified itself (newest last): their bridged copies from the phone are excluded. */
    @Synchronized fun shownByWatch(key: String? = null): List<String> {
        val shown = SeenKeys.decode(p.getString("shownKeys", null), 40)
        if (key != null && shown.first(key)) p.edit().putString("shownKeys", shown.encode()).apply()
        return shown.toList()
    }

    /** Settings → Quick replies (empty: the defaults). */
    var quickReplies: List<String>
        get() = p.getString("quickReplies", null)?.let { runCatching { Event.json.decodeFromString<List<String>>(it) }.getOrNull() } ?: WearModel.QUICK
        set(v) { p.edit().putString("quickReplies", Event.json.encodeToString(v.map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(12))).apply(); settingsVersion.value++ }

    /** Bumped on every settings change, so screens recompose. */
    val settingsVersion = MutableStateFlow(0)

    /** A spoken message waiting for Send on the confirm screen. */
    val draft = MutableStateFlow<String?>(null)

    // ---- pairing on the watch (the code path, for when the phone can't hand over)

    /** GET /api/instance on [url] → its name. */
    suspend fun checkInstance(url: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching { Api(url).instance().name.ifBlank { "Aetheris" } }
    }

    /** POST /api/device/pair with an 8-character code from the website (or the phone app). */
    suspend fun pairWithCode(url: String, code: String, instanceName: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val r = Api(url).pair(code, "Watch")
            pair(url, r.token, r.instance.name.ifBlank { instanceName })
        }
    }

    // ---- images (attachments) with the watch's token, small and cached in memory

    private val images = object : android.util.LruCache<String, androidx.compose.ui.graphics.ImageBitmap>(8 * 1024) {
        override fun sizeOf(key: String, value: androidx.compose.ui.graphics.ImageBitmap) = (value.width * value.height * 4 / 1024).coerceAtLeast(1)
    }

    suspend fun image(a: dev.nullsect0r.aetheris.core.Attachment, maxPx: Int): androidx.compose.ui.graphics.ImageBitmap = withContext(Dispatchers.IO) {
        val key = "${a.id}@$maxPx"
        images.get(key)?.let { return@withContext it }
        val (bytes, _) = api().attachment(a.id)
        val bmp = android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(bytes))) { d, info, _ ->
            val s = maxPx.toFloat() / maxOf(info.size.width, info.size.height)
            if (s < 1f) d.setTargetSize(maxOf(1, (info.size.width * s).toInt()), maxOf(1, (info.size.height * s).toInt()))
            d.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
        }.asImageBitmap()
        images.put(key, bmp)
        bmp
    }

    fun unpair() {
        stopStream()
        // Stop pushing to this watch (best effort: the device may already be gone).
        if (pushEndpoint.isNotEmpty()) runCatching { WearPush.disable(app) }
        WatchChecks.cancel(app)
        p.edit().clear().apply()
        WearCache.clear()
        synchronized(stores) { stores.clear(); flows.clear(); fresh.clear() }
        threads.value = emptyList()
        homeSavedAt.value = 0
        paired.value = false
    }

    fun api() = Api(url, token)

    suspend fun refresh() {
        if (!paired.value) return
        try {
            val before = WearModel.counts(threads.value)
            val list = withContext(Dispatchers.IO) { api().threads() }
            threads.value = list
            val now = System.currentTimeMillis()
            homeSavedAt.value = now
            online.value = true
            error.value = null
            withContext(Dispatchers.IO) { WearCache.saveHome(list, now) }
            // The tile and the complication show these numbers: ask for a redraw when they change.
            if (WearModel.counts(list) != before) Surfaces.update(app)
        } catch (e: Exception) {
            // online: whether we reached the instance at all (a refusal is an error, not "offline").
            online.value = !offline(e)
            error.value = describe(e)
        }
    }

    /** A network failure (show the cache calmly) rather than the instance refusing us. */
    fun offline(e: Throwable?) = e is java.io.IOException && e !is dev.nullsect0r.aetheris.net.ApiError

    fun describe(e: Throwable): String = when (e) {
        is dev.nullsect0r.aetheris.net.ApiError -> if (e.unauthorized) "This watch was removed. Set it up again from the phone." else e.message ?: "Error"
        is java.net.UnknownHostException, is java.net.ConnectException -> "No connection"
        is java.net.SocketTimeoutException -> "The instance didn't answer"
        else -> e.message ?: "Something went wrong"
    }

    // ---- threads

    private fun flow(id: String) = synchronized(stores) { flows.getOrPut(id) { MutableStateFlow(WearThread()) } }

    fun thread(id: String): StateFlow<WearThread> {
        val f = flow(id)
        scope.launch(serial) {
            if (stores[id] == null) {
                // The cache first, so the conversation is there at once; then the network.
                val cached = withContext(Dispatchers.IO) { WearCache.loadThread(id) }
                if (cached != null && stores[id] == null) {
                    val s = ThreadStore(id).also { stores[id] = it }
                    s.addPage(cached.events, cached.more)
                    f.value = WearThread(s.timeline, true, null, s.more, savedAt = cached.savedAt)
                }
            }
            if (id !in fresh) load(id)
        }
        return f
    }

    private fun publish(id: String, err: String? = null, save: Boolean = true) {
        val s = stores[id] ?: return
        val f = flow(id)
        f.value = WearThread(s.timeline, true, err, s.more, loadingOlder = false, savedAt = if (id in fresh) 0 else f.value.savedAt)
        // Open questions seen on screen don't need a notification later.
        if (onScreen) WearModel.openQuestions(s.timeline).forEach { firstTime(dev.nullsect0r.aetheris.core.NotifyKeys.question(it.qid)) }
        if (save && id in fresh) scheduleSave(id)
    }

    /** Writes a thread's newest events to the cache a moment after its last change. */
    private fun scheduleSave(id: String) {
        synchronized(saves) {
            saves[id]?.cancel()
            saves[id] = scope.launch(Dispatchers.IO) {
                kotlinx.coroutines.delay(3000)
                val (events, more) = withContext(serial) { stores[id]?.let { it.recent(WearCache.EVENTS) to it.more } ?: return@withContext null to false }
                if (events != null) WearCache.saveThread(id, events, more)
            }
        }
    }

    private suspend fun load(id: String) {
        try {
            val page = withContext(Dispatchers.IO) { api().events(id, limit = 60) }
            val s = stores.getOrPut(id) { ThreadStore(id) }
            // What the cache held may end before a gap: start over from the newest page (pending sends stay).
            if (id !in fresh) s.clear()
            s.addPage(page.events, page.more)
            fresh += id
            publish(id)
        } catch (e: Exception) {
            val f = flow(id)
            f.value = if (f.value.loaded) f.value.copy(error = describe(e)) else WearThread(error = describe(e))
        }
    }

    /** Older history (scrolled to the top, with the crown or a swipe). */
    fun loadOlder(id: String) {
        scope.launch(serial) {
            val s = stores[id] ?: return@launch
            val f = flow(id)
            val before = s.oldestId ?: return@launch
            if (!s.more || f.value.loadingOlder) return@launch
            f.value = f.value.copy(loadingOlder = true)
            try {
                val page = withContext(Dispatchers.IO) { api().events(id, before = before, limit = 40) }
                s.addPage(page.events, page.more, olderPage = true)
                if (page.events.isEmpty()) s.more = false
                publish(id, save = false)
            } catch (e: Exception) {
                f.value = f.value.copy(loadingOlder = false, error = describe(e))
            }
        }
    }

    fun send(id: String, text: String, to: String?) {
        val cid = "c-" + UUID.randomUUID()
        scope.launch(serial) {
            stores.getOrPut(id) { ThreadStore(id) }.addPending(text, cid, System.currentTimeMillis() / 1000.0)
            publish(id, save = false)
            try {
                withContext(Dispatchers.IO) { api().send(id, text, cid, to) }
            } catch (e: Exception) {
                stores[id]?.failPending(cid)
                publish(id, describe(e), save = false)
            }
        }
    }

    /** "Not sent · Retry": the same message again with the same client_id (the server dedupes). */
    fun retry(id: String, clientId: String, to: String?) {
        scope.launch(serial) {
            val m = stores[id]?.retryPending(clientId) ?: return@launch
            publish(id, save = false)
            try {
                withContext(Dispatchers.IO) { api().send(id, m.text, clientId, to) }
            } catch (e: Exception) {
                stores[id]?.failPending(clientId)
                publish(id, describe(e), save = false)
            }
        }
    }

    suspend fun answer(qid: String, text: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching { api().answer(qid, text); Unit }.also { refresh() }
    }

    /** POST threads/{id}/control (pause, resume, interrupt) → the backend's words. */
    suspend fun control(id: String, action: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching { api().control(id, action).text?.takeIf { it.isNotBlank() } ?: "Done" }.also { refresh() }
    }

    // ---- live stream while the app is on screen

    fun startStream() {
        if (!paired.value || streamJob?.isActive == true) return
        streamJob = scope.launch(Dispatchers.IO) {
            refresh()
            val since = threads.value.mapNotNull { it.last?.eventId }.maxOrNull()
            // Threads opened while the stream was off may have missed events: reload them.
            withContext(serial) { fresh.clear(); synchronized(stores) { stores.keys.toList() } }.forEach { id -> launch(serial) { load(id) } }
            api().stream(since, onEvent = { incoming.trySend(it) }, onSignal = { s ->
                if (s is StreamSignal.Reset) scope.launch(serial) { fresh.clear(); stores.keys.toList().forEach { load(it) }; refresh() }
            })
        }
    }

    fun stopStream() {
        streamJob?.cancel()
        streamJob = null
    }

    private suspend fun handle(e: Event) {
        // A project's run state: the chip in the list and the project screens updates in place (core/RunStates);
        // it is internal (core/Internal.kt), never a chat row.
        if (e.kind == "run_state") {
            val next = WearModel.withRunEvent(threads.value, e)
            if (next !== threads.value) threads.value = next
            return
        }
        if (e.kind in setOf("threads_changed", "message", "turn_start", "turn_end", "question", "question_answered", "worker_state")) {
            scope.launch { refresh() }
        }
        val s = stores[e.thread] ?: return
        if (s.apply(e) == Change.TIMELINE) publish(e.thread)
    }
}

/** AES-GCM with an Android Keystore key, as on the phone. */
private object Vault {
    private const val ALIAS = "aetheris-wear-token"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        g.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        return g.generateKey()
    }

    fun seal(plain: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        return "v1:" + Base64.encodeToString(c.iv + c.doFinal(plain.toByteArray()), Base64.NO_WRAP)
    }

    fun open(sealed: String): String? = runCatching {
        val raw = Base64.decode(sealed.removePrefix("v1:"), Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, 12))
        String(c.doFinal(raw, 12, raw.size - 12))
    }.getOrNull()
}
