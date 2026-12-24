# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Download + convert augmentation data (RIRs, background) as in openWakeWord's
automatic_model_training notebook, without executing any downloaded code.

- MIT environmental impulse responses: davidscripka/MIT_environmental_impulse_responses (16 kHz wavs, fetched file by file)
- Background: AudioSet balanced-train parquet shards (agkphysics/AudioSet), decoded and resampled to 16 kHz mono int16 wavs.
  (The notebook's FMA source, rudraml/fma, is a dataset *loading script*; we do not run downloaded scripts, so FMA is skipped
  and more AudioSet shards — which include music — are used instead.)
"""
import io, os, sys, json, subprocess, urllib.request
import numpy as np
import soundfile as sf
import scipy.io.wavfile
from scipy.signal import resample_poly
from math import gcd

ROOT = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword"))
DL = os.path.join(ROOT, "downloads")
SHARDS = sys.argv[1:] or ["00", "09", "17", "25"]


def fetch(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    subprocess.run(["curl", "-sSfL", "--retry", "5", "-o", dest + ".part", url], check=True)
    os.rename(dest + ".part", dest)


def to16k(x, sr):
    if x.ndim > 1:
        x = x.mean(axis=1)
    if sr != 16000:
        g = gcd(int(sr), 16000)
        x = resample_poly(x, 16000 // g, int(sr) // g)
    return (np.clip(x, -1, 1) * 32767).astype(np.int16)


# --- RIRs
rir_dir = os.path.join(DL, "mit_rirs")
os.makedirs(rir_dir, exist_ok=True)
tree = json.load(urllib.request.urlopen("https://huggingface.co/api/datasets/davidscripka/MIT_environmental_impulse_responses/tree/main/16khz"))
for item in tree:
    name = os.path.basename(item["path"])
    if not name.endswith(".wav"):
        continue
    dest = os.path.join(rir_dir, name)
    fetch("https://huggingface.co/datasets/davidscripka/MIT_environmental_impulse_responses/resolve/main/" + item["path"], dest)
print("RIRs:", len(os.listdir(rir_dir)))

# --- AudioSet background
import pyarrow.parquet as pq
raw = os.path.join(DL, "audioset_parquet")
out = os.path.join(DL, "audioset_16k")
os.makedirs(out, exist_ok=True)
for s in SHARDS:
    p = os.path.join(raw, f"bal_train_{s}.parquet")
    fetch(f"https://huggingface.co/datasets/agkphysics/AudioSet/resolve/main/data/bal_train/{s}.parquet", p)
    pf = pq.ParquetFile(p)
    n = 0
    for batch in pf.iter_batches(batch_size=64, columns=["video_id", "audio"]):
        for vid, a in zip(batch.column("video_id").to_pylist(), batch.column("audio").to_pylist()):
            dest = os.path.join(out, f"{vid}.wav")
            if os.path.exists(dest):
                continue
            try:
                x, sr = sf.read(io.BytesIO(a["bytes"]), dtype="float32")
            except Exception as e:  # skip undecodable
                print("skip", vid, e)
                continue
            if len(x) < sr:  # skip < 1 s
                continue
            scipy.io.wavfile.write(dest, 16000, to16k(x, sr))
            n += 1
    print("shard", s, "wrote", n)
files = os.listdir(out)
print("background clips:", len(files))
