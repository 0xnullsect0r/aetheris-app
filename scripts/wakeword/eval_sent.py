# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Streaming evaluation as on the phone (openWakeWord Model, 80 ms chunks): per test set, the share of clips that wake
(two chunks in a row over the threshold) and, for sets with a wake word, the share that wake by 0.6 s after it ends.
usage: eval_sent.py model.onnx set [set ...]"""
import os, sys
import numpy as np, soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from openwakeword.model import Model
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")); T = f"{R}/sent/tests"
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
THS = (0.4, 0.5, 0.6, 0.7)
def scores(args):
    m, p = args
    mod = Model(wakeword_models=[m], inference_framework="onnx", melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx")
    x, _ = sf.read(p, dtype="float32"); x = np.concatenate([np.zeros(48000, np.float32), x, np.zeros(16000, np.float32)])
    x = x + np.random.default_rng(0).normal(0, 3e-4, len(x)).astype(np.float32)
    return np.array([list(mod.predict((x[i:i + 1280] * 32767).astype(np.int16)).values())[0] for i in range(0, len(x) - 1279, 1280)])
def first2(sc, th):
    ok = (sc >= th) & np.concatenate([[False], sc[:-1] >= th]); f = np.flatnonzero(ok)
    return f[0] if len(f) else None
if __name__ == "__main__":
    m = sys.argv[1]
    with ProcessPoolExecutor(20) as ex:
        for s in sys.argv[2:]:
            items = [l.rstrip("\n").split("\t") for l in open(f"{T}/{s}.txt")]
            scs = list(ex.map(scores, [(m, p) for p, _ in items], chunksize=4))
            row = []
            for th in THS:
                n = 0
                for (p, we), sc in zip(items, scs):
                    f = first2(sc, th)
                    if int(we) < 0: n += f is not None
                    else: n += f is not None and (f + 1) * 1280 <= 48000 + int(we) + 9600
                row.append(f"{th}: {100 * n / len(items):5.1f}%")
            print(f"{os.path.basename(m):22s} {s:15s} n={len(items):4d}  " + "  ".join(row), "  median peak %.2f" % np.median([sc.max() for sc in scs]), flush=True)
