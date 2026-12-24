# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Piper LibriTTS-R sentences that START with the wake word ("Aetheris, text my dad wake up"), spoken as one utterance
(natural run-on into the command), with the exact sample where the word ends (from the duration predictor).
Train speakers 0-699 (as the base positives), test speakers 700-903 (never trained on).
Also command-only sentences (no wake word) as negatives, and isolated words for the held-out speakers.
usage: sentences.py OUTDIR N_TRAIN N_TEST"""
import json, os, random, sys, unicodedata
import numpy as np, torch
from scipy.signal import resample_poly
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword"))
sys.path.insert(0, f"{R}/src/piper-sample-generator")
import generate_samples as G
from piper_train.vits import commons  # noqa
OUT, NTR, NTE = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
rng = random.Random(int(os.environ.get("SEED", "1224")))
cfg = json.load(open(f"{R}/downloads/piper/en_US-libritts_r-medium.pt.json"))
idm = cfg["phoneme_id_map"]; voice = cfg["espeak"]["voice"]
model = torch.load(f"{R}/downloads/piper/en_US-libritts_r-medium.pt", weights_only=False).eval().cuda()
WORDS = ["əθˈɪɹɪs", "ɐθˈɪɹɪs", "əθˈiəɹɪs", "əθˈɪɹəs"]
CMDS = [l.strip() for l in open(f"{R}/scripts/commands.txt") if l.strip()]
PRE = ["hey", "okay", "so", "um", "yo"]
def ph(text): return [p for s in G._PHONEMIZER.phonemize(voice, text) for p in s]
def ids(phs):
    out = list(idm["^"]) + list(idm["_"])
    for p in phs:
        if p in idm: out += idm[p] + idm["_"]
    return out + list(idm["$"])
def nids(phs): return 2 + 2 * sum(1 for p in phs if p in idm)
def make(kind, spk_range):
    pre, word, post = [], [], []
    if kind != "cmd":
        if rng.random() < 0.15: pre = ph(rng.choice(PRE)) + [" "]
        word = list(unicodedata.normalize("NFD", rng.choice(WORDS)))
    if kind != "word":
        sep = [",", " "] if rng.random() < 0.5 else [" "]
        post = (sep if word else []) + ph(rng.choice(CMDS))
    phs = pre + word + post
    a = rng.randint(*spk_range); b = rng.randint(*spk_range)
    return phs, nids(pre), nids(pre + word), a, b
def run(n, kind, spk_range, split):
    os.makedirs(f"{OUT}/{split}", exist_ok=True); meta = open(f"{OUT}/{split}.jsonl", "a"); k = 0
    while k < n:
        items = [make(kind, spk_range) for _ in range(min(64, n - k))]
        seqs = [ids(i[0]) for i in items]; L = max(map(len, seqs)); seqs = [s + [1] * (L - len(s)) for s in seqs]
        ls = rng.choice([0.7, 0.8, 0.9, 1.0, 1.1, 1.2])
        with torch.no_grad():
            x = torch.LongTensor(seqs).cuda(); xl = torch.LongTensor([len(i) for i in seqs]).cuda()
            # actual lengths matter for the mask: use unpadded lengths
            xl = torch.LongTensor([len(ids(i[0])) for i in items]).cuda()
            audio, w = G.generate_audio(model, torch.LongTensor([i[3] for i in items]).cuda(), torch.LongTensor([i[4] for i in items]).cuda(),
                                        seqs, rng.choice([0.2, 0.5, 0.8]), 0.667, 0.8, ls, None)
        a = audio.cpu().numpy()[:, 0]; w = w.cpu().numpy()[:, 0]
        for j, it in enumerate(items):
            tot = int(w[j, :len(ids(it[0]))].sum()); y = a[j, :tot]
            ws, we = int(w[j, :it[1]].sum()), int(w[j, :it[2]].sum())
            y16 = resample_poly(y, 320, 441).astype(np.float32); y16 /= (np.max(np.abs(y16)) + 1e-9) / 0.6
            f = f"{OUT}/{split}/{split}-{kind}-{k:06d}.wav"
            import soundfile as sf; sf.write(f, y16, 16000, subtype="PCM_16")
            meta.write(json.dumps({"f": f, "kind": kind, "ws": ws * 320 // 441, "we": we * 320 // 441}) + "\n"); k += 1
        print(split, kind, k, flush=True)
run(NTE, "sent", (700, 903), "test"); run(NTE // 2, "word", (700, 903), "test"); run(NTE, "cmd", (700, 903), "test")
if NTR: run(NTR, "sent", (0, 699), "train"); run(NTR // 3, "cmd", (0, 699), "train")
