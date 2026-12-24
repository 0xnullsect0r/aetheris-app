# The "Aetheris" wake word: the model and how to make your own

Hands-free listening ([assistant.md](assistant.md#hands-free-aetheris-github-build)) runs an
[openWakeWord](https://github.com/dscripka/openWakeWord) model on the phone: openWakeWord's shared front end
(`melspectrogram.onnx`, `embedding_model.onnx`, Apache-2.0) and a small head trained for "Aetheris", pronounced
**uh-THEER-iss** (əˈθɪərɪs). All three ship in `apps/android/app/src/github/assets/wake/`. The training recipe is in
[`scripts/wakeword/`](../scripts/wakeword/).

## How the phone uses it

Every 80 ms (1280 samples at 16 kHz) the melspectrogram model runs on the newest audio plus 480 samples of context;
each new 76-frame window of mel frames becomes one 96-value embedding; the head scores the last 16 embeddings (1.28 s).
A hit needs two chunks in a row over the threshold (0.6 by default). `OpenWakeWord.kt` is a port of openWakeWord's
streaming code (`openwakeword/utils.py`); it was checked against the Python implementation on the same audio (same
scores to two decimals). The input is the raw `VOICE_RECOGNITION` microphone: on Pixels that has no automatic gain,
so the model is trained with quiet and distant speech rather than amplifying the input (an input gain was tried: it
lowered recall, by lifting background music with the voice).

## Licence of the shipped model

The head was trained against openWakeWord's precomputed negative features (ACAV100M, ~2000 h) and validated on their
validation features. Those are **CC BY-NC-SA 4.0** (non-commercial, share-alike), which is why openWakeWord's own
pretrained heads carry the same licence. The app's code is AGPL-3.0-or-later; treat `aetheris.onnx` as
**CC BY-NC-SA 4.0**. For a commercial build, retrain on negative features computed from commercially usable audio
(Common Voice CC0, LibriSpeech CC BY 4.0, FSD50K CC BY, …) with the same recipe. All datasets and their licences:
below.

## Results (the shipped model, "run 4")

| Test | Result |
|---|---|
| False wakes, 11.3 h of validation audio (threshold 0.6, two in a row) | 0.35 per hour |
| Owner's held-out clean "Aetheris" (8 clips never trained on) | 8 of 8 |
| Owner's held-out "Aetheris" made quiet and distant (320 variants: room echo, −30…−12 dB, light noise) | ~84% |
| Near-miss phrases ("the theory is", "there is", "Theresa", "ether", …) | rejected |

History (each run is in the [CHANGELOG](../CHANGELOG.md)): run 1, synthetic voices only (v0.5.12-13); run 3, plus
13 of the owner's attempts, fast/quiet synthetic positives and hard negatives (v0.5.14-17); run 4, plus 22 clips of
a recording of the owner made quiet, distant and noisy (v0.5.18). Untrained keyword spotting (sherpa-onnx) missed the
made-up word too often to use.

## Train your own

You need Linux with Python 3.11, an NVIDIA GPU helps (training is ~5 minutes on an RTX-class card; CPU works,
slower), about 25 GB of disk, and the datasets below. Everything goes in one working folder, `$WAKE_DIR`
(default `~/ae-wakeword`), outside the repository: it holds downloads, generated audio and recordings of your voice.

1. **Set up** (`$WAKE_DIR`): a venv with openWakeWord's training requirements (clone openWakeWord at `368c037` to
   `$WAKE_DIR/src/openWakeWord`, and `piper-sample-generator` at `ded9350` to `$WAKE_DIR/src/piper-sample-generator`),
   `onnxruntime`, `torch`/`torchaudio` (a CUDA build for your GPU), `soundfile`, `pronouncing`.
2. **Download** (see "Datasets"): the openWakeWord features (ACAV100M and validation), the MIT room impulse responses,
   AudioSet clips for background noise (`scripts/wakeword/prep_aug_data.py` resamples them to 16 kHz), and the Piper
   LibriTTS-R generator model.
3. **Configure:** `python scripts/wakeword/make_config.py` writes `$WAKE_DIR/aetheris.yml` (target phrases,
   adversarial phrases, 50k samples, a 32-unit head, 50k steps). Change the phrases for another word.
   `scripts/wakeword/piper_shim/` makes Piper say the word from exact IPA (`pronunciations.json`), so it's voiced the
   way you say it and not the way the spelling suggests.
4. **Generate and augment:** in `$WAKE_DIR/work`, `python $WAKE_DIR/src/openWakeWord/openwakeword/train.py
   --training_config ../aetheris.yml --generate_clips`, then `--augment_clips` (adds room echo and background).
5. **Your voice** (recommended: it's what made the difference for the owner):
   - Record yourself saying the word 30 times, a few seconds apart, at your normal volume (any phone recorder).
     `ffmpeg -i rec.m4a -ac 1 -ar 16000 raw16k.wav`, then
     `python scripts/wakeword/segment_recording.py raw16k.wav $WAKE_DIR/owner-recording/clips`. Hold a quarter out
     for testing (`heldout.txt`, `train.txt` lists in `owner-recording/`).
   - `python scripts/wakeword/augment_owner_recording.py`: each training clip ×400 (speed 0.85-1.35, gain −30…+3 dB,
     room echo, AudioSet music and noise at 0-20 dB SNR), plus a quiet-and-distant test set.
   - Clips the phone kept (**Settings → Voice → Share wake-word clips**: hits and near misses from real use) go
     through `augment_owner_clips.py` / `augment_owner_far.py` the same way.
   - `python scripts/wakeword/hard_negatives.py`: near-miss phrases spoken by several voices (Kokoro or any TTS),
     added as negatives.
   - Append the new feature arrays to `work/output/aetheris/positive_features_train.npy` (keep the original).
6. **Train:** `WAKE_DIR=… scripts/wakeword/train.sh` (detached; log `logs_train.txt`), output
   `work/output/aetheris.onnx`.
7. **Evaluate:** `evaluate.py` (false wakes per hour on the validation features, recall on held-out synthetic
   positives), `eval_consec.py` (false wakes with one or two chunks in a row, per threshold), `eval_clips.py <list>`
   (your held-out clips streamed exactly as the phone does). Pick the threshold where your held-out clips pass and
   false wakes stay well under one an hour.
8. **Ship:** copy the head to `apps/android/app/src/github/assets/wake/aetheris.onnx`, set the default in
   `Prefs.wakeThreshold` (use a new preference key, so phones pick up the new default), and build a **release** APK
   to test (R8 must keep `ai.onnxruntime.**`, already in `proguard-rules.pro`). `to_tflite.sh` converts to TFLite if
   you need it; the app uses ONNX.

Never commit recordings of anyone's voice: keep them in `$WAKE_DIR`.

## Datasets

| What | Source | Used for | Licence |
|---|---|---|---|
| openWakeWord features, ACAV100M ~2000 h | huggingface.co/datasets/davidscripka/openwakeword_features | negative training data | CC BY-NC-SA 4.0 |
| openWakeWord validation features, ~11.3 h | same | false wakes per hour, early stopping | CC BY-NC-SA 4.0 |
| MIT environmental impulse responses (270) | huggingface.co/datasets/davidscripka/MIT_environmental_impulse_responses (Traer & McDermott, PNAS 2016) | room echo | none stated: research use with attribution |
| AudioSet balanced-train, 2000 × 10 s | huggingface.co/datasets/agkphysics/AudioSet | background noise, music, speech | labels CC BY 4.0; audio under its uploaders' copyright |
| Piper LibriTTS-R generator `en_US-libritts_r-medium.pt` | github.com/rhasspy/piper-sample-generator v2.0.0 | synthetic positives and near misses | trained on LibriTTS-R (CC BY 4.0); code Apache-2.0 at `ded9350` |
| piper-tts 1.3.0 (espeak-ng) | PyPI | phonemes during generation only | GPL-3.0 |
| openWakeWord code and front-end models v0.5.1 | github.com/dscripka/openWakeWord | pipeline and the shipped front end | Apache-2.0 |
| CMUdict (`pronouncing`) | PyPI | near-miss text generation | BSD-style |
