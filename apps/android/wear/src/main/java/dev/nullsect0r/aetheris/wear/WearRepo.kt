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

/** A thread on the watch: its chat items and whether it has loaded. */
data class WearThread(val items: List<Item> = emptyList(), val loaded: Boolean = false, val error: String? = null)

/**
 * The watch's connection to the instance: its own device token (set up from the phone), the
 * thread list, the threads opened (a ThreadStore each, from :shared) and the live stream while
 * the app is on screen.
 */
@OptIn(ExperimentalCoroutinesApi::class)
object WearRepo {
    private lateinit var p: SharedPreferences
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val serial = Dispatchers.Default.limitedParallelism(1)

    val paired = MutableStateFlow(false)
    val threads = MutableStateFlow<List<ThreadInfo>>(emptyList())
    val error = MutableStateFlow<String?>(null)
    private val stores = HashMap<String, ThreadStore>()
    private val flows = HashMap<String, MutableStateFlow<WearThread>>()
    private val incoming = Channel<Event>(Channel.UNLIMITED)
    private var streamJob: Job? = null

    private lateinit var app: Context

    fun init(ctx: Context): WearRepo {
        if (::p.isInitialized) return this
        app = ctx.applicationContext
        p = app.getSharedPreferences("aetheris-wear", Context.MODE_PRIVATE)
        paired.value = url.isNotEmpty() && token.isNotEmpty()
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
    }

    // ---- watch settings (kept on the watch)

    /** Settings → Send dictation immediately: no confirm screen after speaking. */
    var sendImmediately: Boolean
        get() = p.getBoolean("sendImmediately", false)
        set(v) { p.edit().putBoolean("sendImmediately", v).apply(); settingsVersion.value++ }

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
        p.edit().clear().apply()
        synchronized(stores) { stores.clear(); flows.clear() }
        threads.value = emptyList()
        paired.value = false
    }

    fun api() = Api(url, token)

    suspend fun refresh() {
        if (!paired.value) return
        try {
            val before = WearModel.counts(threads.value)
            threads.value = withContext(Dispatchers.IO) { api().threads() }
            error.value = null
            // The tile and the complication show these numbers: ask for a redraw when they change.
            if (WearModel.counts(threads.value) != before) Surfaces.update(app)
        } catch (e: Exception) {
            error.value = describe(e)
        }
    }

    fun describe(e: Throwable): String = when (e) {
        is dev.nullsect0r.aetheris.net.ApiError -> if (e.unauthorized) "This watch was removed. Set it up again from the phone." else e.message ?: "Error"
        is java.net.UnknownHostException, is java.net.ConnectException -> "No connection"
        is java.net.SocketTimeoutException -> "The instance didn't answer"
        else -> e.message ?: "Something went wrong"
    }

    // ---- threads

    fun thread(id: String): StateFlow<WearThread> {
        val f = synchronized(stores) { flows.getOrPut(id) { MutableStateFlow(WearThread()) } }
        scope.launch(serial) { if (stores[id] == null) load(id) }
        return f
    }

    private fun publish(id: String, err: String? = null) {
        val s = stores[id] ?: return
        val f = synchronized(stores) { flows.getOrPut(id) { MutableStateFlow(WearThread()) } }
        f.value = WearThread(s.timeline, true, err)
    }

    private suspend fun load(id: String) {
        try {
            val page = withContext(Dispatchers.IO) { api().events(id, limit = 60) }
            val s = stores.getOrPut(id) { ThreadStore(id) }
            s.addPage(page.events, page.more)
            publish(id)
        } catch (e: Exception) {
            synchronized(stores) { flows.getOrPut(id) { MutableStateFlow(WearThread()) } }.value = WearThread(error = describe(e))
        }
    }

    fun send(id: String, text: String, to: String?) {
        val cid = "c-" + UUID.randomUUID()
        scope.launch(serial) {
            stores.getOrPut(id) { ThreadStore(id) }.addPending(text, cid, System.currentTimeMillis() / 1000.0)
            publish(id)
            try {
                withContext(Dispatchers.IO) { api().send(id, text, cid, to) }
            } catch (e: Exception) {
                stores[id]?.failPending(cid)
                publish(id, describe(e))
            }
        }
    }

    suspend fun answer(qid: String, text: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching { api().answer(qid, text); Unit }.also { refresh() }
    }

    // ---- live stream while the app is on screen

    fun startStream() {
        if (!paired.value || streamJob?.isActive == true) return
        streamJob = scope.launch(Dispatchers.IO) {
            refresh()
            val since = threads.value.mapNotNull { it.last?.eventId }.maxOrNull()
            synchronized(stores) { stores.keys.toList() }.forEach { id -> launch(serial) { load(id) } }
            api().stream(since, onEvent = { incoming.trySend(it) }, onSignal = { s ->
                if (s is StreamSignal.Reset) scope.launch(serial) { stores.keys.toList().forEach { load(it) }; refresh() }
            })
        }
    }

    fun stopStream() {
        streamJob?.cancel()
        streamJob = null
    }

    private suspend fun handle(e: Event) {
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
