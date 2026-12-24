# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Streaming evaluation (as on the phone): the restaurant test set (Ari's held-out clips made distant, quiet, over
music) and false wakes on held-out negative speech, for each model, with and without the input gain (InputGain.kt),
two consecutive chunks over the threshold."""
import glob, os, sys
import numpy as np, soundfile as sf
from openwakeword.model import Model
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword"))
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
models = sys.argv[1:] if __name__ == "__main__" else []
THS = (0.3, 0.4, 0.5, 0.6, 0.7)

class Gain:   # InputGain.kt
    def __init__(s, target=0.1, mx=8.0): s.t, s.mx, s.level, s.g = target, mx, -1.0, 1.0
    def __call__(s, x):
        r = float(np.sqrt(np.mean(x ** 2)) + 0.0)
        s.level = r if s.level < 0 else (0.5 * s.level + 0.5 * r if r > s.level else max(r, s.level * 0.97))
        want = min(s.mx, max(1.0, s.t / max(s.level, 1e-5))); s.g = 0.8 * s.g + 0.2 * want
        return np.clip(x * s.g, -1, 1)

def stream(m, x, agc):
    mod = Model(wakeword_models=[m], inference_framework="onnx", melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx")
    g = Gain() if agc else None
    out = []
    for i in range(0, len(x) - 1279, 1280):
        c = x[i:i + 1280]
        if g: c = g(c)
        out.append(list(mod.predict((c * 32767).astype(np.int16)).values())[0])
    return np.array(out)

def hits(sc, th):   # two in a row, refractory 2 s
    ok = (sc >= th) & np.concatenate([[False], sc[:-1] >= th]); n, last = 0, -99
    for i in np.flatnonzero(ok):
        if i - last > 25: n += 1
        last = i
    return n

if __name__ == "__main__":
    test = sorted(glob.glob(f"{R}/owner-clips/test_far/*.wav"))
    neg = sorted(glob.glob(f"{R}/work/output/aetheris/negative_test/*.wav"))[:1500]
    negx = np.concatenate([sf.read(p, dtype="float32")[0] for p in neg]); hours = len(negx) / 16000 / 3600
    for m in models:
        for agc in (False, True):
            det = {th: 0 for th in THS}
            for p in test:
                x, _ = sf.read(p, dtype="float32"); x = np.concatenate([np.zeros(16000, np.float32), x, np.zeros(8000, np.float32)])
                sc = stream(m, x, agc)
                for th in THS: det[th] += hits(sc, th) > 0
            sn = stream(m, negx, agc)
            print(f"{os.path.basename(m)} gain={'on' if agc else 'off'}: " + "  ".join(
                f"th{th}: {det[th]}/{len(test)} found, {hits(sn, th) / hours:.1f} false/h" for th in THS), f"({hours:.1f} h negatives)", flush=True)

