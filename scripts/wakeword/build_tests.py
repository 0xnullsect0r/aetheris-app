# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Held-out test sets for isolated vs in-sentence wake words (2026-12-24). Each set: a list file of `wav<TAB>word_end`.
- ari_iso_clean: Ari's 8 held-out clips as recorded.          - ari_iso_qf: the existing quiet/far set (320).
- ari_sent_clean / ari_sent_qf: each held-out clip cut where the word ends, 0-150 ms gap, then a command (held-out
  Piper speaker, level matched): 8 x 20 each; qf = room echo, -30..-12 dB, light noise (as test_quietfar).
- tts_sent_clean / tts_sent_qf, tts_iso_clean / tts_iso_qf: Piper held-out speakers (700-903).
- tts_cmd_clean: commands with no wake word (false wakes)."""
import glob, json, os, random, sys
import numpy as np, soundfile as sf, torch, torchaudio
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")); S = os.environ.get("SRC", f"{R}/sent/main"); T = os.environ.get("DST", f"{R}/sent/tests")
rng = np.random.default_rng(2412); random.seed(2412)
rirs = [r if r.ndim == 1 else r[:, 0] for r in (sf.read(p, dtype="float32")[0] for p in sorted(glob.glob(f"{R}/downloads/mit_rirs/*.wav")))]
def norm(y, db): return y / (np.max(np.abs(y)) + 1e-9) * 0.5 * 10 ** (db / 20)
def echo(y):
    r = random.choice(rirs)
    return torchaudio.functional.fftconvolve(torch.from_numpy(np.asarray(y, np.float32)), torch.from_numpy((r / (np.max(np.abs(r)) + 1e-9)).astype(np.float32)))[:len(y)].numpy()
def clean(y): return (norm(y, rng.uniform(-6, 0)) + rng.normal(0, 10 ** (rng.uniform(-75, -60) / 20), len(y))).astype(np.float32)
def qf(y):
    y = echo(y) if rng.random() < 0.8 else y; y = norm(y, rng.uniform(-30, -12))
    return (y + rng.normal(0, 10 ** (rng.uniform(-72, -58) / 20), len(y))).astype(np.float32)
meta = [json.loads(l) for l in open(f"{S}/test.jsonl")]
sents = [m for m in meta if m["kind"] == "sent"]; words = [m for m in meta if m["kind"] == "word"]; cmds = [m for m in meta if m["kind"] == "cmd"]
def write(name, items):
    os.makedirs(f"{T}/{name}", exist_ok=True)
    with open(f"{T}/{name}.txt", "w") as f:
        for i, (y, we) in enumerate(items):
            p = f"{T}/{name}/{i:04d}.wav"; sf.write(p, np.clip(y, -1, 1), 16000, subtype="PCM_16"); f.write(f"{p}\t{we}\n")
    print(name, len(items), flush=True)
rd = lambda p: sf.read(p, dtype="float32")[0]
write("tts_sent_clean", [(clean(rd(m["f"])), m["we"]) for m in sents[:300]])
write("tts_sent_qf", [(qf(rd(m["f"])), m["we"]) for m in sents[300:600]])
write("tts_iso_clean", [(clean(rd(m["f"])), m["we"]) for m in words[:150]])
write("tts_iso_qf", [(qf(rd(m["f"])), m["we"]) for m in words[150:300]])
write("tts_cmd_clean", [(clean(rd(m["f"])), -1) for m in cmds[:600]])
hold = [l.strip() for l in open(f"{R}/ari-voice-1223/heldout.txt") if l.strip()]
write("ari_iso_clean", [(rd(p), len(rd(p)) - 8000) for p in hold])
write("ari_iso_qf", [(rd(p.strip()), len(rd(p.strip())) - 8000) for p in open(f"{R}/ari-voice-1223/test_quietfar.txt") if p.strip()])
def ari_sent(fx):
    out = []
    for p in hold:
        x = rd(p); we = len(x) - 8000 + 640
        for _ in range(20):
            c = rd(random.choice(cmds)["f"]); c = c * (np.sqrt(np.mean(x[:we] ** 2)) / (np.sqrt(np.mean(c ** 2)) + 1e-9))
            gap = np.zeros(int(rng.uniform(0, 0.15) * 16000), np.float32)
            y = np.concatenate([x[:we], gap, c]); y = fx(y) if fx else y
            out.append((y, we))
    return out
write("ari_sent_clean", ari_sent(None)); write("ari_sent_qf", ari_sent(qf))
