// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.notify

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Posts a notification only when Android allows it (POST_NOTIFICATIONS on Android 13+): without the permission the
 * post is skipped instead of being thrown at the system (lint MissingPermission). False when skipped or failed.
 */
object Post {
    fun allowed(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    @SuppressLint("MissingPermission")   // checked by allowed() just above
    fun notify(ctx: Context, tag: String?, id: Int, n: Notification): Boolean {
        if (!allowed(ctx)) return false
        return runCatching { NotificationManagerCompat.from(ctx).notify(tag, id, n) }.isSuccess
    }
}
