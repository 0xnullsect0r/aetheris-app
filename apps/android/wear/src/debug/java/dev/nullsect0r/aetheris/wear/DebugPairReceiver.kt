// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Debug builds only (src/debug): pairs from adb extras url, token, name. Not in release builds. */
class DebugPairReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val url = intent.getStringExtra("url") ?: return
        val token = intent.getStringExtra("token") ?: return
        WearRepo.init(context).pair(url, token, intent.getStringExtra("name") ?: "Aetheris")
    }
}
