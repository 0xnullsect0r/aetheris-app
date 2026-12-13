// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService

/**
 * The phone's Settings → Set up watch: a message on /aetheris/pair with the instance and a device
 * token made for this watch (its own device, revocable on the website). Only the Aetheris phone
 * app can send it (the Data Layer joins apps with the same id and signing key).
 */
class PairListenerService : WearableListenerService() {
    override fun onMessageReceived(event: MessageEvent) {
        val repo = WearRepo.init(applicationContext)
        when (event.path) {
            PATH_PAIR -> {
                val p = WearModel.parsePairing(event.data.decodeToString()) ?: return
                repo.pair(p.url, p.token, p.name)
                Wearable.getMessageClient(this).sendMessage(event.sourceNodeId, PATH_PAIRED, ByteArray(0))
            }
            PATH_UNPAIR -> repo.unpair()
        }
    }

    companion object {
        const val PATH_PAIR = "/aetheris/pair"
        const val PATH_PAIRED = "/aetheris/paired"
        const val PATH_UNPAIR = "/aetheris/unpair"
    }
}
