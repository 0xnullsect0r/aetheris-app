// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant.actions

import android.content.Context

/** Play build: Google Play limits SMS sending to default SMS apps, so a text always opens Messages pre-filled. */
object Sms {
    @Suppress("UNUSED_PARAMETER") fun canSendDirect(ctx: Context) = false
    @Suppress("UNUSED_PARAMETER") fun deliver(ctx: Context, number: String, body: String): Result<Unit> = Result.failure(UnsupportedOperationException("Not on the Play build"))
}
