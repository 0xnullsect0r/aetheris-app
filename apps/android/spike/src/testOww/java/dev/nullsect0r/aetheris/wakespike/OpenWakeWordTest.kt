// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wakespike

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The Kotlin port against openWakeWord's own Python pipeline on the same clip (jarvis.wav: Kokoro saying "Hey Jarvis",
 * "The weather is nice today", "Hey Jarvis, what time is it?"): openwakeword 0.6 scores max 0.998, 13 chunks over 0.5.
 */
class OpenWakeWordTest {
    @Test fun matchesTheReference() {
        val dir = File("src/oww/assets/oww")
        val e = OpenWakeWord(File(dir, "melspectrogram.onnx").readBytes(), File(dir, "embedding_model.onnx").readBytes(),
            File(dir, "hey_jarvis_v0.1.onnx").readBytes(), "hey_jarvis", 0.5f)
        val b = javaClass.classLoader!!.getResourceAsStream("jarvis.wav")!!.readBytes()
        val n = (b.size - 44) / 2
        val x = FloatArray(n) { i -> ((b[44 + 2 * i].toInt() and 0xff) or (b[45 + 2 * i].toInt() shl 8)).toShort() / 32768f }
        var over = 0
        var max = 0f
        var t0 = System.nanoTime()
        var i = 0
        while (i + 1280 <= n) {
            e.accept(x.copyOfRange(i, i + 1280))
            if (e.score > 0.5f) over++
            max = maxOf(max, e.score)
            i += 1280
        }
        val ms = (System.nanoTime() - t0) / 1e6
        println("oww port: max $max, $over chunks over 0.5, ${"%.1f".format(ms / (n / 1280))} ms per 80 ms chunk")
        assertEquals(0.998f, max, 0.01f)
        assertTrue("about 13 chunks over 0.5 (got $over)", over in 11..15)
        e.release()
    }
}
