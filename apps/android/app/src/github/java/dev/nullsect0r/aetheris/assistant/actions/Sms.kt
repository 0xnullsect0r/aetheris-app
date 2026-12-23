// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant.actions

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.telephony.SmsManager

/**
 * GitHub build: a text the owner confirmed by voice is sent directly, when the owner has granted SMS
 * (Settings → Phone permissions). Without it, Messages opens pre-filled, as on the Play build.
 */
object Sms {
    fun canSendDirect(ctx: Context) = ctx.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED

    fun deliver(ctx: Context, number: String, body: String): Result<Unit> = runCatching {
        val sms = ctx.getSystemService(SmsManager::class.java)
        sms.sendMultipartTextMessage(number, null, sms.divideMessage(body), null, null)
    }
}
