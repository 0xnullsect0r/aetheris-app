# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Owner-voice and speed/volume augmentation for the "Aetheris" head (2026-12-23).
- Ari's saved clips (hits and near misses from genuine attempts, all positives): the window where the run-1 model
  peaked, x300 variants each (speed 0.85-1.45, gain -18..+4 dB, background negatives/noise at SNR 6-30 dB), 3 windows
  around the peak. 4 clips are held out for evaluation.
- 8000 synthetic positives sped up (1.15-1.45) and made quieter (-18..0 dB): the last 2 windows.
Writes work/output/aetheris/positive_features_train.npy (the original kept as positive_features_train.orig.npy)."""
import glob, os, random, sys
import numpy as np, soundfile as sf, torch, torchaudio
import onnxruntime as ort
from openwakeword.utils import AudioFeatures

R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword"))
OUT = f"{R}/work/output/aetheris"
rng = np.random.default_rng(7); random.seed(7)
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
F = AudioFeatures(melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx",
                  inference_framework="onnx", device="cpu", ncpu=16)
head = ort.InferenceSession(f"{R}/work/output/aetheris_run1_eval.onnx")

def emb(clips):  # list of float32 [-1,1] 16 kHz arrays -> list of (frames, 96)
    L = int(np.ceil(max(len(c) for c in clips) / 1280) * 1280)   # whole 80 ms chunks (openWakeWord's batching)
    x = np.stack([np.pad((np.clip(c, -1, 1) * 32767).astype(np.int16), (L - len(c), 0)) for c in clips])
    return F.embed_clips(x, batch_size=256, ncpu=16)

def speed(x, s):  # s>1 faster
    return torchaudio.functional.resample(torch.from_numpy(x).float(), int(16000 * s), 16000).numpy()

negs = sorted(glob.glob(f"{OUT}/negative_train/*.wav"))[:3000]
def background(n):
    if rng.random() < 0.5:
        b, _ = sf.read(random.choice(negs), dtype="float32")
        b = np.tile(b, int(np.ceil(n / max(len(b), 1))) + 1)[:n]
    else:
        b = rng.normal(0, 1, n).astype(np.float32)
    return b

def mix(x, snr_db):
    b = background(len(x)); px = np.mean(x ** 2) + 1e-9; pb = np.mean(b ** 2) + 1e-9
    return x + b * np.sqrt(px / (pb * 10 ** (snr_db / 10)))

clips = sorted(glob.glob(f"{R}/owner-clips/raw/*.wav"))
random.shuffle(clips)
hold, train = clips[:4], clips[4:]
open(f"{R}/owner-clips/heldout.txt", "w").write("\n".join(hold) + "\n")
print("ari clips", len(clips), "train", len(train), "held out", len(hold))

ari_feats = []
saved = f"{R}/owner-clips/owner_features.npy"
for path in ([] if os.path.exists(saved) else train):
    x, _ = sf.read(path, dtype="float32")
    e = emb([x])[0]
    idx = np.arange(e.shape[0] - 15)[:, None] + np.arange(16)[None, :]
    sc = head.run(None, {head.get_inputs()[0].name: e[idx].astype(np.float32)})[0].reshape(-1)
    p = int(np.argmax(sc)) + 15          # the embedding frame where the window ends at the peak
    t_end = p * 1280 + 12160             # embedding j covers audio up to about j*1280 + 12160 samples
    variants, ends = [], []
    for _ in range(300):
        s = rng.uniform(0.85, 1.45)
        y = speed(x, s) * 10 ** (rng.uniform(-18, 4) / 20)
        y = mix(y, rng.uniform(6, 30))
        variants.append(y.astype(np.float32)); ends.append(int(t_end / s))
    E = emb(variants)
    Lsamp = int(np.ceil(max(len(v) for v in variants) / 1280) * 1280)   # emb() pads every variant on the left to this
    for e, end, v in zip(E, ends, variants):
        L = e.shape[0]; pk = min(L - 1, max(15, int(round((Lsamp - len(v) + end - 12160) / 1280))))
        for d in (-1, 0, 1):
            q = min(L - 1, max(15, pk + d)); ari_feats.append(e[q - 15:q + 1])
    print(os.path.basename(path), "peak", round(float(sc.max()), 2), "->", len(ari_feats))
if os.path.exists(saved):
    ari_feats = np.load(saved); print("ari features (saved)", ari_feats.shape)
else:
    ari_feats = np.array([w for w in ari_feats if w.shape == (16, 96)], dtype=np.float32)
    np.save(saved, ari_feats)   # saved at once: the synthetic part takes a while

pos = sorted(glob.glob(f"{OUT}/positive_train/*.wav"))
pick = random.sample(pos, 4000)
fast = []
for i in range(0, len(pick), 500):
    batch = []
    for path in pick[i:i + 500]:
        x, _ = sf.read(path, dtype="float32")
        y = (speed(x, rng.uniform(1.15, 1.45)) * 10 ** (rng.uniform(-18, 0) / 20)).astype(np.float32)
        batch.append(np.pad(y, (max(0, 48000 - len(y)), 0)))   # 3 s, the word at the end: enough audio for 16 frames
    for e in emb(batch):
        for w in (e[-16:], e[-17:-1]):
            if w.shape == (16, 96):      # a short clip has fewer frames: skip what isn't a full window
                fast.append(w)
    print("synthetic fast/quiet", len(fast))
fast = np.array(fast, dtype=np.float32)

orig_path = f"{OUT}/positive_features_train.orig.npy"
if not os.path.exists(orig_path):
    os.rename(f"{OUT}/positive_features_train.npy", orig_path)
orig = np.load(orig_path)
allp = np.concatenate([orig, fast, ari_feats]).astype(np.float32)
np.save(f"{OUT}/positive_features_train.npy", allp)
np.save(f"{R}/owner-clips/owner_features.npy", ari_feats)
print("positives", orig.shape[0], "+ fast", fast.shape[0], "+ ari", ari_feats.shape[0], "=", allp.shape)
