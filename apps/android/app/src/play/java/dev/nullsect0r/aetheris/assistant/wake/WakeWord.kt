// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant.wake

import android.content.Context

/** Play build: no hands-free wake word yet (Google Play needs a declaration for an always-on microphone service). */
object WakeWord {
    const val available = false
    @Suppress("RedundantSuspendModifier") suspend fun takeHandover(): Pair<ShortArray, Double>? = null
    val live: kotlinx.coroutines.flow.StateFlow<String> = kotlinx.coroutines.flow.MutableStateFlow("")
    @Suppress("UNUSED_PARAMETER") fun start(ctx: Context, why: String) {}
    @Suppress("UNUSED_PARAMETER") fun stop(ctx: Context) {}
    @Suppress("UNUSED_PARAMETER") fun sessionStarted(ctx: Context) {}
    @Suppress("UNUSED_PARAMETER") fun sessionEnded(ctx: Context) {}
    @Suppress("UNUSED_PARAMETER") fun askForTap(ctx: Context) {}
    @Suppress("UNUSED_PARAMETER") fun clearTap(ctx: Context) {}
    @Suppress("UNUSED_PARAMETER") fun zipClips(ctx: Context): java.io.File? = null
}
