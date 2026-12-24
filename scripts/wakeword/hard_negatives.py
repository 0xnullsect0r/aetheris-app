# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Hard negatives for the "Aetheris" head: near-miss phrases ("the theory is", "Theresa", "ether", …) spoken by Kokoro
(11 voices x 3 speeds), x4 variants (speed 0.9-1.3, gain -18..+3 dB, noise SNR 8-30 dB), the 3 windows where each
phrase ends. Appended to work/output/aetheris/negative_features_train.npy (original kept as .orig.npy)."""
import glob, os, random
import numpy as np, soundfile as sf, torch, torchaudio
from openwakeword.utils import AudioFeatures
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")); OUT = f"{R}/work/output/aetheris"
rng = np.random.default_rng(11); random.seed(11)
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
F = AudioFeatures(melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx",
                  inference_framework="onnx", device="cpu", ncpu=16)
L = 16000 * 3   # every clip placed so the phrase ends 0.2 s before the end of 3 s
def place(x):
    x = x[-(L - 3200):]
    return np.concatenate([np.zeros(L - 3200 - len(x), np.float32), x, np.zeros(3200, np.float32)])
clips = sorted(glob.glob(f"{R}/hard-neg/ae-neg/*.wav"))
batch, feats = [], []
def flush():
    if not batch: return
    x = np.stack([(np.clip(b, -1, 1) * 32767).astype(np.int16) for b in batch])
    for e in F.embed_clips(x, batch_size=256, ncpu=16):
        for d in (0, 1, 2):
            feats.append(e[len(e) - 16 - d:len(e) - d])
    batch.clear()
for path in clips:
    x, _ = sf.read(path, dtype="float32")
    for _ in range(4):
        s = rng.uniform(0.9, 1.3)
        y = torchaudio.functional.resample(torch.from_numpy(x), int(16000 * s), 16000).numpy() * 10 ** (rng.uniform(-18, 3) / 20)
        y = place(y.astype(np.float32))
        y = y + rng.normal(0, 1, len(y)).astype(np.float32) * np.sqrt(np.mean(y ** 2) / 10 ** (rng.uniform(8, 30) / 10))
        batch.append(y)
        if len(batch) >= 512: flush()
flush()
feats = np.array(feats, dtype=np.float32)
orig = f"{OUT}/negative_features_train.orig.npy"
if not os.path.exists(orig):
    os.rename(f"{OUT}/negative_features_train.npy", orig)
allneg = np.concatenate([np.load(orig), feats])
np.save(f"{OUT}/negative_features_train.npy", allneg)
np.save(f"{R}/hard-neg/hard_negative_features.npy", feats)
print("hard negatives", feats.shape, "negatives now", allneg.shape)
