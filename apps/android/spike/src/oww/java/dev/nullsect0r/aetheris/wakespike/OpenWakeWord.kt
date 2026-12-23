// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wakespike

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import java.nio.FloatBuffer

/** The oww flavour's engine: our "Aetheris" model when it's in assets, else the stock "hey jarvis" (pipeline check). */
object EngineFactory {
    fun create(ctx: Context): WakeEngine {
        val names = ctx.assets.list("oww").orEmpty()
        val model = if ("aetheris.onnx" in names) "oww/aetheris.onnx" else "oww/hey_jarvis_v0.1.onnx"
        val th = runCatching { java.io.File(ctx.filesDir, "threshold").readText().trim().toFloat() }.getOrDefault(0.5f)
        return OpenWakeWord(ctx, model, th)
    }
}

/**
 * openWakeWord (Apache-2.0, dscripka/openWakeWord), its streaming pipeline in Kotlin: every 80 ms (1280 samples) the
 * shared melspectrogram model runs on the newest audio (plus 480 samples of context), every new 76-frame window of
 * mel frames gives one 96-value embedding, and the wake-word head scores the last 16 embeddings. Mirrors
 * openwakeword/utils.py AudioFeatures (int16-scaled input, mel/10 + 2, buffers pre-filled with ones).
 */
class OpenWakeWord(melModel: ByteArray, embModel: ByteArray, wakeModel: ByteArray, modelName: String, private val threshold: Float,
                   xnnpack: Boolean = false) : WakeEngine, Scored {
    constructor(ctx: Context, modelAsset: String, threshold: Float) : this(
        ctx.assets.open("oww/melspectrogram.onnx").readBytes(), ctx.assets.open("oww/embedding_model.onnx").readBytes(),
        ctx.assets.open(modelAsset).readBytes(), modelAsset.substringAfterLast('/'), threshold,
        java.io.File(ctx.filesDir, "xnnpack").exists())

    override val name = "openwakeword $modelName th=$threshold${if (xnnpack) " xnnpack" else ""}"
    private val env = OrtEnvironment.getEnvironment()
    private val opts = OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(1); setInterOpNumThreads(1)
        setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
        if (xnnpack) runCatching { addXnnpack(mapOf("intra_op_num_threads" to "1")) }
    }
    /** Time per stage, ns (for the benchmark). */
    val stageNs = LongArray(3)
    private val mel = env.createSession(melModel, opts)
    private val emb = env.createSession(embModel, opts)
    private val ww = env.createSession(wakeModel, opts)
    private val raw = FloatArray(CHUNK + CONTEXT)          // the newest audio, int16-scaled
    private var pending = FloatArray(0)
    private val melFrames = ArrayDeque<FloatArray>().apply { repeat(76) { addLast(FloatArray(32) { 1f }) } }
    private val embeddings = ArrayDeque<FloatArray>()
    private var warmup = 5                                   // openWakeWord ignores its first predictions

    /** The last score (for the log). */
    override var score = 0f
        private set

    override fun accept(samples: FloatArray): String? {
        pending = pending + samples
        var hit: String? = null
        while (pending.size >= CHUNK) {
            val chunk = pending.copyOfRange(0, CHUNK)
            pending = pending.copyOfRange(CHUNK, pending.size)
            System.arraycopy(raw, CHUNK, raw, 0, CONTEXT)
            for (i in 0 until CHUNK) raw[CONTEXT + i] = chunk[i] * 32768f
            if (step()) hit = "aetheris"
        }
        return hit
    }

    private fun step(): Boolean {
        var t = System.nanoTime()
        // melspectrogram: [1, samples] -> [1, 1, frames, 32]
        OnnxTensor.createTensor(env, FloatBuffer.wrap(raw), longArrayOf(1, raw.size.toLong())).use { x ->
            mel.run(mapOf(mel.inputNames.first() to x)).use { r ->
                @Suppress("UNCHECKED_CAST")
                val out = (r[0].value as Array<Array<Array<FloatArray>>>)[0][0]
                for (f in out) { melFrames.addLast(FloatArray(32) { f[it] / 10f + 2f }); if (melFrames.size > 97) melFrames.removeFirst() }
            }
        }
        stageNs[0] += System.nanoTime() - t; t = System.nanoTime()
        // embedding of the newest 76 frames: [1, 76, 32, 1] -> [1, 1, 1, 96]
        val win = FloatArray(76 * 32)
        val frames = melFrames.toList().takeLast(76)
        for (i in 0 until 76) System.arraycopy(frames[i], 0, win, i * 32, 32)
        OnnxTensor.createTensor(env, FloatBuffer.wrap(win), longArrayOf(1, 76, 32, 1)).use { x ->
            emb.run(mapOf(emb.inputNames.first() to x)).use { r ->
                @Suppress("UNCHECKED_CAST")
                val e = (r[0].value as Array<Array<Array<FloatArray>>>)[0][0][0]
                embeddings.addLast(e.copyOf()); if (embeddings.size > 16) embeddings.removeFirst()
            }
        }
        stageNs[1] += System.nanoTime() - t; t = System.nanoTime()
        if (embeddings.size < 16) return false
        val feats = FloatArray(16 * 96)
        embeddings.forEachIndexed { i, e -> System.arraycopy(e, 0, feats, i * 96, 96) }
        OnnxTensor.createTensor(env, FloatBuffer.wrap(feats), longArrayOf(1, 16, 96)).use { x ->
            ww.run(mapOf(ww.inputNames.first() to x)).use { r ->
                @Suppress("UNCHECKED_CAST")
                score = (r[0].value as Array<FloatArray>)[0][0]
            }
        }
        stageNs[2] += System.nanoTime() - t
        if (warmup > 0) { warmup--; return false }
        return score >= threshold
    }

    override fun release() { ww.close(); emb.close(); mel.close() }

    override fun detail(): String {
        val total = stageNs.sum().coerceAtLeast(1)
        return "(mel ${stageNs[0] * 100 / total}%, embedding ${stageNs[1] * 100 / total}%, head ${stageNs[2] * 100 / total}%)"
    }

    companion object {
        const val CHUNK = 1280
        const val CONTEXT = 480
    }
}
