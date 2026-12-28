// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

import dev.nullsect0r.aetheris.assistant.VoiceTileState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceTileStateTest {
    @Test fun handsFreeOnLightsTheTileAndTalks() {
        val s = VoiceTileState.of(paired = true, demo = false, wakeAvailable = true, wakeOn = true)
        assertTrue(s.active); assertTrue(s.talks); assertEquals("Hands-free on", s.subtitle)
    }

    @Test fun handsFreeOffStillTalks() {
        val s = VoiceTileState.of(paired = true, demo = false, wakeAvailable = true, wakeOn = false)
        assertFalse(s.active); assertTrue(s.talks); assertEquals("Tap to talk", s.subtitle)
    }

    @Test fun playBuildIsTapToTalkEvenWithTheStalePref() {
        // The Play build has no wake word: a leftover "wakeWord" pref must not light the tile.
        val s = VoiceTileState.of(paired = true, demo = false, wakeAvailable = false, wakeOn = true)
        assertFalse(s.active); assertTrue(s.talks)
    }

    @Test fun unpairedOpensTheApp() {
        val s = VoiceTileState.of(paired = false, demo = false, wakeAvailable = true, wakeOn = true)
        assertFalse(s.active); assertFalse(s.talks); assertEquals("Pair first", s.subtitle)
    }

    @Test fun demoOpensTheApp() {
        // The demo counts as paired, but the assistant talks to a real instance.
        val s = VoiceTileState.of(paired = true, demo = true, wakeAvailable = true, wakeOn = true)
        assertFalse(s.active); assertFalse(s.talks)
    }
}
