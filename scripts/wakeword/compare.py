# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Models compared fairly: each at the lowest threshold whose false wakes on the 11.3 h validation features (two windows
in a row) are <= FAH (default 0.35, run 4 at 0.6), and at the phone's 0.6. Recall per test set (windows = streaming).
usage: compare.py model_eval.onnx ..."""
import os, sys, numpy as np, onnxruntime as ort
sys.path.insert(0, os.path.dirname(__file__)); from winscore import recall
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")); FAH = float(os.environ.get("FAH", "0.35"))
val = np.load(f"{R}/downloads/features/validation_set_features.npy").astype(np.float32)
idx = np.arange(len(val) - 15)[:, None] + np.arange(16)[None, :]
SETS = os.environ.get("SETS", "ari_iso_clean ari_iso_qf ari_sent_clean ari_sent_qf tts_iso_clean tts_iso_qf tts_sent_clean tts_sent_qf tts_cmd_clean").split()
Z = {s: np.load(f"{R}/sent/tests/{s}.npz") for s in SETS}
ND = np.load(f"{R}/sent/devsets/negdev.npz"); NEG = float(os.environ.get("NEG", "0.015"))
def ev(s, th):
    ok = (s >= th) & np.concatenate([[False], s[:-1] >= th]); n, last = 0, -10**9
    for i in np.flatnonzero(ok):
        if i - last > 25: n += 1
        last = i
    return n / 11.3
for m in sys.argv[1:]:
    h = ort.InferenceSession(m); nm = h.get_inputs()[0].name
    run = lambda X: np.concatenate([h.run(None, {nm: X[i:i + 8192].astype(np.float32)})[0].reshape(-1) for i in range(0, len(X), 8192)])
    sv = run(val[idx]) if False else np.concatenate([h.run(None, {nm: val[idx[i:i + 8192]]})[0].reshape(-1) for i in range(0, len(idx), 8192)])
    nd = run(ND['w'])
    th = next((t for t in np.round(np.concatenate([np.arange(0.02, 0.5, 0.01), np.arange(0.5, 0.999, 0.005)]), 3) if ev(sv, t) <= FAH and recall(nd, ND, t) <= NEG), 0.999)
    sc = {s: run(z["w"]) for s, z in Z.items()}
    for t in (0.6, th):
        print(f"{os.path.basename(m):26s} th {t:.2f} FA/h {ev(sv, t):5.2f} | " + "  ".join(f"{s} {recall(sc[s], Z[s], t)*100:5.1f}" for s in SETS), flush=True)
