# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""False alarms per hour (validation features) and Ari's clips (streaming) with 1 or 2 consecutive chunks over the threshold."""
import glob, os, sys
import numpy as np, onnxruntime as ort, soundfile as sf
from openwakeword.model import Model
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")); m = sys.argv[1]; m_eval = sys.argv[2]
res = os.path.join(os.path.dirname(__import__("openwakeword").__file__), "resources", "models")
val = np.load(f"{R}/downloads/features/validation_set_features.npy").astype(np.float32)
h = ort.InferenceSession(m_eval); name = h.get_inputs()[0].name
idx = np.arange(val.shape[0] - 15)[:, None] + np.arange(16)[None, :]
s = np.concatenate([h.run(None, {name: val[idx[i:i + 65536]]})[0].reshape(-1) for i in range(0, len(idx), 65536)])
def events(sc, th, k, refractory=25):
    ok = sc >= th
    if k == 2: ok = ok & np.concatenate([[False], ok[:-1]])
    ev, last = 0, -10**9
    for i in np.flatnonzero(ok):
        if i - last > refractory: ev += 1
        last = i
    return ev
clips = sorted(glob.glob(f"{R}/owner-clips/raw/*.wav"))
streams = []
for c in clips:
    mod = Model(wakeword_models=[m], inference_framework="onnx", melspec_model_path=f"{res}/melspectrogram.onnx", embedding_model_path=f"{res}/embedding_model.onnx")
    x, _ = sf.read(c, dtype="int16"); x = np.concatenate([np.zeros(16000, np.int16), x, np.zeros(8000, np.int16)])
    streams.append(np.array([list(mod.predict(x[i:i + 1280]).values())[0] for i in range(0, len(x) - 1279, 1280)]))
for th in (0.3, 0.4, 0.5, 0.6, 0.7):
    for k in (1, 2):
        ari = sum(events(st, th, k) > 0 for st in streams)
        print(f"th {th} consecutive {k}: FA/h {events(s, th, k) / 11.3:.2f}  Ari clips {ari}/{len(streams)}")
