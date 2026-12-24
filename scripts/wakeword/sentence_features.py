# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Run 5 training features (2026-12-24): the wake word followed straight away by speech.
Positives (-> sent/feat_pos.npy): windows ending 0-240 ms after the word ends, so the following speech is inside the window.
  a) Piper sentences, speakers 0-699: each once, clean/quiet/far/background, 2 of the 4 offsets.
  b) Ari's 22 training clips cut where the word ends (sped up 1.0-1.45 like run-on speech), 0-100 ms gap, then a
     Piper command at his level; x250 each (clean / far), 3 offsets.
Negatives (-> sent/feat_neg.npy): command-only sentences (no wake word), 3 windows each (middle, end, random)."""
import glob, json, os, random
import numpy as np, soundfile as sf, torch, torchaudio
from openwakeword.utils import AudioFeatures
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")); S = f"{R}/sent/main"
rng = np.random.default_rng(5); random.seed(5)
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
F = AudioFeatures(melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx", inference_framework="onnx", device="cpu", ncpu=30)
rirs = [r if r.ndim == 1 else r[:, 0] for r in (sf.read(p, dtype="float32")[0] for p in sorted(glob.glob(f"{R}/downloads/mit_rirs/*.wav")))]
bgs = sorted(glob.glob(f"{R}/downloads/audioset_16k/*.wav"))
L = 48000
def norm(y, db): return y / (np.max(np.abs(y)) + 1e-9) * 0.5 * 10 ** (db / 20)
def echo(y):
    r = random.choice(rirs)
    return torchaudio.functional.fftconvolve(torch.from_numpy(np.asarray(y, np.float32)), torch.from_numpy((r / (np.max(np.abs(r)) + 1e-9)).astype(np.float32)))[:len(y)].numpy()
def bg(y, snr):
    b, _ = sf.read(random.choice(bgs), dtype="float32"); b = b if b.ndim == 1 else b[:, 0]
    b = np.tile(b, int(np.ceil(len(y) / max(len(b), 1))) + 1); o = rng.integers(0, max(1, len(b) - len(y))); b = b[o:o + len(y)]
    return y + b * np.sqrt((np.mean(y ** 2) + 1e-12) / ((np.mean(b ** 2) + 1e-12) * 10 ** (snr / 10)))
def hiss(y, lo=-75, hi=-55): return y + rng.normal(0, 10 ** (rng.uniform(lo, hi) / 20), len(y)).astype(np.float32)
def aug(y):
    r = rng.random()
    if r < 0.3: return hiss(norm(y, rng.uniform(-12, 3)))
    y = echo(y) if rng.random() < 0.7 else y
    if r < 0.65: return hiss(norm(y, rng.uniform(-30, -6)), -72, -55)
    return bg(norm(y, rng.uniform(-24, 0)), rng.uniform(0, 20))
def speed(x, s): return torchaudio.functional.resample(torch.from_numpy(x).float(), int(16000 * s), 16000).numpy()
def lead(c):  # pad on the left to 3 s with noise at the clip's quietest level (not digital silence: a phone never hears that)
    q = np.sqrt(min(np.mean(c[i:i + 800] ** 2) for i in range(0, max(1, len(c) - 800), 800)) + 1e-12)
    return np.concatenate([rng.normal(0, max(q, 1e-5), L - len(c)).astype(np.float32), c])
def windows(cuts):  # list of audio ending at the window end -> (n, 16, 96)
    out = []
    for i in range(0, len(cuts), 2048):
        part = cuts[i:i + 2048]
        x = np.stack([(np.clip(lead(c[-L:]), -1, 1) * 32767).astype(np.int16) for c in part])
        out.append(F.embed_clips(x, batch_size=512, ncpu=30)[:, -16:])
        print(" windows", i + len(part), "/", len(cuts), flush=True)
    return np.concatenate(out).astype(np.float32)
meta = [json.loads(l) for l in open(f"{S}/train.jsonl")]
sents = [m for m in meta if m["kind"] == "sent"]; cmds = [m for m in meta if m["kind"] == "cmd"]
rd = lambda p: sf.read(p, dtype="float32")[0]
cuts = []
for m in sents:
    y = aug(rd(m["f"]))
    for k in rng.choice(4, 2, replace=False): cuts.append(y[:m["we"] + int(k) * 1280])
print("tts positives", len(cuts), flush=True)
train = [l.strip() for l in open(f"{R}/ari-voice-1223/train.txt") if l.strip()]
for p in train:
    x = rd(p)
    for _ in range(250):
        we = len(x) - 8000 + int(rng.integers(-800, 800)); c = rd(random.choice(cmds)["f"])
        c = c * (np.sqrt(np.mean(x[:we] ** 2)) / (np.sqrt(np.mean(c ** 2)) + 1e-9))
        s = round(float(rng.uniform(1.0, 1.45)) * 20) / 20; w = speed(x[:we], s)
        y = np.concatenate([w, np.zeros(int(rng.uniform(0, 0.1) * 16000), np.float32), c]).astype(np.float32)
        y = aug(y) if rng.random() < 0.6 else hiss(norm(y, rng.uniform(-12, 3)))
        for k in (0, 1, 2): cuts.append(y[:len(w) + k * 1280])
print("all positives", len(cuts), flush=True)
np.save(f"{R}/sent/feat_pos.npy", windows(cuts))
ncuts = []
for m in cmds:
    y = aug(rd(m["f"])); n = len(y)
    for e in (n // 2, n, int(rng.integers(min(n, 8000), n + 1))): ncuts.append(y[:max(e, 1280)])
np.save(f"{R}/sent/feat_neg.npy", windows(ncuts)); print("negatives", len(ncuts))
