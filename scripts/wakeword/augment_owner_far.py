# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Distant / quiet / music-background augmentation of Ari's clips (2026-12-23 restaurant test: missed at normal volume
1-2 m away with background music). Train: his 13 training clips x400 (speed 0.85-1.35, room echo from MIT RIRs on 70%,
gain -30..0 dB, AudioSet background at SNR 0-20 dB on 90%), 3 windows at the peak -> owner-clips/owner_far_features.npy.
Test: his 4 held-out clips x50 in the same conditions -> owner-clips/test_far/*.wav (for streaming evaluation)."""
import glob, os, random
import numpy as np, soundfile as sf, torch, torchaudio
import onnxruntime as ort
from openwakeword.utils import AudioFeatures
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword"))
rng = np.random.default_rng(23); random.seed(23)
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
F = AudioFeatures(melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx", inference_framework="onnx", device="cpu", ncpu=24)
head = ort.InferenceSession(f"{R}/work/output/aetheris_run1_eval.onnx")
rirs = [sf.read(p, dtype="float32")[0] for p in sorted(glob.glob(f"{R}/downloads/mit_rirs/*.wav"))]
rirs = [r if r.ndim == 1 else r[:, 0] for r in rirs]
bgs = sorted(glob.glob(f"{R}/downloads/audioset_16k/*.wav"))

def emb(clips):
    L = int(np.ceil(max(len(c) for c in clips) / 1280) * 1280)
    x = np.stack([np.pad((np.clip(c, -1, 1) * 32767).astype(np.int16), (L - len(c), 0)) for c in clips])
    return F.embed_clips(x, batch_size=256, ncpu=24), L

def far(x):
    y = torchaudio.functional.resample(torch.from_numpy(x).float(), int(16000 * rng.uniform(0.85, 1.35)), 16000).numpy()
    if rng.random() < 0.7:
        r = random.choice(rirs); y = torchaudio.functional.fftconvolve(torch.from_numpy(np.asarray(y, np.float32)), torch.from_numpy((r / (np.max(np.abs(r)) + 1e-9)).astype(np.float32)))[:len(y)].numpy()
    y = y / (np.max(np.abs(y)) + 1e-9) * 0.5 * 10 ** (rng.uniform(-30, 0) / 20)
    if rng.random() < 0.9:
        b, _ = sf.read(random.choice(bgs), dtype="float32")
        if b.ndim > 1: b = b[:, 0]
        b = np.tile(b, int(np.ceil(len(y) / max(len(b), 1))) + 1)
        o = rng.integers(0, max(1, len(b) - len(y))); b = b[o:o + len(y)]
        snr = rng.uniform(0, 20); py = np.mean(y ** 2) + 1e-12; pb = np.mean(b ** 2) + 1e-12
        y = y + b * np.sqrt(py / (pb * 10 ** (snr / 10)))
    y = y + rng.normal(0, 1e-4, len(y))
    return y.astype(np.float32)

hold = [l.strip() for l in open(f"{R}/owner-clips/heldout.txt") if l.strip()]
train = [p for p in sorted(glob.glob(f"{R}/owner-clips/raw/*.wav")) if p not in hold]
os.makedirs(f"{R}/owner-clips/test_far", exist_ok=True)
for p in hold:
    x, _ = sf.read(p, dtype="float32")
    for i in range(50):
        sf.write(f"{R}/owner-clips/test_far/{os.path.basename(p)[:-4]}-{i:02d}.wav", np.clip(far(x), -1, 1), 16000, subtype="PCM_16")
print("test clips", len(glob.glob(f"{R}/owner-clips/test_far/*.wav")), flush=True)

feats = []
for p in train:
    x, _ = sf.read(p, dtype="float32")
    e, _ = emb([x]); e = e[0]
    idx = np.arange(e.shape[0] - 15)[:, None] + np.arange(16)[None, :]
    sc = head.run(None, {head.get_inputs()[0].name: e[idx].astype(np.float32)})[0].reshape(-1)
    t_end = (int(np.argmax(sc)) + 15) * 1280 + 12160
    for half in range(2):
        vs, ends = [], []
        for _ in range(200):
            s = 1.0
            v = far(x); vs.append(v); ends.append(int(t_end * len(v) / len(x)))
        E, L = emb(vs)
        for e2, end, v in zip(E, ends, vs):
            pk = min(e2.shape[0] - 1, max(15, int(round((L - len(v) + end - 12160) / 1280))))
            for d in (-1, 0, 1):
                q = min(e2.shape[0] - 1, max(15, pk + d)); w = e2[q - 15:q + 1]
                if w.shape == (16, 96): feats.append(w)
    print(os.path.basename(p), len(feats), flush=True)
np.save(f"{R}/owner-clips/owner_far_features.npy", np.array(feats, dtype=np.float32))
print("far features", len(feats))
