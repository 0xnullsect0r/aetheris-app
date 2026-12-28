// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

import dev.nullsect0r.aetheris.assistant.AssistantHealth
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin

class SpeechChunkerTest {
    private fun run(vararg deltas: String): List<String> {
        val c = SpeechChunker()
        val out = ArrayList<String>()
        deltas.forEach { out += c.feed(it) }
        out += c.finish()
        return out
    }

    @Test fun firstSentenceGoesOutAtOnce() {
        val c = SpeechChunker()
        assertEquals(emptyList<String>(), c.feed("Sure, I set"))
        assertEquals(listOf("Sure, I set a timer."), c.feed(" a timer. It ends at"))
    }

    @Test fun laterShortSentencesMerge() {
        val out = run("Done. ", "One. ", "Two. ", "Three.")
        assertEquals("Done.", out.first())
        assertEquals("One. Two. Three.", out.drop(1).joinToString(" "))
    }

    @Test fun abbreviationsAndDecimalsDontSplit() {
        val out = run("Dr. Smith said e.g. 3.5 percent is fine. Next.")
        assertEquals("Dr. Smith said e.g. 3.5 percent is fine.", out.first())
    }

    @Test fun nothingIsLost() {
        val text = "The weather today is mild. Expect light rain after four, then clearing. Tomorrow looks sunny! Enjoy it."
        val out = run(*text.chunked(7).toTypedArray())
        assertEquals(text, out.joinToString(" "))
    }

    @Test fun longRunWithoutPunctuationIsCut() {
        val words = (1..80).joinToString(" ") { "word$it" }
        val out = run(words)
        assertTrue(out.size > 1)
        assertEquals(words, out.joinToString(" "))
    }

    @Test fun speakableStripsMarkup() {
        assertEquals("Run it now.", SpeechChunker.speakable("Run **it** now."))
        assertEquals("See a link.", SpeechChunker.speakable("See https://example.com/x."))
        assertFalse(SpeechChunker.speakable("Here:\n```\nrm -rf /\n```\nDone").contains("rm -rf"))
        assertEquals("Nice", SpeechChunker.speakable("Nice 🎉").trim())
    }
}

class ClosingTest {
    @Test fun closes() {
        listOf("that's all", "Thanks!", "thank you", "never mind", "Stop.", "goodbye", "ok thanks", "no that's it",
            "thanks Aetheris", "okay that's all").forEach { assertTrue(it, Closing.isClosing(it)) }
    }

    @Test fun doesntCloseRealRequests() {
        listOf("stop the timer", "thanks, now call mum", "tell me all about it", "what's that", "", "set a timer")
            .forEach { assertFalse(it, Closing.isClosing(it)) }
    }
}

class ConfirmTest {
    @Test fun rules() {
        assertEquals(Confirm.Rule.YES_AND_UNLOCK, Confirm.rule("call"))
        assertEquals(Confirm.Rule.YES_AND_UNLOCK, Confirm.rule("text"))
        assertEquals(Confirm.Rule.JUST_DO, Confirm.rule("timer", mapOf("seconds" to 60)))
        assertEquals(Confirm.Rule.YES, Confirm.rule("timer", mapOf("do" to "delete")))
        assertEquals(Confirm.Rule.JUST_DO, Confirm.rule("media"))
        assertEquals(Confirm.Rule.JUST_DO, Confirm.rule("open_app"))
        assertEquals(Confirm.Rule.JUST_DO, Confirm.rule("navigate"))
        assertEquals(Confirm.Rule.UNLOCK, Confirm.rule("read_notifications"))
        assertEquals(Confirm.Rule.YES, Confirm.rule("something_new"))
    }

    @Test fun answers() {
        listOf("yes", "Yeah.", "yes please", "send it", "go ahead", "yep, do it").forEach { assertEquals(it, Confirm.Answer.YES, Confirm.answer(it)) }
        listOf("no", "nope", "cancel", "yes, wait, no", "don't", "hold on", "not yet").forEach { assertEquals(it, Confirm.Answer.NO, Confirm.answer(it)) }
        listOf(null, "", "what's the weather", "banana").forEach { assertEquals("$it", Confirm.Answer.UNCLEAR, Confirm.answer(it)) }
    }
}

class EndpointerTest {
    private fun tone(ms: Int, amp: Double): ShortArray = ShortArray(16 * ms) { (amp * 32767 * sin(2 * PI * 300 * it / 16000)).toInt().toShort() }
    private fun noise(ms: Int, amp: Double, seed: Int = 1): ShortArray {
        val r = java.util.Random(seed.toLong())
        return ShortArray(16 * ms) { (r.nextGaussian() * amp * 32767).toInt().coerceIn(-32768, 32767).toShort() }
    }
    private fun feed(e: Endpointer, pcm: ShortArray): Endpointer.State {
        var s = e.state
        pcm.toList().chunked(320).forEach { s = e.frame(it.toShortArray()) }   // 20 ms frames
        return s
    }

    @Test fun speechThenSilenceEnds() {
        val e = Endpointer()
        feed(e, noise(500, 0.002))
        assertEquals(Endpointer.State.SPEAKING, feed(e, tone(1000, 0.3)))
        assertEquals(Endpointer.State.SPEAKING, feed(e, noise(1000, 0.002, 2)))     // 1 s: still a pause
        assertEquals(Endpointer.State.DONE_SPEECH, feed(e, noise(500, 0.002, 5)))  // past 1.3 s: done
        assertTrue(e.done)
    }

    @Test fun slowSpeechWithMidSentencePausesIsNotCutOff() {
        // "Set a timer … for … ten minutes": words with pauses up to 1.1 s between them (Ari was cut off at 0.7 s)
        val e = Endpointer()
        feed(e, noise(400, 0.002))
        listOf(500 to 900, 400 to 1100, 600 to 800, 700 to 1000).forEachIndexed { i, (word, pause) ->
            feed(e, tone(word, 0.25))
            assertEquals("pause $i", Endpointer.State.SPEAKING, feed(e, noise(pause, 0.002, 10 + i)))
        }
        assertEquals(Endpointer.State.DONE_SPEECH, feed(e, noise(1400, 0.002, 30)))
    }

    @Test fun aQuieterTrailOffKeepsTheMicOpen() {
        // Hysteresis: the end of a phrase spoken more softly (6 dB over the room, under the 9 dB start bar) is speech.
        val e = Endpointer()
        feed(e, noise(500, 0.01))
        feed(e, tone(600, 0.3))
        assertEquals(Endpointer.State.SPEAKING, feed(e, tone(2500, 0.03)))   // soft, but going on: no 1.3 s pause
        assertEquals(Endpointer.State.DONE_SPEECH, feed(e, noise(1500, 0.01, 7)))
    }

    @Test fun aRoomThatWobblesEndsOnTimeAfterSpeech() {
        // Ordinary room noise varies a few dB; it must not count as still speaking (it held the mic about 5 s more).
        fun room(ms: Int, seed: Int): ShortArray {
            val parts = (0 until ms / 100).map { i -> noise(100, if (i % 2 == 0) 0.008 else 0.014, seed + i) }
            return ShortArray(parts.sumOf { it.size }).also { out -> var o = 0; parts.forEach { p -> p.copyInto(out, o); o += p.size } }
        }
        val e = Endpointer()
        feed(e, room(600, 1))
        assertEquals(Endpointer.State.SPEAKING, feed(e, tone(1500, 0.3)))
        assertEquals(Endpointer.State.DONE_SPEECH, feed(e, room(1800, 50)))   // 1.3 s pause + a little, not 5 s
    }

    @Test fun aSteadySoftSoundDoesntHoldTheMicOpenForever() {
        val e = Endpointer()
        feed(e, noise(500, 0.01))
        feed(e, tone(600, 0.3))
        assertEquals(Endpointer.State.DONE_SPEECH, feed(e, tone(8000, 0.03)))   // a fan, a TV in the next room
    }

    @Test fun thePauseIsASetting() {
        val short = Endpointer(hangoverMs = 900)
        feed(short, noise(300, 0.002)); feed(short, tone(600, 0.3))
        assertEquals(Endpointer.State.DONE_SPEECH, feed(short, noise(1000, 0.002, 3)))
        val long = Endpointer(hangoverMs = 2_000)
        feed(long, noise(300, 0.002)); feed(long, tone(600, 0.3))
        assertEquals(Endpointer.State.SPEAKING, feed(long, noise(1800, 0.002, 3)))
        assertEquals(listOf(900, 1300, 2000), Endpointer.PAUSES.map { it.first })
    }

    @Test fun shortPausesDontEnd() {
        val e = Endpointer()
        feed(e, noise(300, 0.002))
        feed(e, tone(600, 0.3))
        assertEquals(Endpointer.State.SPEAKING, feed(e, noise(300, 0.002, 3)))
        feed(e, tone(400, 0.3))
        assertFalse(e.done)
    }

    @Test fun nothingSaidTimesOut() {
        val e = Endpointer()
        assertEquals(Endpointer.State.DONE_SILENCE, feed(e, noise(7500, 0.002)))
    }

    @Test fun neverStopsTalkingHitsMax() {
        val e = Endpointer(maxMs = 15_000)
        feed(e, noise(200, 0.002))
        assertEquals(Endpointer.State.DONE_MAX, feed(e, tone(16000, 0.3)))
        val d = Endpointer()                              // the default allows a 30 s request
        feed(d, noise(200, 0.002))
        assertEquals(Endpointer.State.SPEAKING, feed(d, tone(20000, 0.3)))
    }

    @Test fun aClickIsNotSpeech() {
        val e = Endpointer()
        feed(e, noise(300, 0.002))
        feed(e, tone(20, 0.5))
        assertEquals(Endpointer.State.WAITING, feed(e, noise(200, 0.002, 4)))
    }
}

class LocalIntentsTest {
    private fun p(s: String) = LocalIntents.parse(s)

    @Test fun timers() {
        assertEquals(LocalIntents.Intent("timer", mapOf("seconds" to 600)), p("Set a timer for ten minutes"))
        assertEquals(600, p("10 minute timer")!!.args["seconds"])
        assertEquals(5400, p("set a timer for an hour and a half")!!.args["seconds"])
        assertEquals(4500, p("timer for 1 hour 15 minutes")!!.args["seconds"])
        assertEquals(90, p("Aetheris, timer 90 seconds please")!!.args["seconds"])
        assertEquals("cancel", p("cancel the timer")!!.args["do"])
        assertNull(p("set a timer"))
    }

    @Test fun alarms() {
        assertEquals(LocalIntents.Intent("alarm", mapOf("hour" to 7, "minute" to 0)), p("wake me up at seven"))
        assertEquals(LocalIntents.Intent("alarm", mapOf("hour" to 18, "minute" to 30)), p("set an alarm for 6:30 pm"))
        assertEquals(LocalIntents.Intent("alarm", mapOf("hour" to 7, "minute" to 30)), p("alarm at seven thirty am"))
        assertEquals(LocalIntents.Intent("alarm", mapOf("hour" to 0, "minute" to 0)), p("alarm for 12 am"))
    }

    @Test fun others() {
        assertEquals(LocalIntents.Intent("flashlight", mapOf("on" to true)), p("turn on the flashlight"))
        assertEquals(LocalIntents.Intent("flashlight", mapOf("on" to false)), p("torch off"))
        assertEquals(LocalIntents.Intent("media", mapOf("do" to "pause")), p("Pause the music."))
        assertEquals(LocalIntents.Intent("media", mapOf("do" to "next")), p("next song"))
        assertEquals(LocalIntents.Intent("call", mapOf("contact" to "mum")), p("call mum"))
        assertEquals(LocalIntents.Intent("call", mapOf("contact" to "dave")), p("call dave on his mobile"))
        assertEquals(LocalIntents.Intent("open_app", mapOf("name" to "spotify")), p("open spotify"))
        assertEquals(LocalIntents.Intent("open_app", mapOf("name" to "camera")), p("launch the camera app"))
        assertEquals(LocalIntents.Intent("navigate", mapOf("to" to "home")), p("take me home"))
        assertEquals(LocalIntents.Intent("navigate", mapOf("to" to "the airport")), p("navigate to the airport"))
    }

    @Test fun questionsAreForTheBrain() {
        listOf("what's the weather", "tell me a joke", "how long is a minute", "").forEach { assertNull(it, p(it)) }
    }
}

class WavTest {
    @Test fun header() {
        val w = Wav.encode(shortArrayOf(1, -1, 256))
        assertEquals(50, w.size)
        assertEquals("RIFF", String(w, 0, 4)); assertEquals("WAVE", String(w, 8, 4)); assertEquals("data", String(w, 36, 4))
        assertEquals(6, w[40].toInt())
        assertEquals(16_000, (w[24].toInt() and 0xff) or ((w[25].toInt() and 0xff) shl 8))
        assertEquals(listOf<Byte>(1, 0, -1, -1, 0, 1), w.drop(44))
    }
}

class EndpointerRearmTest {
    @Test fun rearmRestartsTheFollowUpWindow() {
        val e = Endpointer(noSpeechMs = 1000)
        val quiet = ShortArray(320)
        repeat(40) { e.frame(quiet) }           // 800 ms
        e.rearm()
        repeat(40) { e.frame(quiet) }           // 800 ms more: still inside the new window
        assertEquals(Endpointer.State.WAITING, e.state)
        repeat(15) { e.frame(quiet) }
        assertEquals(Endpointer.State.DONE_SILENCE, e.state)
    }
}

class SpokenNameTest {
    @Test fun theNameIsSaidHisWay() {
        assertEquals("Hi, I'm uh-THEER-iss. uh-THEER-iss here.", dev.nullsect0r.aetheris.assistant.Pronounce.spoken("Hi, I'm Aetheris. AETHERIS here."))
        assertEquals("Aetherises", dev.nullsect0r.aetheris.assistant.Pronounce.spoken("Aetherises"))
    }
}

class DoingTest {
    @Test fun plainPhrases() {
        assertEquals("Running a command", Doing.of("run_shell", "bash", mapOf("command" to "uptime")))
        assertEquals("Running a bash script", Doing.of("mcp__aetheris__run_shell", "bash", mapOf("command" to "cd x && make && make test")))
        assertEquals("Running a bash script", Doing.of("Bash", null, mapOf("command" to "cat <<EOF\nhi\nEOF")))
        assertEquals("Checking the server", Doing.of("mcp__aetheris__ssh", "bash"))   // ssh runs a shell, but says where
        assertEquals("Reading a file", Doing.of("Read", "tool"))
        assertEquals("Running a command", Doing.of("something_shelly", "bash", mapOf("command" to "ls")))
        assertEquals("Checking the server", Doing.of("mcp__aetheris__ssh", "tool"))
        assertEquals("Checking with the agent", Doing.of("mcp__aetheris__workers", "tool", mapOf("action" to "message")))
        assertEquals("Checking on the agents", Doing.of("workers", "tool", mapOf("action" to "list")))
        assertEquals("Searching the web", Doing.of("WebSearch", "tool"))
        assertEquals("Searching the web", Doing.of("web_search"))
        assertEquals("Using your phone", Doing.of("mcp__aetheris__device", "tool", mapOf("action" to "phone")))
        assertNull(Doing.of("mcp__aetheris__device", "tool", mapOf("action" to "voice")))
        assertEquals("Asking a helper agent", Doing.of("Task", "agent"))
        assertEquals("Working on it", Doing.of("something_new"))
    }
}

class AssistantHealthTest {
    @Test fun staleWhenChosenButNotBound() {
        assertEquals(AssistantHealth.State.OK, AssistantHealth.classify(held = true, selected = true, bound = true))
        assertEquals(AssistantHealth.State.STALE, AssistantHealth.classify(held = true, selected = true, bound = false))   // 2026-12-23: power did nothing
        assertEquals(AssistantHealth.State.STALE, AssistantHealth.classify(held = true, selected = false, bound = false))
        assertEquals(AssistantHealth.State.STALE, AssistantHealth.classify(held = false, selected = true, bound = false))
        assertEquals(AssistantHealth.State.NOT_CHOSEN, AssistantHealth.classify(held = false, selected = false, bound = false))
    }
}

class RevealTest {
    private val s = "Your tea timer is set for ten minutes."

    @Test fun nothingBeforeTheAudioStarts() = assertEquals("", Reveal.upTo(s, 0.0))

    @Test fun wholeWordsAsItPlays() {
        assertEquals("Your", Reveal.upTo(s, 0.05))
        assertEquals("Your tea timer", Reveal.upTo(s, 0.33))
        assertEquals(s, Reveal.upTo(s, 1.0))
        var last = ""
        for (i in 0..100) { val r = Reveal.upTo(s, i / 100.0); assertTrue(r.startsWith(last)); last = r }   // only ever grows
    }

    @Test fun phoneVoiceRangesMapByProportion() {
        assertEquals(0.5, Reveal.fraction(10, 20), 1e-9)
        assertEquals(1.0, Reveal.fraction(5, 0), 1e-9)
    }
}

class WakeNameTest {
    @Test fun takesTheNameOffTheFront() {
        assertEquals("Text my dad wake up", WakeName.strip("Aetheris, text my dad wake up"))
        assertEquals("Text my dad", WakeName.strip("theris text my dad"))
        assertEquals("What time is it?", WakeName.strip("Hey Atheris, what time is it?"))
        assertEquals("Call home", WakeName.strip("a theris call home"))
        assertEquals("Text my dad", WakeName.strip("Ris, text my dad"))
    }

    @Test fun leavesRealWordsAlone() {
        assertEquals("is the server up", WakeName.strip("is the server up"))
        assertEquals("There's a package", WakeName.strip("There's a package"))
        assertEquals("the theory is fine", WakeName.strip("the theory is fine"))
        assertEquals("Aetheris", WakeName.strip("Aetheris"))
        assertEquals("Rest the timer", WakeName.strip("Rest the timer"))
    }

    @Test fun onlyTheNameIsNotARequest() {
        assertTrue(WakeName.isOnlyName("Aetheris."))
        assertTrue(WakeName.isOnlyName("  theris "))
        assertTrue(WakeName.isOnlyName("Hey Aetheris!"))
        assertFalse(WakeName.isOnlyName("Aetheris, text my dad"))
        assertFalse(WakeName.isOnlyName("is the server up"))
        assertFalse(WakeName.isOnlyName(""))
    }
}

class FollowUpWindowTest {
    @Test fun questionAddsFiveSeconds() {
        val c = dev.nullsect0r.aetheris.assistant.Conversation
        assertEquals(7_000, c.followUpMs(asked = false, setting = 7_000))
        assertEquals(12_000, c.followUpMs(asked = true, setting = 7_000))
        assertEquals(9_000, c.followUpMs(asked = true, setting = 4_000))
        assertEquals(2_000, c.followUpMs(asked = false, setting = 0))    // a bad stored value can't make it hang up at once
        assertTrue(c.FOLLOW_UPS.any { it.first == c.FOLLOW_UP_MS })
    }
}
