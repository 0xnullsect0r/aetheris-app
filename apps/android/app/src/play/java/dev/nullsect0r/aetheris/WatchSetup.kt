// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris

import android.content.Context
import com.google.android.gms.wearable.Wearable
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.Api
import dev.nullsect0r.aetheris.net.ApiError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Settings → Set up watch (Play flavour: the Wearable Data Layer needs Play services). Pairs a
 * new device for the watch ("<phone> watch", revocable on its own) with the normal pairing API
 * and sends the instance and its token to the Aetheris watch app on every connected watch.
 */
object WatchSetup {
    const val available = true
    private const val PATH_PAIR = "/aetheris/pair"

    /**
     * Tells the Aetheris watch app which instance this phone is paired with (Data Layer item
     * `/aetheris/phone` {"url"}): a watch on the same instance then leaves notifications to the
     * phone's bridged ones while the phone is connected (docs/wear.md). Removed on unpair.
     */
    suspend fun announce(ctx: Context) {
        val prefs = Repo.prefs
        runCatching {
            val client = Wearable.getDataClient(ctx)
            if (!prefs.paired || prefs.demo || prefs.instanceUrl.isEmpty()) { withdraw(ctx); return }
            val req = com.google.android.gms.wearable.PutDataMapRequest.create(PATH_PHONE).apply {
                dataMap.putString("url", prefs.instanceUrl)
            }.asPutDataRequest().setUrgent()
            client.putDataItem(req).await()
        }
    }

    suspend fun withdraw(ctx: Context) {
        runCatching {
            val uri = android.net.Uri.Builder().scheme("wear").path(PATH_PHONE).build()
            Wearable.getDataClient(ctx).deleteDataItems(uri).await()
        }
    }

    private const val PATH_PHONE = "/aetheris/phone"

    /** Connected watches that can run Aetheris, by display name. */
    suspend fun watches(ctx: Context): List<String> = runCatching {
        Wearable.getNodeClient(ctx).connectedNodes.await().map { it.displayName }
    }.getOrDefault(emptyList())

    /** → the watches it was sent to. */
    suspend fun setUp(ctx: Context): Result<List<String>> = runCatching {
        val prefs = Repo.prefs
        val nodes = Wearable.getNodeClient(ctx).connectedNodes.await()
        if (nodes.isEmpty()) error("No watch is connected to this phone.")
        val name = (prefs.deviceName.ifBlank { "Phone" } + " watch").take(60)
        val paired = withContext(Dispatchers.IO) {
            val code = try {
                Api(prefs.instanceUrl, prefs.token).pairCode(name)
            } catch (e: ApiError) {
                if (e.code == 404) error("Your instance is too old for watch setup. Update it, then try again.") else throw e
            }
            Api(prefs.instanceUrl).pair(code, name)
        }
        val payload = buildJsonObject {
            put("url", prefs.instanceUrl); put("name", prefs.instanceName); put("token", paired.token)
        }.toString().toByteArray()
        val client = Wearable.getMessageClient(ctx)
        nodes.map { n -> client.sendMessage(n.id, PATH_PAIR, payload).await(); n.displayName }
    }
}
