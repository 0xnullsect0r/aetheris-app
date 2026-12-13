// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.content.Context
import dev.nullsect0r.aetheris.core.Event
import dev.nullsect0r.aetheris.core.EventCodec
import dev.nullsect0r.aetheris.net.ThreadInfo
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import java.io.File

/**
 * The watch's offline cache, so the app opens at once and still shows something without a
 * connection: the last thread list and each opened thread's newest events, as the server sent
 * them. Plain JSON files in no-backup storage (the token is not in here; it stays Keystore-sealed
 * in preferences). At most [THREADS] threads and [EVENTS] events each; cleared on unpair.
 */
object WearCache {
    const val EVENTS = 80
    const val THREADS = 12
    private var dir: File? = null

    fun init(ctx: Context) {
        if (dir == null) dir = File(ctx.noBackupFilesDir, "cache").apply { mkdirs() }
    }

    data class Home(val threads: List<ThreadInfo>, val savedAt: Long)
    data class Thread(val events: List<Event>, val more: Boolean, val savedAt: Long)

    private val threadList = ListSerializer(ThreadInfo.serializer())

    private fun write(name: String, text: String) {
        val d = dir ?: return
        runCatching {
            val tmp = File(d, "$name.tmp")
            tmp.writeText(text)
            if (!tmp.renameTo(File(d, name))) { File(d, name).delete(); tmp.renameTo(File(d, name)) }
        }
    }

    private fun read(name: String): JsonObject? = runCatching {
        val f = File(dir ?: return null, name)
        if (!f.exists()) null else Event.json.parseToJsonElement(f.readText()).jsonObject
    }.getOrNull()

    private fun JsonObject.long(k: String) = (this[k] as? JsonPrimitive)?.longOrNull ?: 0L

    fun saveHome(threads: List<ThreadInfo>, now: Long = System.currentTimeMillis()) {
        val o = JsonObject(mapOf("savedAt" to JsonPrimitive(now), "threads" to Event.json.encodeToJsonElement(threadList, threads)))
        write("home.json", o.toString())
    }

    fun loadHome(): Home? = read("home.json")?.let { o ->
        runCatching { Home(Event.json.decodeFromJsonElement(threadList, o["threads"]!!), o.long("savedAt")) }.getOrNull()
    }

    private fun fileFor(id: String) = "t-" + Integer.toHexString(id.hashCode()) + ".json"

    fun saveThread(id: String, events: List<Event>, more: Boolean, now: Long = System.currentTimeMillis()) {
        val keep = events.filter { it.id != null }.takeLast(EVENTS)
        if (keep.isEmpty()) return
        val o = JsonObject(mapOf(
            "id" to JsonPrimitive(id), "savedAt" to JsonPrimitive(now),
            "more" to JsonPrimitive(more || events.size > keep.size), "events" to EventCodec.encode(keep),
        ))
        write(fileFor(id), o.toString())
        prune()
    }

    fun loadThread(id: String): Thread? = read(fileFor(id))?.takeIf { (it["id"] as? JsonPrimitive)?.contentOrNull == id }?.let { o ->
        Thread(EventCodec.decode(o["events"]), (o["more"] as? JsonPrimitive)?.booleanOrNull ?: true, o.long("savedAt")).takeIf { it.events.isNotEmpty() }
    }

    /** Keep the [THREADS] most recently saved threads. */
    private fun prune() {
        val d = dir ?: return
        val files = d.listFiles { f -> f.name.startsWith("t-") && f.name.endsWith(".json") } ?: return
        if (files.size <= THREADS) return
        files.sortedByDescending { it.lastModified() }.drop(THREADS).forEach { it.delete() }
    }

    fun clear() {
        dir?.listFiles()?.forEach { it.delete() }
    }
}
