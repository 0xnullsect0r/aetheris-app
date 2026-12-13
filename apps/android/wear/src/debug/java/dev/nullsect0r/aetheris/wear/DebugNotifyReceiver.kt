// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dev.nullsect0r.aetheris.core.PushPayload
import kotlinx.coroutines.launch

/**
 * Debug builds only (src/debug): hands a payload to the watch's own notification path, as a push
 * would (WearNotify.offer: the phone policy, then once per shared key). Extras: kind, thread,
 * title, body, qid, event (long), options (comma-separated).
 */
class DebugNotifyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val p = PushPayload(
            kind = intent.getStringExtra("kind") ?: "message",
            thread = intent.getStringExtra("thread") ?: "main",
            title = intent.getStringExtra("title") ?: "Aetheris",
            body = intent.getStringExtra("body") ?: "",
            eventId = intent.getLongExtra("event", 0),
            qid = intent.getStringExtra("qid"),
            options = intent.getStringExtra("options")?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() } ?: emptyList(),
        )
        val done = goAsync()
        val repo = WearRepo.init(context.applicationContext)
        repo.scope.launch {
            WearNotify.offer(context.applicationContext, p)
            done.finish()
        }
    }
}
