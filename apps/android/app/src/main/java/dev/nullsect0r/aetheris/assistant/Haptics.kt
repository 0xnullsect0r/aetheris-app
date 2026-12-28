// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.content.Context
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.os.Build
import android.provider.Settings
import dev.nullsect0r.aetheris.data.Repo

/**
 * Short vibrations with the earcons: a tick when it starts listening, a click when it heard you, a double click
 * when it closes. Off with Settings → Voice → Haptics, and when the phone's own touch feedback is off.
 */
class Haptics(private val ctx: Context) {
    private val vibrator: Vibrator? = runCatching {
        if (Build.VERSION.SDK_INT >= 31) ctx.getSystemService(VibratorManager::class.java)?.defaultVibrator
        else @Suppress("DEPRECATION") ctx.getSystemService(Vibrator::class.java)
    }.getOrNull()
    @Volatile private var released = false

    fun listening() = buzz(VibrationEffect.EFFECT_TICK)
    fun heard() = buzz(VibrationEffect.EFFECT_CLICK)
    fun closed() = buzz(VibrationEffect.EFFECT_DOUBLE_CLICK)

    private fun on(): Boolean = !released && Repo.prefs.assistantHaptics &&
        runCatching { Settings.System.getInt(ctx.contentResolver, Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) != 0 }.getOrDefault(true)

    private fun buzz(effect: Int) {
        val v = vibrator ?: return
        if (!on() || !v.hasVibrator()) return
        runCatching {
            val e = VibrationEffect.createPredefined(effect)
            if (Build.VERSION.SDK_INT >= 33) v.vibrate(e, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
            else @Suppress("DEPRECATION") v.vibrate(e)
        }.onFailure { AssistLog.w("haptic failed", it) }
    }

    fun release() { released = true }
}
