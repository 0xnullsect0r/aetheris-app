// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.net

import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.Uploads
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** An HTTP error from the instance: the status and the body's `error` (docs/protocol.md "Errors"). */
class ApiError(val code: Int, message: String) : IOException(message) {
    val unauthorized get() = code == 401
}

/** One page of GET threads/{id}/events. */
data class EventPage(val events: List<Event>, val more: Boolean)

/**
 * The instance's HTTP API as the app sees it (docs/protocol.md): the web server's own routes and
 * the forwarded /api/a/… ones. Blocking calls; callers run them on Dispatchers.IO.
 */
/**
 * [surface]: where the owner is writing from, sent with every message (docs/protocol.md, "Surfaces"):
 * the phone app sends "mobile-app", its voice assistant "voice-assistant"; null sends none (the watch, which has no
 * surface of its own). [locked]: the voice assistant's "phone is locked" flag, sent with every message when set.
 */
class Api(private val server: String, private val token: String = "", private val surface: String? = null, private val locked: Boolean? = null) : Backend {
    private val json = Event.json
    private val jsonType = "application/json".toMediaType()

    private fun url(vararg segments: String, query: Map<String, String?> = emptyMap()): HttpUrl {
        val b = server.toHttpUrl().newBuilder()
        segments.forEach { b.addPathSegment(it) }
        query.forEach { (k, v) -> if (v != null) b.addQueryParameter(k, v) }
        return b.build()
    }

    private fun req(u: HttpUrl) = Request.Builder().url(u).header("accept", "application/json").apply {
        if (token.isNotEmpty()) header("authorization", "Bearer $token")
    }

    private fun body(o: JsonObject) = json.encodeToString(JsonObject.serializer(), o).toRequestBody(jsonType)

    private fun text(r: Request, via: OkHttpClient = client): String {
        via.newCall(r).execute().use { res ->
            val text = res.body?.string().orEmpty()
            if (!res.isSuccessful) throw error(res.code, text)
            return text
        }
    }

    private inline fun <reified T> get(u: HttpUrl): T = json.decodeFromString(text(req(u).get().build()))

    // ---- web server routes

    fun instance(): InstanceInfo = get(url("api", "instance"))

    fun pair(code: String, name: String): PairResult = json.decodeFromString(text(req(url("api", "device", "pair")).post(body(buildJsonObject {
        put("code", code); put("name", name)
    })).build()))

    /**
     * POST /api/device/pair-code (device token) → a pairing code for a companion device (the
     * watch), which then pairs as its own device with [pair]. Needs an instance that has the route.
     */
    fun pairCode(name: String): String {
        val o = json.parseToJsonElement(text(req(url("api", "device", "pair-code")).post(body(buildJsonObject { put("name", name) })).build())).jsonObject
        return (o["code"] as? JsonPrimitive)?.contentOrNull ?: throw ApiError(500, "No code in the answer")
    }

    fun me(): DeviceMe = get(url("api", "device", "me"))

    override fun settings(): AppSettings = get(url("api", "settings"))

    override fun putSettings(s: AppSettings): AppSettings {
        val t = text(req(url("api", "settings")).put(json.encodeToString(AppSettings.serializer(), s).toRequestBody(jsonType)).build())
        return runCatching { json.decodeFromString<AppSettings>(t) }.getOrDefault(s)
    }

    // ---- push (docs/push.md)

    fun pushInfo(): PushInfo = get(url("api", "device", "push"))

    /** The phone's UnifiedPush endpoint and WebPush keys (p256dh, auth: base64url). */
    fun putPush(endpoint: String, p256dh: String, auth: String) {
        text(req(url("api", "device", "push")).put(body(buildJsonObject { put("endpoint", endpoint); put("p256dh", p256dh); put("auth", auth) })).build())
    }

    fun deletePush() { text(req(url("api", "device", "push")).delete().build()) }

    // ---- presence (docs/protocol.md, "Presence")

    /** POST /api/device/presence: this client is (not) in use now. -> whether its own notifications are held. */
    override fun presence(client: String, active: Boolean): dev.nullsect0r.aetheris.core.Presence =
        dev.nullsect0r.aetheris.core.Presence.parse(text(req(url("api", "device", "presence")).post(body(buildJsonObject {
            put("client", client); put("active", active)
        })).build()))

    /** GET /api/device/presence: should this client hold a notification now (another client active)? */
    override fun presenceState(): dev.nullsect0r.aetheris.core.Presence =
        dev.nullsect0r.aetheris.core.Presence.parse(text(req(url("api", "device", "presence")).get().build()))

    fun testPush(): PushTest = json.decodeFromString(text(req(url("api", "device", "push")).post(body(JsonObject(emptyMap()))).build()))

    // ---- forwarded to the backend (/api/a/…)

    /** `?shares=1`: each project thread's sidebar `folder` and `shared_with` (older servers ignore the flag). */
    override fun threads(): List<ThreadInfo> = get<ThreadList>(url("api", "a", "threads", query = mapOf("shares" to "1"))).threads

    override fun events(thread: String, before: Long?, limit: Int): EventPage {
        val o = json.parseToJsonElement(text(req(url("api", "a", "threads", thread, "events", query = mapOf(
            "before" to before?.toString(), "limit" to limit.toString(),
        ))).get().build())).jsonObject
        val evs = (o["events"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let(Event::from) } ?: emptyList()
        return EventPage(evs, (o["more"] as? JsonPrimitive)?.booleanOrNull ?: false)
    }

    override fun search(q: String, thread: String?, limit: Int): List<Event> {
        val o = json.parseToJsonElement(text(req(url("api", "a", "search", query = mapOf(
            "q" to q, "thread" to thread, "limit" to limit.toString(),
        ))).get().build())).jsonObject
        return (o["events"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let(Event::from) } ?: emptyList()
    }

    override fun send(thread: String, text: String, clientId: String, to: String?, attachments: List<String>): OkText =
        json.decodeFromString(text(sendRequest(thread, text, clientId, to, attachments)))

    /** POST threads/{id}/messages; attachments are the uploaded ids (text may then be empty). */
    fun sendRequest(thread: String, text: String, clientId: String, to: String?, attachments: List<String>): Request =
        req(url("api", "a", "threads", thread, "messages")).post(body(buildJsonObject {
            put("text", text); put("client_id", clientId); if (to != null) put("to", to)
            if (surface != null) put("surface", surface)
            if (locked != null) put("locked", locked)
            if (attachments.isNotEmpty()) put("attachments", JsonArray(attachments.map { JsonPrimitive(it) }))
        })).build()

    /** POST attachments: the raw bytes with their type, and the name in X-Filename. */
    fun uploadRequest(bytes: ByteArray, mime: String, name: String): Request =
        req(url("api", "a", "attachments"))
            .header("x-filename", Uploads.headerFilename(name))
            .post(bytes.toRequestBody(mime.toMediaType()))
            .build()

    override fun uploadAttachment(bytes: ByteArray, mime: String, name: String): Attachment =
        json.decodeFromString<AttachmentUpload>(text(uploadRequest(bytes, mime, name))).attachment

    override fun attachment(id: String): Pair<ByteArray, String> {
        val r = req(url("api", "a", "attachments", id)).header("accept", "image/*").get().build()
        client.newCall(r).execute().use { res ->
            if (!res.isSuccessful) throw error(res.code, res.body?.string().orEmpty())
            return (res.body?.bytes() ?: ByteArray(0)) to (res.header("content-type") ?: "image/png")
        }
    }

    override fun control(thread: String, action: String): OkText = json.decodeFromString(text(req(url("api", "a", "threads", thread, "control")).post(body(buildJsonObject {
        put("action", action)
    })).build()))

    // ---- the owner's controls over Aetheris (docs/protocol.md, "Owner controls")

    override fun controlState(): dev.nullsect0r.aetheris.core.ControlState =
        dev.nullsect0r.aetheris.core.Control.parse(json.parseToJsonElement(text(req(url("api", "a", "control")).get().build())).jsonObject)

    override fun hold(action: String, reason: String?): dev.nullsect0r.aetheris.core.HoldReply {
        val o = json.parseToJsonElement(text(req(url("api", "a", "control", "hold")).post(body(buildJsonObject {
            put("action", action); if (!reason.isNullOrBlank()) put("reason", reason.trim())
        })).build(), controlClient)).jsonObject
        dev.nullsect0r.aetheris.core.Control.failure(o)?.let { throw ApiError(500, it) }
        val text = if (action == "stop") dev.nullsect0r.aetheris.core.Control.stopResult(o) else dev.nullsect0r.aetheris.core.Control.resumeResult(o)
        return dev.nullsect0r.aetheris.core.HoldReply(dev.nullsect0r.aetheris.core.Control.hold(o["hold"]), text)
    }

    override fun stopAgents(confirm: Boolean): dev.nullsect0r.aetheris.core.StopAgents {
        val r = req(url("api", "a", "control", "stop-agents")).post(body(buildJsonObject { if (confirm) put("confirm", true) })).build()
        controlClient.newCall(r).execute().use { res ->
            val t = res.body?.string().orEmpty()
            val o = runCatching { json.parseToJsonElement(t).jsonObject }.getOrNull() ?: JsonObject(emptyMap())
            // without confirm the backend answers 409 with who would stop
            if (res.code == 409 && !confirm) return dev.nullsect0r.aetheris.core.StopAgents(false, dev.nullsect0r.aetheris.core.Control.wouldStop(o))
            if (!res.isSuccessful) throw error(res.code, t)
            // the control service: ok false = it killed what it could but processes are left; its text says so
            dev.nullsect0r.aetheris.core.Control.failure(o)?.let { throw ApiError(500, it) }
            val ids = (o["stopped"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: dev.nullsect0r.aetheris.core.Control.wouldStop(o)
            return dev.nullsect0r.aetheris.core.StopAgents(confirm, ids, (o["text"] as? JsonPrimitive)?.contentOrNull.orEmpty())
        }
    }

    override fun readNow(): OkText = json.decodeFromString(text(req(url("api", "a", "control", "read-now")).post(body(JsonObject(emptyMap()))).build()))

    override fun answer(qid: String, answer: String): OkText = json.decodeFromString(text(req(url("api", "a", "questions", qid, "answer")).post(body(buildJsonObject {
        put("answer", answer)
    })).build()))

    override fun usage(request: JsonObject): UsageInfo =
        json.decodeFromString<UsageReply>(text(req(url("api", "a", "usage")).post(body(request)).build())).usage
            ?: throw ApiError(502, "No usage in the answer")

    override fun info(): BackendInfo = get(url("api", "a", "info"))

    /** POST tts → the audio bytes and their content type. */
    override fun tts(text: String): Pair<ByteArray, String> {
        val r = req(url("api", "a", "tts")).header("accept", "audio/mpeg, audio/ogg").post(body(buildJsonObject { put("text", text) })).build()
        client.newCall(r).execute().use { res ->
            if (!res.isSuccessful) throw error(res.code, res.body?.string().orEmpty())
            return (res.body?.bytes() ?: ByteArray(0)) to (res.header("content-type") ?: "audio/mpeg")
        }
    }

    /**
     * POST tts with a voice profile (docs/protocol.md, "Voice assistant"): the assistant's own voice. The answer
     * says which provider spoke and whether it was the fallback.
     */
    fun ttsProfile(text: String, profile: String = "assistant", voice: String? = null): SpokenAudio {
        val r = req(url("api", "a", "tts")).header("accept", "audio/mpeg, audio/ogg").post(body(buildJsonObject {
            put("text", text); put("profile", profile); if (!voice.isNullOrBlank()) put("voice", voice)
        })).build()
        client.newCall(r).execute().use { res ->
            if (!res.isSuccessful) throw error(res.code, res.body?.string().orEmpty())
            return SpokenAudio(res.body?.bytes() ?: ByteArray(0), res.header("content-type") ?: "audio/mpeg",
                res.header("x-aetheris-voice-provider").orEmpty(), res.header("x-aetheris-voice-fallback") == "1" || res.header("x-aetheris-voice-fallback") == "true")
        }
    }

    /** GET voices: the assistant's voices to pick from, or null when the brain doesn't list them (yet). */
    fun voices(): dev.nullsect0r.aetheris.core.assistant.Voices.List? =
        runCatching { dev.nullsect0r.aetheris.core.assistant.Voices.parse(text(req(url("api", "a", "voices")).get().build())) }.getOrNull()

    /** POST stt?profile=… with a clip (WAV from the assistant) → the transcript. */
    fun sttRequest(audio: ByteArray, mime: String = "audio/wav", profile: String? = "assistant"): Request =
        req(url("api", "a", "stt", query = mapOf("profile" to profile))).post(audio.toRequestBody(mime.toMediaType())).build()

    fun stt(audio: ByteArray, mime: String = "audio/wav", profile: String? = "assistant"): Transcript =
        json.decodeFromString(text(sttRequest(audio, mime, profile)))

    // ---- the device channel (docs/protocol.md, "Device channel")

    /** GET /api/device/channel?caps=…: SSE, what Aetheris asks of this device. */
    fun deviceChannelRequest(caps: List<String>): Request = req(url("api", "device", "channel", query = mapOf("caps" to caps.joinToString(","))))
        .header("accept", "text/event-stream").header("cache-control", "no-cache").get().build()

    /** POST /api/device/results: the answer to one request. */
    fun deviceResult(result: JsonObject) { text(req(url("api", "device", "results")).post(body(result)).build()) }

    override suspend fun stream(since: Long?, onEvent: (Event) -> Unit, onSignal: (StreamSignal) -> Unit) =
        EventStream({ this }, since).run(onEvent, onSignal)

    /** The stream request (net/Stream.kt reads it). */
    fun streamRequest(since: Long?): Request = req(url("api", "a", "stream", query = mapOf("since" to since?.toString())))
        .header("accept", "text/event-stream")
        .header("cache-control", "no-cache")
        .apply { if (since != null) header("last-event-id", since.toString()) }
        .get().build()

    companion object {
        val client: OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .build()

        /**
         * For hold and stop-agents: the control service may take up to ~30 s (a forced stop waits on the brain and
         * SQLite), and the web server allows its control POSTs 32 s, so 30 s here would give up just before the answer.
         */
        val controlClient: OkHttpClient = client.newBuilder().readTimeout(40, TimeUnit.SECONDS).build()

        /** For the stream: pings come every 15 s, so 45 s of silence means the connection is gone. */
        val streamClient: OkHttpClient = client.newBuilder().readTimeout(45, TimeUnit.SECONDS).retryOnConnectionFailure(true).build()

        fun error(code: Int, body: String): ApiError {
            val msg = runCatching {
                (Event.json.parseToJsonElement(body).jsonObject["error"] as? JsonPrimitive)?.contentOrNull
            }.getOrNull() ?: when (code) {
                401 -> "This device isn't paired any more"
                404 -> "Not found"
                409 -> "Not possible right now"
                502 -> "The instance can't reach its backend"
                503 -> "Aetheris isn't ready yet"
                else -> "HTTP $code"
            }
            return ApiError(code, msg)
        }
    }
}
