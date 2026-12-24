# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Shim between openWakeWord's train.py and piper-sample-generator (commit ded9350).

train.py does `sys.path.insert(0, piper_sample_generator_path); from generate_samples import generate_samples`
and calls generate_samples() without a `model` argument (it was written for dscripka's older fork).
This shim:
  * points the call at the LibriTTS-R multi-speaker generator (.pt) and caps speakers (README advice),
  * lets some target "words" be spoken from exact IPA (PHONEME_OVERRIDES), so "aetheris" is voiced
    uh-THEER-iss instead of espeak's EE-ther-iss,
  * gives the made-up target words CMUdict-style pronunciations (CMU_OVERRIDES) so openWakeWord's
    adversarial-text generator finds real near-miss words without downloading DeepPhonemizer.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
PSG_DIR = os.path.join(ROOT, "src", "piper-sample-generator")
MODEL = os.environ.get("AE_PIPER_MODEL", os.path.join(ROOT, "downloads", "piper", "en_US-libritts_r-medium.pt"))
MAX_SPEAKERS = int(os.environ.get("AE_MAX_SPEAKERS", "700"))

with open(os.path.join(HERE, "pronunciations.json"), encoding="utf-8") as fh:
    _P = json.load(fh)
PHONEME_OVERRIDES = {k.lower(): v for k, v in _P["ipa"].items()}
CMU_OVERRIDES = {k.lower(): [v] for k, v in _P["cmu"].items()}

# 1) pronouncing (CMUdict) overrides for adversarial generation
import pronouncing  # noqa: E402

_orig_phones_for_word = pronouncing.phones_for_word


def _phones_for_word(word):
    w = word.lower()
    if w in CMU_OVERRIDES:
        return CMU_OVERRIDES[w]
    return _orig_phones_for_word(word)


pronouncing.phones_for_word = _phones_for_word

# 2) real piper-sample-generator
sys.path.insert(0, PSG_DIR)
_saved = sys.modules.pop("generate_samples", None)
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location("_psg_generate_samples", os.path.join(PSG_DIR, "generate_samples.py"))
_psg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_psg)
if _saved is not None:
    sys.modules["generate_samples"] = _saved

_orig_get_phonemes = _psg.get_phonemes


def _get_phonemes(voice, config, text, verbose=False, phoneme_input=False):
    ipa = PHONEME_OVERRIDES.get(text.strip().lower())
    if ipa is not None:
        return _orig_get_phonemes(voice, config, ipa, verbose, True)
    return _orig_get_phonemes(voice, config, text, verbose, phoneme_input)


_psg.get_phonemes = _get_phonemes


def generate_samples(text, output_dir, max_samples=None, **kwargs):
    kwargs.pop("auto_reduce_batch_size", None)
    kwargs.setdefault("max_speakers", MAX_SPEAKERS)
    kwargs.setdefault("slerp_weights", (0.2, 0.5, 0.8))
    return _psg.generate_samples(text=text, output_dir=output_dir, model=MODEL, max_samples=max_samples, **kwargs)


def _resample_dir_to_16k(output_dir, workers=16):
    """The LibriTTS-R generator writes 22.05 kHz; openWakeWord's augment_clips requires 16 kHz."""
    import glob
    from concurrent.futures import ProcessPoolExecutor
    files = glob.glob(os.path.join(str(output_dir), "*.wav"))
    with ProcessPoolExecutor(workers) as ex:
        list(ex.map(_resample_file, files, chunksize=256))


def _resample_file(path):
    import numpy as np
    import scipy.io.wavfile
    from scipy.signal import resample_poly
    sr, x = scipy.io.wavfile.read(path)
    if sr == 16000:
        return
    y = resample_poly(x.astype(np.float32), 320, 441) if sr == 22050 else resample_poly(x.astype(np.float32), 16000, sr)
    scipy.io.wavfile.write(path, 16000, np.clip(y, -32768, 32767).astype(np.int16))


_orig_generate_samples = generate_samples


def generate_samples(text, output_dir, max_samples=None, **kwargs):  # noqa: F811
    _orig_generate_samples(text, output_dir, max_samples=max_samples, **kwargs)
    _resample_dir_to_16k(output_dir)
