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

## Results (the shipped model, "run 7", v0.5.23)

All on held-out data streamed exactly as the phone does (80 ms chunks, two in a row over the threshold), each model
at its operating threshold. "In a sentence" is the name run straight into a command ("Aetheris, text my dad wake up")
with no pause, the way people talk to an assistant.

| Test | run 4 (v0.5.18) | run 7 (v0.5.23) |
|---|---|---|
| False wakes, 11.3 h of validation audio | 0.35 per hour | 0.09 per hour |
| False wakes, 5.5 h of AudioSet (2000 clips: speech, music, noise) | 0 | 0 |
| Near-miss phrases, 2500 held-out ("the theory is", "there is", …) | 0.4% wake | 0.9% wake |
| Commands without the name, 600 held-out | 0 | 0 |
| Owner's 8 held-out clean "Aetheris" | 8 of 8 | 8 of 8 |
| Owner's held-out "Aetheris" made quiet and distant (320) | 81% | 92% |
| Owner's held-out clips run into a command, quiet and distant (160) | 76% | 88-94% |
| Unseen synthetic voices, the word alone (clean / quiet-far) | 47% / 19% | 68% / 57% |
| Unseen synthetic voices, in a sentence (clean / quiet-far) | 11% / 7% | 68% / 53% |

Why run 4 missed "Aetheris, …": every positive it was trained on had silence after the word, and said in one breath
the word is shorter (0.25-0.4 s instead of 0.45-0.7 s) and runs into the next one. Run 7 adds 60,000 windows of
synthetic sentences that start with the name, cut 0-240 ms after the name ends (so the next word is in the window), and
the owner's clips cut at the word and followed by a command; command-only sentences are added as negatives. It's
trained with `train_head.py` instead of openWakeWord's `train.py`, which underfit (it kept only about a third of its
own positives above 0.5) and picks checkpoints by isolated synthetic words.

History (each run is in the [CHANGELOG](../CHANGELOG.md)): run 1, synthetic voices only (v0.5.12-13); run 3, plus
13 of the owner's attempts, fast/quiet synthetic positives and hard negatives (v0.5.14-17); run 4, plus 22 clips of
a recording of the owner made quiet, distant and noisy (v0.5.18-22); run 7, plus the name run into commands and its
own trainer (v0.5.23). Untrained keyword spotting (sherpa-onnx) missed the made-up word too often to use.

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
6. **The word run into a command** (people say "Aetheris, what's the weather" in one breath):
   - `python scripts/wakeword/sentences.py $WAKE_DIR/sent/main 30000 600`: Piper sentences that start with the word
     (commands from `commands.txt`), with the exact sample where the word ends; speakers 0-699 for training, 700-903
     for testing, plus command-only sentences. `SEED=777 … sent/dev 0 600` makes a separate dev set.
   - `python scripts/wakeword/sentence_features.py`: training windows ending 0-240 ms after the word (and your clips
     followed by a command), and command-only negatives. Pad with noise, never digital silence: near-silent input
     gives the front end features no microphone ever produces.
   - `build_tests.py` / `build_dev.py`, then `clip_windows.py <dir>:<set> …`: test and dev sets (alone and in a
     sentence, clean and quiet-far), as windows for fast scoring (`winscore.py`).
7. **Train:** `python scripts/wakeword/train_head.py out.onnx 32 1 1000 30000` (hidden units, blocks, negative
   weight, steps; `ADV_W=30` weighs the near-miss phrases, `MAX_FAH` / `NEG_MAX` are the false-wake limits for keeping
   a checkpoint). Under 3 minutes on an RTX 5070. It refreshes its 1.5 M negative windows every 2000 steps (a fixed
   pool gets memorised: 50+ false wakes an hour) and keeps the checkpoint with the best dev recall at the lowest
   threshold meeting both limits. openWakeWord's `train.py` (`scripts/wakeword/train.sh`) also works, with lower
   recall.
8. **Evaluate:** `compare.py model_eval.onnx …` (every model at the lowest threshold meeting the false-wake limits on
   the dev data, then every test set), `eval_sent.py model.onnx <set> …` (the same streamed as on the phone),
   `evaluate.py` (false wakes per hour on the validation features, recall on held-out synthetic
   positives), `eval_consec.py` (false wakes with one or two chunks in a row, per threshold), `eval_clips.py <list>`
   (your held-out clips streamed exactly as the phone does). Pick the threshold where your held-out clips pass and
   false wakes stay well under one an hour.
9. **Ship:** `calibrate.py head.onnx <threshold> aetheris.onnx` shifts the output so your threshold lands at 0.6
   (same detections; the app's 0.6 and its near-miss logging keep their meaning). Copy it to
   `apps/android/app/src/github/assets/wake/aetheris.onnx`; if you change the default in `Prefs.wakeThreshold`, use a
   new preference key so phones pick it up, and build a **release** APK
   to test (R8 must keep `ai.onnxruntime.**`, already in `proguard-rules.pro`). `to_tflite.sh` converts to TFLite if
   you need it; the app uses ONNX.

Never commit recordings of anyone's voice: keep them in `$WAKE_DIR`.

## Datasets

| What | Source | Used for | Licence |
|---|---|---|---|
| openWakeWord features, ACAV100M ~2000 h | huggingface.co/datasets/davidscripka/openwakeword_features | negative training data | CC BY-NC-SA 4.0 |
| openWakeWord validation features, ~11.3 h | same | false wakes per hour, checkpoint and threshold choice | CC BY-NC-SA 4.0 |
| MIT environmental impulse responses (270) | huggingface.co/datasets/davidscripka/MIT_environmental_impulse_responses (Traer & McDermott, PNAS 2016) | room echo | none stated: research use with attribution |
| AudioSet balanced-train, 2000 × 10 s | huggingface.co/datasets/agkphysics/AudioSet | background noise, music, speech | labels CC BY 4.0; audio under its uploaders' copyright |
| Piper LibriTTS-R generator `en_US-libritts_r-medium.pt` | github.com/rhasspy/piper-sample-generator v2.0.0 | synthetic positives and near misses | trained on LibriTTS-R (CC BY 4.0); code Apache-2.0 at `ded9350` |
| piper-tts 1.3.0 (espeak-ng) | PyPI | phonemes during generation only | GPL-3.0 |
| openWakeWord code and front-end models v0.5.1 | github.com/dscripka/openWakeWord | pipeline and the shipped front end | Apache-2.0 |
| CMUdict (`pronouncing`) | PyPI | near-miss text generation | BSD-style |
