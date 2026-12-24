# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Streaming scores (as on the phone) of a list of clips for each model: how many would wake at each threshold (one
chunk, or two in a row), optionally through the input gain."""
import os, sys
import numpy as np, soundfile as sf
from openwakeword.model import Model
sys.path.insert(0, os.path.dirname(__file__))
from eval_far import Gain, hits
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
lst, models = sys.argv[1], sys.argv[2:]
clips = [l.strip() for l in open(lst) if l.strip()]
for m in models:
    for agc in (False, True):
        best, det1, det2 = [], {}, {}
        for p in clips:
            mod = Model(wakeword_models=[m], inference_framework="onnx", melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx")
            g = Gain() if agc else None
            x, _ = sf.read(p, dtype="float32"); x = np.concatenate([np.zeros(16000, np.float32), x, np.zeros(8000, np.float32)])
            sc = []
            for i in range(0, len(x) - 1279, 1280):
                c = x[i:i + 1280]; c = g(c) if g else c
                sc.append(list(mod.predict((c * 32767).astype(np.int16)).values())[0])
            sc = np.array(sc); best.append(sc.max())
            for th in (0.3, 0.4, 0.5, 0.7):
                det1[th] = det1.get(th, 0) + int((sc >= th).any()); det2[th] = det2.get(th, 0) + int(hits(sc, th) > 0)
        n = len(clips)
        print(f"{os.path.basename(m)} gain={'on' if agc else 'off'} | " + " ".join(f"{th}: {det1[th]}/{n} (2-in-row {det2[th]})" for th in (0.3, 0.4, 0.5, 0.7)), "| median best %.2f" % np.median(best), flush=True)
