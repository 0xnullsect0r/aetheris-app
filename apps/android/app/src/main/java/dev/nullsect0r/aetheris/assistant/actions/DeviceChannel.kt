// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant.actions

import dev.nullsect0r.aetheris.core.Backoff
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.SseParser
import dev.nullsect0r.aetheris.net.Api
import dev.nullsect0r.aetheris.net.ApiError
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.coroutineContext
import kotlin.random.Random

/** One request from Aetheris (docs/protocol.md, "Device channel"). */
data class DeviceRequest(val rid: String, val action: String, val args: JsonObject, val reason: String, val timeoutS: Int)

/** The device's answer: `approved` (done), `denied` (the owner said no) or `error`. */
data class DeviceResult(val status: String, val output: String? = null, val error: String? = null) {
    companion object {
        fun done(output: String) = DeviceResult("approved", output = output)
        fun denied(why: String = "The owner said no") = DeviceResult("denied", error = why)
        fun failed(why: String) = DeviceResult("error", error = why)
    }
}

/**
 * The phone's side of the device channel while the assistant runs: `GET /api/device/channel?caps=phone,voice,open_url`
 * (SSE), each `request` handled by [handle] and answered once with `POST /api/device/results`; `cancel` cancels the
 * handler. Reconnects with backoff until its coroutine is cancelled.
 */
class DeviceChannel(
    private val api: () -> Api?,
    private val caps: List<String> = listOf("phone", "voice", "open_url"),
    private val handle: suspend (DeviceRequest) -> DeviceResult,
) {
    /** Connected, and the actions the server says may be asked (a cap we report and a scope the device holds). */
    val online = MutableStateFlow(false)
    val actions = MutableStateFlow<List<String>>(emptyList())
    private val running = ConcurrentHashMap<String, Job>()
    private val cancelledByServer = ConcurrentHashMap<String, Unit>()
    /** Completed when the first hello arrives (so a voice turn can wait briefly for the channel before sending). */
    val ready = CompletableDeferred<Unit>()

    suspend fun run() = coroutineScope {
        var attempt = 0
        while (true) {
            coroutineContext.ensureActive()
            val a = api() ?: return@coroutineScope
            try {
                withContext(Dispatchers.IO) { readOnce(a) { attempt = 0 } }
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                if (e.unauthorized || e.code == 403 || e.code == 404) { online.value = false; return@coroutineScope }
            } catch (e: IOException) {
                // reconnect
            }
            online.value = false
            delay(Backoff.delayMs(attempt++, Random.nextDouble()))
        }
    }

    private suspend fun readOnce(a: Api, onOpen: () -> Unit) = coroutineScope {
        val call = Api.streamClient.newCall(a.deviceChannelRequest(caps))
        // Cancelling this coroutine must cancel the blocking read now, not at the next ping.
        val watcher = launch { try { awaitCancellation() } finally { call.cancel() } }
        call.execute().use { res ->
            if (!res.isSuccessful) throw Api.error(res.code, res.body?.string().orEmpty())
            onOpen()
            val src = res.body?.source() ?: return@coroutineScope
            val parser = SseParser()
            while (true) {
                coroutineContext.ensureActive()
                val line = src.readUtf8Line() ?: break
                val ev = parser.line(line) ?: continue
                val frame = runCatching { Event.json.parseToJsonElement(ev.data).jsonObject }.getOrNull() ?: continue
                val data = frame["data"] as? JsonObject ?: JsonObject(emptyMap())
                when (ev.event.ifEmpty { frame.str("kind").orEmpty() }) {
                    "hello" -> {
                        online.value = true
                        actions.value = ((data["device"] as? JsonObject)?.get("actions") as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
                        ready.complete(Unit)
                    }
                    "request" -> {
                        val rid = data.str("rid") ?: continue
                        val req = DeviceRequest(rid, data.str("action").orEmpty(), data["args"] as? JsonObject ?: JsonObject(emptyMap()),
                            data.str("reason").orEmpty(), (data["timeout"] as? JsonPrimitive)?.intOrNull ?: 300)
                        running[rid] = launch {
                            val r = try { handle(req) } catch (e: CancellationException) {
                                // The conversation closed mid-request: say so rather than leave Aetheris waiting
                                // (not when Aetheris itself cancelled it).
                                if (cancelledByServer.remove(rid) == null) withContext(NonCancellable + Dispatchers.IO) {
                                    runCatching { a.deviceResult(body(rid, DeviceResult.failed("The voice conversation closed before it was done"))) }
                                }
                                throw e
                            } catch (e: Exception) { DeviceResult.failed(e.message ?: e.toString()) }
                            // Posted even if the conversation closes now (an app it opened took the screen).
                            withContext(NonCancellable + Dispatchers.IO) { runCatching { a.deviceResult(body(rid, r)) } }
                            running.remove(rid)
                        }
                    }
                    "cancel" -> data.str("rid")?.let { cancelledByServer[it] = Unit; running.remove(it)?.cancel() }
                }
            }
        }
        running.values.forEach { it.cancel() }
        running.clear()
        watcher.cancel()
    }

    companion object {
        fun body(rid: String, r: DeviceResult): JsonObject = buildJsonObject {
            put("rid", rid); put("status", r.status)
            r.output?.let { put("output", it) }
            r.error?.let { put("error", it) }
        }

        private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull
    }
}
