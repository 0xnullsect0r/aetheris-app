# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Cut a recording of someone saying the wake word over and over (a few seconds apart) into 3 s clips, the word ending
0.5 s before each clip's end, by an energy detector. Drop blips (under 150 ms) by hand afterwards if needed.
  ffmpeg -i recording.m4a -ac 1 -ar 16000 raw16k.wav
  python -I scripts/wakeword/segment_recording.py raw16k.wav $WAKE_DIR/owner-recording/clips"""
import os, sys
import numpy as np, soundfile as sf
src, out = sys.argv[1], sys.argv[2]
x, sr = sf.read(src, dtype="float32")
assert sr == 16000, "16 kHz mono first (ffmpeg -ac 1 -ar 16000)"
f = 320; n = len(x) // f
db = np.array([20 * np.log10(np.sqrt(np.mean(x[i * f:(i + 1) * f] ** 2)) + 1e-9) for i in range(n)])
floor, peak = np.percentile(db, 20), np.percentile(db, 99)
on = db > floor + 0.35 * (peak - floor)
segs, i = [], 0
while i < n:
    if on[i]:
        j = i
        while j < n and (on[j] or (j + 12 < n and on[j:j + 12].any())): j += 1   # bridge gaps under 250 ms
        if (j - i) * f / sr >= 0.15: segs.append((i, j))
        i = j
    else:
        i += 1
os.makedirs(out, exist_ok=True)
for k, (a, b) in enumerate(segs):
    end = min(len(x), b * f + sr // 2); start = max(0, end - 3 * sr)
    clip = np.pad(x[start:end], (3 * sr - (end - start), 0))
    sf.write(f"{out}/clip-{k:02d}.wav", clip, sr, subtype="PCM_16")
    print(f"clip-{k:02d}: {a * f / sr:6.2f} s, {(b - a) * f / sr:.2f} s long")
print(len(segs), "clips")
