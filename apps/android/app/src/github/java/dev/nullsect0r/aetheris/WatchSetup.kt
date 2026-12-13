// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris

import android.content.Context

/** GitHub flavour: no Play services, so no Wearable Data Layer; Settings hides watch setup. */
object WatchSetup {
    const val available = false
    suspend fun watches(ctx: Context): List<String> = emptyList()
    suspend fun announce(ctx: Context) {}
    suspend fun withdraw(ctx: Context) {}
    suspend fun setUp(ctx: Context): Result<List<String>> = Result.failure(UnsupportedOperationException("Not in this build"))
}
