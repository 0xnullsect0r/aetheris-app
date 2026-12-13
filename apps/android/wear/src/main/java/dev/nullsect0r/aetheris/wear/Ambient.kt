// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import androidx.activity.ComponentActivity
import androidx.wear.ambient.AmbientLifecycleObserver
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * Always-on display: while the watch dims, the app stays on screen in a low-power variant
 * (black, outlines and text only, no animation, updated once a minute). [state] is null when
 * interactive.
 */
object Ambient {
    /** [lowBit]: the display has few colours (no greys, no anti-aliasing); [burnIn]: shift content. [tick] counts minute updates. */
    data class Mode(val lowBit: Boolean, val burnIn: Boolean, val tick: Long = 0)

    val state = MutableStateFlow<Mode?>(null)

    fun attach(activity: ComponentActivity) {
        val observer = AmbientLifecycleObserver(activity, object : AmbientLifecycleObserver.AmbientLifecycleCallback {
            override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) {
                state.value = Mode(ambientDetails.deviceHasLowBitAmbient, ambientDetails.burnInProtectionRequired)
            }

            override fun onUpdateAmbient() {
                state.value = state.value?.let { it.copy(tick = it.tick + 1) }
            }

            override fun onExitAmbient() {
                state.value = null
            }
        })
        activity.lifecycle.addObserver(observer)
    }
}
