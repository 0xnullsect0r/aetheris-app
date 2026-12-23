#!/bin/sh
# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
# The spike's binary inputs (Apache-2.0, k2-fsa/sherpa-onnx): the Android AAR and the English KWS model.
set -e
cd "$(dirname "$0")"
mkdir -p libs src/kws/assets/kws src/oww/assets/oww
[ -f libs/sherpa-onnx-2.0.4.aar ] || gh release download v2.0.4 --repo k2-fsa/sherpa-onnx -p 'sherpa-onnx-2.0.4.aar' -D libs
M=sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01
if [ ! -f src/kws/assets/kws/tokens.txt ]; then
  tmp=$(mktemp -d)
  gh release download kws-models --repo k2-fsa/sherpa-onnx -p "$M.tar.bz2" -D "$tmp"
  tar -xjf "$tmp/$M.tar.bz2" -C "$tmp"
  for f in tokens.txt encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx decoder-epoch-12-avg-2-chunk-16-left-64.onnx joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx; do
    cp "$tmp/$M/$f" src/kws/assets/kws/
  done
  rm -rf "$tmp"
fi
# openWakeWord (Apache-2.0, dscripka/openWakeWord): the shared feature models and the stock "hey jarvis" head
for f in melspectrogram.onnx embedding_model.onnx hey_jarvis_v0.1.onnx; do
  [ -f src/oww/assets/oww/$f ] || gh release download v0.5.1 --repo dscripka/openWakeWord -p "$f" -D src/oww/assets/oww
done
