# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Evaluate an openWakeWord model: FA/hour on the validation features, recall on held-out synthetic
positives, adversarial-negative trigger rate, and per-clip results on ~/ae-wakeword/eval/*.wav.
usage: python -I scripts/evaluate.py work/output/aetheris.onnx [more.onnx ...]"""
import glob, json, os, sys
import numpy as np
import onnxruntime as ort
import openwakeword
from openwakeword.model import Model

R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword"))
THRS = [0.3, 0.5, 0.7]
VAL = f"{R}/downloads/features/validation_set_features.npy"
VAL_HRS = 11.3  # value train.py uses for this file
FEAT = f"{R}/work/output/aetheris"


def windows_scores(sess, feats, n):
    """feats (T, 96) -> score per sliding window (stride 1 frame = 80 ms)."""
    idx = np.arange(feats.shape[0] - n + 1)[:, None] + np.arange(n)[None, :]
    out = []
    name = sess.get_inputs()[0].name
    for i in range(0, len(idx), 65536):
        out.append(sess.run(None, {name: feats[idx[i:i + 65536]].astype(np.float32)})[0].reshape(-1))
    return np.concatenate(out)


def count_events(scores, thr, refractory=25):
    """Activations above thr, merging any within `refractory` frames (25 x 80 ms = 2 s)."""
    above = np.flatnonzero(scores >= thr)
    ev, last = 0, -10**9
    for a in above:
        if a - last > refractory:
            ev += 1
        last = a
    return ev


def clip_max(sess, arr, n):
    # arr (N, T, 96) -> max window score per clip
    return np.array([windows_scores(sess, x, n).max() for x in arr])


def main(paths):
    res = {}
    for p in paths:
        sess = ort.InferenceSession(p, providers=["CPUExecutionProvider"])
        n = sess.get_inputs()[0].shape[1]
        r = {"model": p, "input_frames": n}
        val = np.load(VAL)
        s = windows_scores(sess, val, n)
        r["fa_per_hour"] = {t: count_events(s, t) / VAL_HRS for t in THRS}
        r["fa_frames"] = {t: int((s >= t).sum()) for t in THRS}
        pos = np.load(f"{FEAT}/positive_features_test.npy")
        neg = np.load(f"{FEAT}/negative_features_test.npy")
        ps, ns = clip_max(sess, pos, n), clip_max(sess, neg, n)
        r["heldout_pos_recall"] = {t: float((ps >= t).mean()) for t in THRS}
        r["heldout_adv_neg_trigger_rate"] = {t: float((ns >= t).mean()) for t in THRS}
        r["n_heldout_pos"], r["n_heldout_neg"] = len(ps), len(ns)

        m = Model(wakeword_models=[p], inference_framework="onnx")
        key = list(m.models.keys())[0]
        clips = {}
        for f in sorted(glob.glob(f"{R}/eval/*.wav")):
            m.reset()
            preds = m.predict_clip(f, padding=1)
            clips[os.path.basename(f)] = float(max(x[key] for x in preds))
        r["clips"] = clips
        pos_c = {k: v for k, v in clips.items() if k.startswith("pos-")}
        neg_c = {k: v for k, v in clips.items() if k.startswith("neg-")}
        r["clip_summary"] = {t: {"pos_detected": f"{sum(v >= t for v in pos_c.values())}/{len(pos_c)}",
                                 "neg_false_triggers": f"{sum(v >= t for v in neg_c.values())}/{len(neg_c)}"} for t in THRS}
        res[p] = r
        print(json.dumps({k: v for k, v in r.items() if k != "clips"}, indent=1))
        for k, v in clips.items():
            print(f"  {k:28s} {v:.3f}")
    out = os.path.splitext(paths[0])[0] + "_eval.json"
    json.dump(res, open(out, "w"), indent=1)
    print("wrote", out)


if __name__ == "__main__":
    main(sys.argv[1:])
