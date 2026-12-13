// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.notify

import dev.nullsect0r.aetheris.data.Repo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/**
 * UnifiedPush (docs/push.md). The distributor (ntfy, …) wakes this service. The connector makes the
 * WebPush keys and decrypts messages (RFC 8291) itself; we hand the endpoint and keys to the
 * instance and turn each payload into a notification.
 */
class AetherisPushService : PushService() {
    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        Repo.init(applicationContext)
        Push.onEndpoint(applicationContext, endpoint.url, endpoint.pubKeySet?.pubKey, endpoint.pubKeySet?.auth)
    }

    override fun onMessage(message: PushMessage, instance: String) {
        val repo = Repo.init(applicationContext)
        if (!message.decrypted) return // only WebPush-encrypted payloads from the instance are trusted
        val p = PushRules.parse(message.content) ?: return
        if (PushRules.suppressed(p, repo.foreground.value, repo.visibleThread.value)) return
        Notifier.show(applicationContext, p)
        // Keep the thread list (and the home-screen widget) fresh.
        if (repo.foreground.value || p.kind == "question") Repo.scope.launch(Dispatchers.IO) { repo.refreshThreads() }
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) {
        Repo.init(applicationContext)
        Push.onFailed(applicationContext, reason.name)
    }

    override fun onUnregistered(instance: String) {
        Repo.init(applicationContext)
        Push.onUnregistered(applicationContext)
    }
}
