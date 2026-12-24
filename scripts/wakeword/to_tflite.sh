#!/usr/bin/env bash
# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
# Convert the trained head to TFLite with onnx2tf (separate venv: tensorflow 2.19 conflicts with the training pins).
set -euo pipefail
R=${WAKE_DIR:-~/ae-wakeword}
src=${1:-$R/work/output/aetheris.onnx}
out=$R/work/tflite
rm -rf "$out"; mkdir -p "$out"
cd "$out"
TMPDIR=$R/.tmp $R/venv-tflite/bin/onnx2tf -i "$src" -o "$out" -kat "$($R/venv-tflite/bin/python -I -c "import onnx,sys;print(onnx.load(sys.argv[1]).graph.input[0].name)" "$src")" >/dev/null
cp "$out/$(basename "${src%.onnx}")_float32.tflite" "${src%.onnx}.tflite"
echo "wrote ${src%.onnx}.tflite"
