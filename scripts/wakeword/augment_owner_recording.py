# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Ari's 2026-12-23 recording (30 clean "Aetheris", 22 for training, 8 held out): per training clip 150 clean variants
(speed 0.85-1.35, gain -12..+3 dB, light noise) and 250 distant/quiet/background variants (room echo, gain -30..0 dB,
AudioSet music/noise at SNR 0-20 dB) -> owner-recording/new_features.npy. Test sets from the 8 held-out clips:
test_quietfar (echo, gain -30..-12 dB, light room noise, no music) x40 each."""
import glob, os, random, sys
import numpy as np, soundfile as sf, torch, torchaudio, onnxruntime as ort
from openwakeword.utils import AudioFeatures
sys.path.insert(0, os.path.dirname(__file__))
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")); V = f"{R}/owner-recording"
rng = np.random.default_rng(1223); random.seed(1223)
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
F = AudioFeatures(melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx", inference_framework="onnx", device="cpu", ncpu=24)
head = ort.InferenceSession(f"{R}/work/output/aetheris_run3_eval.onnx")
rirs = [r if r.ndim == 1 else r[:, 0] for r in (sf.read(p, dtype="float32")[0] for p in sorted(glob.glob(f"{R}/downloads/mit_rirs/*.wav")))]
bgs = sorted(glob.glob(f"{R}/downloads/audioset_16k/*.wav"))
def speed(x): return torchaudio.functional.resample(torch.from_numpy(x).float(), int(16000 * rng.uniform(0.85, 1.35)), 16000).numpy()
def norm(y, db): return y / (np.max(np.abs(y)) + 1e-9) * 0.5 * 10 ** (db / 20)
def echo(y):
    r = random.choice(rirs)
    return torchaudio.functional.fftconvolve(torch.from_numpy(np.asarray(y, np.float32)), torch.from_numpy((r / (np.max(np.abs(r)) + 1e-9)).astype(np.float32)))[:len(y)].numpy()
def bg(y, snr):
    b, _ = sf.read(random.choice(bgs), dtype="float32"); b = b if b.ndim == 1 else b[:, 0]
    b = np.tile(b, int(np.ceil(len(y) / max(len(b), 1))) + 1); o = rng.integers(0, max(1, len(b) - len(y))); b = b[o:o + len(y)]
    return y + b * np.sqrt((np.mean(y ** 2) + 1e-12) / ((np.mean(b ** 2) + 1e-12) * 10 ** (snr / 10)))
def clean(x): y = norm(speed(x), rng.uniform(-12, 3)); return (y + rng.normal(0, 10 ** (rng.uniform(-75, -55) / 20), len(y))).astype(np.float32)
def far(x):
    y = speed(x); y = echo(y) if rng.random() < 0.7 else y; y = norm(y, rng.uniform(-30, 0))
    y = bg(y, rng.uniform(0, 20)) if rng.random() < 0.8 else y + rng.normal(0, 10 ** (rng.uniform(-75, -55) / 20), len(y))
    return y.astype(np.float32)
def quietfar(x):
    y = echo(x) if rng.random() < 0.8 else x; y = norm(y, rng.uniform(-30, -12))
    return (y + rng.normal(0, 10 ** (rng.uniform(-72, -58) / 20), len(y))).astype(np.float32)
def emb(clips):
    L = int(np.ceil(max(len(c) for c in clips) / 1280) * 1280)
    return F.embed_clips(np.stack([np.pad((np.clip(c, -1, 1) * 32767).astype(np.int16), (L - len(c), 0)) for c in clips]), batch_size=256, ncpu=24), L

hold = [l.strip() for l in open(f"{V}/heldout.txt") if l.strip()]
train = [l.strip() for l in open(f"{V}/train.txt") if l.strip()]
os.makedirs(f"{V}/test_quietfar", exist_ok=True)
for p in hold:
    x, _ = sf.read(p, dtype="float32")
    for i in range(40): sf.write(f"{V}/test_quietfar/{os.path.basename(p)[:-4]}-{i:02d}.wav", np.clip(quietfar(x), -1, 1), 16000, subtype="PCM_16")
open(f"{V}/test_quietfar.txt", "w").write("\n".join(sorted(glob.glob(f"{V}/test_quietfar/*.wav"))) + "\n")
print("quiet-far test clips", len(hold) * 40, flush=True)
feats = []
for p in train:
    x, _ = sf.read(p, dtype="float32")
    e, _ = emb([x]); e = e[0]
    idx = np.arange(e.shape[0] - 15)[:, None] + np.arange(16)[None, :]
    sc = head.run(None, {head.get_inputs()[0].name: e[idx].astype(np.float32)})[0].reshape(-1)
    t_end = len(x) - 8000      # the clips were cut so the word ends 0.5 s before the end (the model can't place it)
    vs = [clean(x) for _ in range(150)] + [far(x) for _ in range(250)]
    for k in range(0, len(vs), 200):
        part = vs[k:k + 200]; E, L = emb(part)
        for e2, v in zip(E, part):
            end = int(t_end * len(v) / len(x)); pk = min(e2.shape[0] - 1, max(15, int(round((L - len(v) + end - 12160) / 1280))))
            for d in (-1, 0, 1):
                q = min(e2.shape[0] - 1, max(15, pk + d)); w = e2[q - 15:q + 1]
                if w.shape == (16, 96): feats.append(w)
    print(os.path.basename(p), "peak", round(float(sc.max()), 2), len(feats), flush=True)
np.save(f"{V}/new_features.npy", np.array(feats, dtype=np.float32)); print("new features", len(feats))
