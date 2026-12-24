# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Our own trainer for the "Aetheris" head (2026-12-24; openWakeWord's train.py underfit: it kept ~35% of its own
positives above 0.5 and picked checkpoints by isolated synthetic words). Same input and shape family as openWakeWord's
DNN (16 x 96 embeddings -> Linear/LayerNorm/ReLU blocks -> sigmoid), so the phone runs it unchanged.
Data: positives = train.py's features plus your voice (POS_BASE) + in-sentence windows (POS_EXTRA); negatives = 1.5 M windows of the ACAV100M
2000 h features, the adversarial / hard / command-only negatives. Balanced batches, negative weight ramped up.
Checkpoints every 1000 steps; kept: the best dev recall (held-out-speaker sentences and words, never the test sets)
with false wakes on the 11.3 h validation features <= MAX_FAH at threshold 0.6, two windows in a row.
usage: train_head.py OUT.onnx [hidden] [blocks] [neg_weight] [steps]"""
import os, sys, time
import numpy as np, torch, torch.nn as nn
sys.path.insert(0, os.path.dirname(__file__)); from winscore import recall
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")); O = f"{R}/work/output/aetheris"
out = sys.argv[1]; H = int(sys.argv[2]) if len(sys.argv) > 2 else 128; NB = int(sys.argv[3]) if len(sys.argv) > 3 else 1
NW = float(sys.argv[4]) if len(sys.argv) > 4 else 30.0; STEPS = int(sys.argv[5]) if len(sys.argv) > 5 else 40000
MAX_FAH = float(os.environ.get("MAX_FAH", "0.3")); NEG_MAX = float(os.environ.get("NEG_MAX", "0.015")); ADV_W = float(os.environ.get("ADV_W", "1")); POS_EXTRA = os.environ.get("POS_EXTRA", f"{R}/sent/feat_pos.npy")
torch.manual_seed(0); rng = np.random.default_rng(0); dev = "cuda"
t0 = time.time()
pos = np.concatenate([np.load(os.environ.get("POS_BASE", f"{O}/positive_features_train.npy"))] + [np.load(p) for p in POS_EXTRA.split(",") if p])
adv = np.concatenate([np.load(os.environ.get("NEG_BASE", f"{O}/negative_features_train.npy"))] + [np.load(p) for p in os.environ.get("NEG_EXTRA", f"{R}/sent/feat_neg.npy").split(",") if p])
ac = np.load(f"{R}/downloads/features/openwakeword_features_ACAV100M_2000_hrs_16bit.npy", mmap_mode="r")
POOL = int(os.environ.get("POOL", "1500000")); BLK = 2000
def acav_pool():   # a fresh random 1.5 M of the 5.6 M windows (blocks of 2000): seen a few times each, not memorised
    starts = np.sort(rng.choice(len(ac) // BLK, POOL // BLK, replace=False)) * BLK
    return np.concatenate([np.asarray(ac[s:s + BLK]) for s in starts])
acav = acav_pool()
P = torch.tensor(pos, dtype=torch.float16, device=dev); A = torch.tensor(adv, dtype=torch.float16, device=dev); N = torch.tensor(acav, device=dev)
print(f"pos {len(P)} adv {len(A)} acav {len(N)} loaded {time.time() - t0:.0f}s", flush=True)
val = np.load(f"{R}/downloads/features/validation_set_features.npy")
V = torch.tensor(val, device=dev)
devsets = {s: np.load(f"{R}/sent/devsets/{s}.npz") for s in ("tts_sent_clean", "tts_sent_qf", "tts_iso_clean", "tts_iso_qf", "tts_cmd_clean", "negdev")}
DW = {s: torch.tensor(z["w"], device=dev) for s, z in devsets.items()}

class Block(nn.Module):
    def __init__(s, h): super().__init__(); s.l = nn.Linear(h, h); s.n = nn.LayerNorm(h); s.r = nn.ReLU()
    def forward(s, x): return s.r(s.n(s.l(x)))
class Head(nn.Module):
    def __init__(s):
        super().__init__()
        s.f = nn.Sequential(nn.Flatten(), nn.Linear(16 * 96, H), nn.LayerNorm(H), nn.ReLU(), *[Block(H) for _ in range(NB)], nn.Linear(H, 1), nn.Sigmoid())
    def forward(s, x): return s.f(x)
m = Head().to(dev)
opt = torch.optim.AdamW(m.parameters(), lr=1e-3, weight_decay=1e-2)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=1e-3, total_steps=STEPS, pct_start=0.1)
bce = nn.BCELoss(reduction="none")

@torch.no_grad()
def score(X, bs=65536):
    m.eval(); r = torch.cat([m(X[i:i + bs].float()).reshape(-1) for i in range(0, len(X), bs)]); m.train(); return r
THS = np.round(np.concatenate([np.arange(0.02, 0.5, 0.01), np.arange(0.5, 0.996, 0.005)]), 3)
def events(s, th):
    ok = (s >= th) & np.concatenate([[False], s[:-1] >= th]); ev, last = 0, -10**9
    for i in np.flatnonzero(ok):
        if i - last > 25: ev += 1
        last = i
    return ev
@torch.no_grad()
def pick_th():   # the lowest threshold with false wakes on the validation features <= MAX_FAH and near-miss phrases <= NEG_MAX
    idx = torch.arange(len(V) - 15, device=dev)[:, None] + torch.arange(16, device=dev)[None, :]
    s = torch.cat([score(V[idx[i:i + 65536]]) for i in range(0, len(idx), 65536)]).cpu().numpy()
    nd = score(DW["negdev"]).cpu().numpy()
    for th in THS:
        f = events(s, th) / 11.3
        if f <= MAX_FAH and recall(nd, devsets["negdev"], th) <= NEG_MAX: return float(th), f
    return 0.999, events(s, 0.999) / 11.3
def devrec(th=0.6):
    return {s: recall(score(DW[s]).cpu().numpy(), z, th) for s, z in devsets.items()}

best, best_state = -1, None
for step in range(1, STEPS + 1):
    if step % int(os.environ.get("REFRESH", "2000")) == 0:
        del N; torch.cuda.empty_cache(); N = torch.tensor(acav_pool(), device=dev)
    ip = torch.randint(0, len(P), (512,), device=dev); ia = torch.randint(0, len(A), (512,), device=dev); i_n = torch.randint(0, len(N), (4096,), device=dev)
    x = torch.cat([P[ip], A[ia], N[i_n]]).float()
    y = torch.cat([torch.ones(512, device=dev), torch.zeros(512 + 4096, device=dev)])
    w = min(1.0, step / (0.5 * STEPS)) * (NW - 1) + 1
    wt = torch.cat([torch.ones(512, device=dev), torch.full((512,), w * ADV_W, device=dev), torch.full((4096,), w, device=dev)])
    p = m(x).reshape(-1).clamp(1e-6, 1 - 1e-6)
    loss = (bce(p, y) * wt).sum() / wt.sum()
    opt.zero_grad(); loss.backward(); opt.step(); sched.step()
    if step % 1000 == 0 and step >= STEPS * 0.3:
        th, f = pick_th(); d = devrec(th); rec = np.mean([d["tts_sent_clean"], d["tts_sent_qf"], d["tts_iso_clean"], d["tts_iso_qf"]])
        keep = f <= MAX_FAH and d["tts_cmd_clean"] <= 0.005 and th < 0.99 and rec > best
        if keep: best = rec; best_th = th; best_state = {k: v.clone() for k, v in m.state_dict().items()}
        print(f"step {step} loss {loss.item():.4f} w {w:.0f}  th {th:.2f} FA/h {f:.2f}  dev " + " ".join(f"{k[4:]} {v*100:.1f}" for k, v in d.items()) + f"  mean {rec*100:.1f}{'  *' if keep else ''}", flush=True)
if best_state is None: print("no checkpoint met the false-wake limit"); sys.exit(2)
m.load_state_dict(best_state); m.eval().cpu()
torch.onnx.export(m, torch.zeros(1, 16, 96), out, input_names=["x"], output_names=["score"], opset_version=13)
import onnx; g = onnx.load(out)
for t in list(g.graph.input) + list(g.graph.output): t.type.tensor_type.shape.dim[0].dim_param = "N"
onnx.save(g, out.replace(".onnx", "_eval.onnx"))
print("saved", out, "threshold", best_th, "best dev mean", round(best * 100, 1), f"{time.time() - t0:.0f}s")
