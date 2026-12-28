// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class EarconSynthTest {
    @Test fun eachCueIsShortQuietAndEndsSilent() {
        for (cue in EarconSynth.Cue.entries) {
            val pcm = EarconSynth.pcm(cue, peak = 0.5)
            val ms = pcm.size * 1000 / EarconSynth.RATE
            assertTrue("$cue length $ms ms", ms in 80..400)
            val peak = pcm.maxOf { abs(it.toInt()) }
            assertTrue("$cue peak $peak", peak <= Short.MAX_VALUE / 2 + 1 && peak > Short.MAX_VALUE / 4)
            assertTrue("$cue starts near 0", abs(pcm.first().toInt()) < 200)
            assertTrue("$cue ends near 0", pcm.takeLast(5).all { abs(it.toInt()) < 200 })
        }
    }

    @Test fun neverClipsAtFullScale() {
        for (cue in EarconSynth.Cue.entries) assertTrue(EarconSynth.pcm(cue, peak = 1.0).all { it != Short.MIN_VALUE })
    }

    @Test fun listeningRisesAndClosedFalls() {
        val up = EarconSynth.notes(EarconSynth.Cue.LISTENING)
        val down = EarconSynth.notes(EarconSynth.Cue.CLOSED)
        assertTrue(up.last().hz > up.first().hz)
        assertTrue(down.last().hz < down.first().hz)
        assertEquals(1, EarconSynth.notes(EarconSynth.Cue.HEARD).size)
    }
}

class VoicesTest {
    @Test fun parsesList() {
        val l = Voices.parse("""{"voices":[{"id":"george","name":"George","provider":"elevenlabs"},{"id":"rachel","name":"Rachel"},{"name":"no id"}],"current":"george"}""")!!
        assertEquals(listOf("george", "rachel"), l.voices.map { it.id })
        assertEquals("elevenlabs", l.voices[0].provider)
        assertNull(l.voices[1].provider)
        assertEquals("george", l.current)
    }

    @Test fun nameFallsBackToIdAndCurrentIsOptional() {
        val l = Voices.parse("""{"voices":[{"id":"v1"}]}""")!!
        assertEquals("v1", l.voices[0].name)
        assertNull(l.current)
    }

    @Test fun badBodiesGiveNoPicker() {
        listOf("", "not json", "[]", """{"error":"not found"}""", """{"voices":[]}""", """{"voices":"x"}""")
            .forEach { assertNull(it, Voices.parse(it)) }
    }
}

class ClosingCustomTest {
    @Test fun customPhrasesClose() {
        val phrases = Closing.effective("over and out, Ta!\ncheerio\n\n , ", emptySet())
        listOf("over and out", "Ta.", "cheerio Aetheris", "okay cheerio", "thanks").forEach { assertTrue(it, Closing.isClosing(it, phrases)) }
        assertFalse(Closing.isClosing("over and out please call mum", phrases))
        assertFalse(Closing.isClosing("cheerio"))      // not a default
    }

    @Test fun defaultsCanBeTurnedOff() {
        val phrases = Closing.effective("", setOf("stop", "cancel"))
        assertFalse(Closing.isClosing("stop", phrases))
        assertFalse(Closing.isClosing("Cancel.", phrases))
        assertTrue(Closing.isClosing("that's all", phrases))
        assertTrue(Closing.isClosing("stop"))
    }

    @Test fun parseCustom() {
        assertEquals(listOf("over and out", "ta"), Closing.parseCustom("Over and out,\nTA, ta;  "))
        assertEquals(emptyList<String>(), Closing.parseCustom(" , \n"))
    }
}
