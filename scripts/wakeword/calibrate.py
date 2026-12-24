# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Shift a head's output so its operating threshold TH lands at 0.6 (the app's threshold): p' = sigmoid(logit(p) + b),
b = logit(0.6) - logit(TH). Monotonic: the same detections at 0.6 as the raw model at TH; near-miss logging (0.15) and
the live score stay meaningful. usage: calibrate.py in.onnx TH out.onnx  (also writes out_eval.onnx, batch N)"""
import sys, math, numpy as np, onnx
from onnx import helper, numpy_helper, TensorProto
src, th, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]
g = onnx.load(src); G = g.graph
b = math.log(0.6 / 0.4) - math.log(th / (1 - th))
o = G.output[0].name; raw = o + "_raw"
for n in G.node:
    n.output[:] = [raw if x == o else x for x in n.output]
G.initializer.extend([numpy_helper.from_array(np.array(1e-6, np.float32), "cal_lo"), numpy_helper.from_array(np.array(1 - 1e-6, np.float32), "cal_hi"),
                      numpy_helper.from_array(np.array(1.0, np.float32), "cal_one"), numpy_helper.from_array(np.array(b, np.float32), "cal_b")])
G.node.extend([helper.make_node("Clip", [raw, "cal_lo", "cal_hi"], ["cal_p"]), helper.make_node("Sub", ["cal_one", "cal_p"], ["cal_q"]),
               helper.make_node("Log", ["cal_p"], ["cal_lp"]), helper.make_node("Log", ["cal_q"], ["cal_lq"]),
               helper.make_node("Sub", ["cal_lp", "cal_lq"], ["cal_logit"]), helper.make_node("Add", ["cal_logit", "cal_b"], ["cal_z"]),
               helper.make_node("Sigmoid", ["cal_z"], [o])])
onnx.checker.check_model(g); onnx.save(g, out)
for t in list(G.input) + list(G.output): t.type.tensor_type.shape.dim[0].dim_param = "N"
onnx.save(g, out.replace(".onnx", "_eval.onnx")); print("bias", round(b, 3), "->", out)
