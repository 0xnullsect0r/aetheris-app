// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wakespike

import android.content.Context
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig

/** A wake engine: 16 kHz mono float samples in, a detection (the keyword) out. */
interface WakeEngine {
    val name: String
    fun accept(samples: FloatArray): String?
    fun release()
}

/** sherpa-onnx open-vocabulary keyword spotting (no training; keywords as BPE tokens in assets/kws/keywords.txt). */
class SherpaKws(ctx: Context, threshold: Float = 0.1f, score: Float = 2.0f) : WakeEngine {
    override val name = "sherpa-kws th=$threshold score=$score"
    private val kws: KeywordSpotter
    private val stream: com.k2fsa.sherpa.onnx.OnlineStream

    init {
        val model = OnlineModelConfig().apply {
            transducer = OnlineTransducerModelConfig().apply {
                encoder = "kws/encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx"
                decoder = "kws/decoder-epoch-12-avg-2-chunk-16-left-64.onnx"
                joiner = "kws/joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx"
            }
            tokens = "kws/tokens.txt"
            numThreads = 1
            provider = "cpu"
            modelType = "zipformer2"
        }
        val cfg = KeywordSpotterConfig().apply {
            featConfig = FeatureConfig().apply { sampleRate = 16000; featureDim = 80 }
            modelConfig = model
            keywordsFile = "kws/keywords.txt"
            keywordsThreshold = threshold
            keywordsScore = score
            maxActivePaths = 4
        }
        kws = KeywordSpotter(ctx.assets, cfg)
        stream = kws.createStream("")
    }

    override fun accept(samples: FloatArray): String? {
        stream.acceptWaveform(samples, 16000)
        var hit: String? = null
        while (kws.isReady(stream)) {
            kws.decode(stream)
            val k = kws.getResult(stream).keyword
            if (k.isNotBlank()) { hit = k; kws.reset(stream) }
        }
        return hit
    }

    override fun release() { stream.release(); kws.release() }
}
