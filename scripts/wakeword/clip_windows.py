# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Every 16-frame window of each clip of a set (1 s silence + clip + 1 s silence + faint noise, as eval_sent.py streams
it), saved as <set>.npz: windows (n, 16, 96), clip index, frame index, and the last frame allowed for a hit."""
import os, sys
import numpy as np, soundfile as sf
from openwakeword.utils import AudioFeatures
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword"))
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
F = AudioFeatures(melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx", inference_framework="onnx", device="cpu", ncpu=30)
for d, s in (a.split(":") for a in sys.argv[1:]):
    items = [l.rstrip("\n").split("\t") for l in open(f"{d}/{s}.txt")]
    xs = []
    for p, _ in items:
        x, _ = sf.read(p, dtype="float32"); x = np.concatenate([np.zeros(48000, np.float32), x, np.zeros(16000, np.float32)])
        xs.append(x + np.random.default_rng(0).normal(0, 3e-4, len(x)).astype(np.float32))
    L = int(np.ceil(max(map(len, xs)) / 1280) * 1280)
    W, C, J, LIM = [], [], [], []
    for i in range(0, len(xs), 256):
        part = xs[i:i + 256]
        E = F.embed_clips(np.stack([(np.clip(np.pad(x, (L - len(x), 0)), -1, 1) * 32767).astype(np.int16) for x in part]), batch_size=256, ncpu=30)
        for k, (e, x) in enumerate(zip(E, part)):
            c = i + k; pad = L - len(x); we = int(items[c][1])
            first = int(np.ceil((pad + 1280 * 16) / 1280))            # frames fully inside the stream
            for j in range(max(15, first), e.shape[0]):
                W.append(e[j - 15:j + 1]); C.append(c); J.append(j)
            # window j ends at about sample (j+1)*1280 + 12160 - 12160 of the padded clip -> stream sample (j+1)*1280 - pad
            LIM.append(10**9 if we < 0 else (pad + 48000 + we + 9600) // 1280)
    np.savez(f"{d}/{s}.npz", w=np.array(W, np.float16), c=np.array(C), j=np.array(J), lim=np.array(LIM), neg=np.array([int(it[1]) < 0 for it in items]))
    print(s, len(items), len(W), flush=True)
