# Task: wake word hears quiet and casual "Aetheris" (follow-up to docs/PLAN-ASSISTANT.md, M2)

> Status: **DONE** in v0.5.18 (2026-12-23): the model trained on the owner's recording made quiet and distant (run 4),
> threshold 0.6 with two chunks in a row; results in [wakeword.md](wakeword.md). Approved by Ari 2026-12-23 (his
> request, relayed by Aetheris). Full context: `PLAN-ASSISTANT.md` (M0 results, M2) and `~/ae-wakeword/RESULT.md`.
> **A builder session already has uncommitted wake-word changes** in `apps/android/.../assistant/wake/`
> (OpenWakeWord.kt, WakeService.kt, AssistActivity.kt, AssistantHealth.kt, github AndroidManifest.xml). Finish or
> commit that work first, and stage exact files only.

## Problem

Hands-free works when Ari says "Aetheris" clearly. At his normal low, casual volume it doesn't trigger.

What we know:
- The service records from `AudioSource.VOICE_RECOGNITION`. On Pixels that source is tuned to be unprocessed (no
  AGC), so quiet speech reaches the model quiet.
- The model was trained on Piper positives with RIR and background augmentation, but no low-gain or quiet-speech
  augmentation.
- The current setting is threshold 0.35 with two 80 ms chunks in a row (`Prefs.wakeThreshold`, key
  `wakeThreshold3`).
- In the earlier test, missed attempts scored 0.05–0.27.
- The service already logs the best score and mic level every 0.5 s (tag `AetherisWake`), and saves hit and
  near-miss clips.

## Do

1. **Measure first (on Ari's phone, or from the clips he already has).**
   - Go through the saved hit and near-miss clips and the `AetherisWake` log. For each attempt, note the mic level
     (dBFS) and the score, so we know whether misses are quiet input (a level problem) or casual pronunciation (a
     model problem).
   - Write the numbers into the release's commit message or the spike notes.
2. **Gain handling in the app (`WakeService` / `OpenWakeWord`).**
   - Add an input-level normaliser before the mel model: a slow digital AGC.
     - Track the speech-band RMS over about 1 s windows.
     - Raise quiet input toward a target of about −25 dBFS, capped at +18 dB of gain.
     - Never boost while the input is near the noise floor, so hiss isn't amplified into false wakes.
     - Use a fast attack, so loud speech doesn't clip.
   - Compare it on the phone against the alternatives: `MediaRecorder.AudioSource.MIC`, and
     `AutomaticGainControl.create(sessionId)` where `isAvailable()`.
   - Keep whichever gives the best quiet-speech scores without raising the background score. Log the choice in
     the "microphone opened" line.
   - Use the same normaliser that training assumes (see 3), so training and the phone agree.
3. **Retrain the head (`~/ae-wakeword`, new config `aetheris_run4.yml`, model output `aetheris_run4.onnx`).**
   - **Positives:**
     - Add quiet and low-gain copies of the Piper and Ari positives: gains from −6 to −30 dB, with noise added
       *after* the gain drop (so SNR falls realistically, down to 5 dB).
     - Add casual variants: faster speech (Piper `length_scale` 0.8–0.95), reduced first syllable ("th'EER-iss",
       "theeris", "uh-theeris" phonemes), and a lower energy and pitch spread.
     - Include Ari's saved hits and listened-to near misses (`ari-clips`, `ari-voice-1223`), each with the same
       quiet augmentation.
     - Keep `heldout.txt` clips out of training.
   - **Negatives:** add the existing hard negatives, also at low gain, so quiet TV and speech don't start waking it.
   - If the app normalises (step 2), apply the same normaliser to training audio before feature extraction.
   - **Gates (all must pass, or don't ship the new model):**
     - false accepts ≤ 0.2/h on the 11.3 h validation features, at the chosen threshold
     - the adversarial near-miss rate no worse than the current model
     - recall on Ari's held-out clips at normal volume ≥ the current model
     - recall on quiet and low-gain held-out clips **≥ 85%**
4. **Threshold.**
   - Re-pick it from the run-4 numbers (likely 0.25–0.35, keeping two chunks in a row).
   - Store it under a new prefs key (e.g. `wakeThreshold4`), so the new default isn't masked by an old saved
     value.
   - Keep the Settings sensitivity slider and the live score line.
5. **Ship.**
   - Model to `apps/android/app/src/github/assets/wake/aetheris.onnx`. Record the datasets and augmentation in
     `~/ae-wakeword/DATASETS.md` / `RESULT.md`.
   - Update the M0/M2 notes in `docs/PLAN-ASSISTANT.md`.
   - Unit test for the normaliser: gain cap, no boost near the noise floor, no clipping.
   - Bump the version and tag the next `v0.5.x`. CI builds it; the GitHub release carries the APK.
   - When the release is up, `tell_owner` with the APK download link (the GitHub release asset URL) and one line
     on what changed: "quiet and casual 'Aetheris' should wake it now; the sensitivity slider is still in
     Settings → Voice".

## Acceptance (Ari's phone)

- About 1 m away, normal low conversational voice: ≥ 17/20 wake. Casual or fast "Aetheris": ≥ 16/20. Clear voice:
  no worse than now.
- No false wakes over an evening of TV and talking (Ari's report). The log's background best-score stays well
  under the threshold.
- Screen-off and locked behaviour unchanged.
