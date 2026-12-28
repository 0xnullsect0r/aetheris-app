// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import dev.nullsect0r.aetheris.MainActivity
import dev.nullsect0r.aetheris.data.Repo

/**
 * The phone's Quick Settings tile "Aetheris" (docs/PLAN-ASSISTANT.md, M4): a tap starts a voice turn (the assistant
 * overlay or the voice sheet, over the lock screen too). The tile is lit while hands-free "Aetheris" is on (GitHub
 * build); the Play build has no wake word, so the tile there is only "tap to talk". Not paired, or the demo: a tap
 * opens the app instead.
 */
class VoiceTileService : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        Repo.init(applicationContext)
        val tile = qsTile ?: return
        val s = VoiceTileState.of(Repo.prefs.paired, Repo.prefs.demo, dev.nullsect0r.aetheris.assistant.wake.WakeWord.available, Repo.prefs.wakeWord)
        tile.state = if (s.active) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.label = "Aetheris"
        tile.subtitle = s.subtitle
        tile.contentDescription = "Aetheris: ${s.subtitle}"
        tile.updateTile()
    }

    override fun onClick() {
        super.onClick()
        Repo.init(applicationContext)
        val s = VoiceTileState.of(Repo.prefs.paired, Repo.prefs.demo, dev.nullsect0r.aetheris.assistant.wake.WakeWord.available, Repo.prefs.wakeWord)
        val target = if (s.talks) AssistActivity::class.java else MainActivity::class.java
        val intent = Intent(this, target).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        AssistLog.init(this); AssistLog.i("quick settings tile: ${if (s.talks) "talk" else "open the app"}")
        // The voice sheet shows over the lock screen itself; the app needs an unlock first.
        if (isLocked && !s.talks) unlockAndRun { open(intent) } else open(intent)
    }

    @Suppress("DEPRECATION")
    private fun open(intent: Intent) {
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(PendingIntent.getActivity(this, 7310, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        } else startActivityAndCollapse(intent)
    }
}

/** What the tile shows and does (a pure function, so it's unit-tested). */
data class VoiceTileState(val active: Boolean, val talks: Boolean, val subtitle: String) {
    companion object {
        fun of(paired: Boolean, demo: Boolean, wakeAvailable: Boolean, wakeOn: Boolean): VoiceTileState = when {
            demo -> VoiceTileState(active = false, talks = false, subtitle = "Not in the demo")
            !paired -> VoiceTileState(active = false, talks = false, subtitle = "Pair first")
            wakeAvailable && wakeOn -> VoiceTileState(active = true, talks = true, subtitle = "Hands-free on")
            else -> VoiceTileState(active = false, talks = true, subtitle = "Tap to talk")
        }
    }
}
