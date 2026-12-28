# Aetheris as Android's voice assistant (PLAN-ASSISTANT)

> Ari asked for this plan as `docs/PLAN-ASSISTANT.md` (moved here from `PLAN.md` by the builder's first commit).
> Status: **APPROVED, BUILDING** (Ari's go 2026-12-22 19:14). M0 done (results below); M1 shipped in v0.5.8-v0.5.11;
> M2 hands-free "Aetheris" in v0.5.12-v0.5.13 (GitHub build); the wake model is being retrained on Ari's voice. Ari answered the questions (see "Ari's answers" at the end).
> M3 phone actions shipped. M4 is done on the app side (the voice picker waits on a brain endpoint; Play items are owner-only): see "M4 status (audited 2026-12-27)" under Milestones for what is
> in the code and what is still open. Hands-free stays GitHub-build-only for now (decision there).
> The build starts on Ari's go with **M0 (the spike on his real phone)**. M1 onward goes ahead as planned
> unless the spike report changes a decision. Wake-word results can only change M2, never the others.

## Goal

Make the Aetheris Android app (`apps/android`, package `dev.nullsect0r.aetheris`) Ari's digital assistant,
replacing Google Assistant/Gemini:

- Summon it by saying **"Aetheris"** hands-free, by **holding the power button** (the assist gesture), or
  from a launcher shortcut.
- Speak with it in a natural back-and-forth that ends by itself. The other side is the **real orchestrator**
  (the brain on the VM, thread `main`, with all its memory and tools), not a separate bot.
- Use **ElevenLabs** for speech, with cheap fallbacks.
- Works from the **lock screen**.
- Handles normal phone actions (timers, alarms, calls, texts, apps, media, navigation, settings, reminders),
  with confirmation for anything outward-facing.
- Long work (a new project, anything needing a screen) is handed to the app, opened on the right thread.

## Facts checked (2026-12-22)

- **Ari's phone:** a **Pixel 11 Pro XL** (Ari's word). Ari calls its version "Android 27". That isn't a known
  Android name: the newest stable we know of is Android 17 (API 37), on Pixels since 2026-06-16. It could also be
  a QPR, a beta or a mishearing. **Don't assume a version. The first step of M0 is reading the real build over
  adb:** `ro.build.version.release`, `.sdk`, `.release_or_preview_display`, `ro.build.id`, the security patch. If
  the API level is above 37, read that version's behaviour-change pages (background audio, FGS, keyguard, voice
  interaction) before writing code. The app stays on targetSdk 36 whatever the phone runs. Ari will turn on
  wireless debugging when he's back at his laptop.
- **App today:** compileSdk/targetSdk 36, minSdk 29. It already has `RECORD_AUDIO`, dictation through
  `SpeechRecognizer`, `voice/Voice.kt` (VoicePlayer: `POST /api/a/tts`, `USAGE_ASSISTANT`), a `remoteMessaging`
  FGS (LiveService, removed in the play flavour), deep links `aetheris://thread/<id>`, and surfaces
  (`mobile-app`).
- **Brain today (`~/aetheris-src`, edits only through the aetheris thread, see "Repo rules"):**
  - `aetheris/voice.py` has switchable providers: TTS `kokoro|elevenlabs`, STT
    `faster-whisper|deepgram|openai|elevenlabs` (Scribe), plus `fallback_local` (API error → Kokoro or
    faster-whisper).
  - `sentence_chunks()` and streamed PCM already exist for Discord voice.
  - App API: `POST tts` (whole reply → ogg), `POST stt` (whole clip → text, 10 MB cap).
  - The stream carries `text_delta` events, so the client can start speaking before the reply is finished.
  - `aetheris/surface.py` holds `SURFACES` and `STYLE` and feeds the `where:` line.
  - The device channel (`device_hub.py`, the `device` brain tool) already asks devices to act and waits for
    their answer. Only desktops use it so far.
- **Hotword hardware path is closed:** `AlwaysOnHotwordDetector` and `HotwordDetectionService` need
  `CAPTURE_AUDIO_HOTWORD`, a privileged permission granted only to system-image apps. Being the default assistant
  does **not** unlock it. So the wake word runs **our own on-device model** in a **microphone foreground service**.
- **Background microphone rules:**
  - An app can't start a mic-type FGS from the background (Android 12+), not even from `BOOT_COMPLETED`
    (Android 15+).
  - Android 14+ exempts services started by the app that provides the current **VoiceInteractionService**. Being
    the assistant also means the system keeps our VIS bound, so the process stays alive.
  - **The spike must prove** that the VIS can start or restart the mic FGS after a reboot or process kill without
    the app being opened.
  - Android 17's background-audio hardening blocks playback and audio focus from the background (and, for apps
    targeting 37, without a while-in-use FGS). Our playback always runs while the session UI is visible, or inside
    the mic FGS. **Stay on targetSdk 36** for this project and do the API-37 move later as its own task.
- **Wake-word engine licences:**
  - openWakeWord: the library is Apache-2.0, and the shared melspectrogram and embedding models are Apache-2.0.
    The **ready-made phrase models are CC BY-NC-SA, so we don't ship them**. We train our own "Aetheris" head.
    Training data has mixed licences, but we only ship the trained weights; record which datasets were used.
  - sherpa-onnx keyword spotting: Apache-2.0, open vocabulary, no training needed.
  - microWakeWord: Apache-2.0, very small TFLite model.
  - **Picovoice Porcupine: rejected.** It's a closed binary that needs an online AccessKey, and the free tier was
    reported shut down on 2026-06-30. Neither fits AGPL or self-hosting.
- **ElevenLabs prices (verify on the pricing page before relying on them):**
  - Flash/Turbo TTS: about $0.04–0.05 per 1k characters.
  - Scribe realtime STT: about $0.22–0.39 per hour.
  - A typical turn (≈6 s of speech, ≈250 spoken characters) costs about **$0.01**. The brain's turn on `main` costs
    more than the voice does (see Costs).

### Ari's phone, read over adb (2026-12-22)

Pixel 11 Pro XL (`kodiak`), **Android 17, API 37** (`ro.build.version.sdk_full` 37.2), build CP4A.261205.008.B2,
security patch 2026-12-05 ("Android 27" in the brief was a mishearing). Wireless debugging over the tailnet.

## Decisions (proposed; Ari can veto)

1. **One app, new `assistant/` package.** Implements `VoiceInteractionService` + `VoiceInteractionSessionService`
   + `RecognitionService` stub (required for the role to be selectable), declared with
   `android.permission.BIND_VOICE_INTERACTION` and an `<voice-interaction-service>` XML
   (`supportsAssist="true"`, `supportsLaunchVoiceAssistFromKeyguard="true"`, `sessionService`,
   `recognitionService`). Settings has a "Make Aetheris your assistant" button that uses
   `RoleManager.createRequestRoleIntent(ROLE_ASSISTANT)`. If the role request isn't offered, it falls back to opening
   Settings → Default apps → Digital assistant.
2. **The voice UI is the VoiceInteractionSession overlay**, a bottom sheet with an orb, live captions and the reply.
   It shows over the lock screen (sessions started from the keyguard are allowed to), and the same overlay serves
   every way of starting a conversation: the gesture, the wake word, the launcher shortcut, and the
   `ACTION_ASSIST`/`ACTION_VOICE_COMMAND` activity.
3. **The brain is the agent.** Voice turns go to thread **`main`** as normal app messages with a new surface:
   **`voice-assistant`**.
   - The brain adds it to `SURFACES` and `STYLE`, with this style: "spoken aloud by TTS: 1–3 short sentences, plain
     words, no markdown, lists, tables, code, URLs or emoji; numbers and times written the way you'd say them; ask
     at most one question; for anything long or visual, say you'll open the app and call `voice` action
     `open_thread`".
   - The message also carries `"locked": true|false`, which the brain sees in its `where:` line, so it doesn't read
     private content aloud on a locked phone. See "Lock screen".
4. **Phone actions and conversation control go through the existing device channel.** We don't invent a second
   path.
   - While a voice session runs (and while the wake service runs), the app opens
     `GET /api/device/channel?caps=phone,voice,notify,open_url`.
   - The brain's `device` tool gains `phone` and `voice` actions. The phone runs each request and answers through
     `POST /api/device/results`.
   - Confirmation happens **on the phone, by voice** ("Text Sam 'running late'? Say yes to send"), so the server
     never runs anything outward-facing silently. This keeps the protocol's "nothing runs without the device's
     answer" rule.
5. **Speech pipeline: brain-side providers first, the phone's own engines as the fallback.**
   - **STT, normal path:** an on-device VAD (Silero VAD, MIT, ONNX) detects the end of speech. The app uploads the
     clip (16 kHz Opus/ogg) to the existing `POST /api/a/stt`. The brain's stt_provider runs: ElevenLabs Scribe for
     the assistant (new per-request `?provider=elevenlabs`, or an `assistant.stt_provider` setting), with the
     existing fallback to faster-whisper.
   - **STT, live captions and offline:** Android's on-device `SpeechRecognizer` (`createOnDeviceSpeechRecognizer`,
     available on Pixel) runs at the same time, for captions while Ari talks. If the brain can't be reached, its
     transcript is used.
   - **TTS, normal path:** the client splits `text_delta`s into sentences (port `sentence_chunks`: short first
     chunk) and calls `POST /api/a/tts` per sentence. It fetches the next sentence while the current one plays.
   - **TTS provider:** a new per-request `voice` field, `{"text", "profile": "assistant"}`. The brain maps the
     `assistant` profile to ElevenLabs Flash and the voice id chosen in config.
   - **Default voice: George** (ElevenLabs premade "George", warm British storyteller). It matches the Kokoro
     fallback voice `bm_george`, so a fallback doesn't sound like a different person. The voice id
     (`JBFqnCBsd6RMkjVDRZzb` as far as we know) must be checked against the ElevenLabs voices API. It lives in brain
     config as `voice.assistant.voice_id`, so Ari's final pick is a one-line config or runtime-setting change, not a
     rebuild. The Kokoro fallback voice for the assistant profile is `bm_george`. Kokoro stays the fallback through
     `fallback_local`, and Discord voice settings are left alone.
   - **TTS fallback:** if the brain can't be reached or TTS fails, the phone speaks with Android `TextToSpeech`.
   - **Later (M5), only if latency needs it:** streaming STT (a WebSocket or chunked POST to the brain, relayed to
     Scribe realtime) and streaming TTS (`POST tts/stream`, chunked audio).
6. **Wake word: our own model in a `microphone` FGS ("Hands-free Aetheris").** Ari approved it **on all day**,
   with a permanent notification and the battery cost accepted. The toggle stays off on a fresh install (Play/data
   safety), and turning it on is part of assistant setup. There's no charging-only or screen-on-only mode by
   default; the battery-saver pause below is optional and off. The engine is chosen
   by the spike, with **openWakeWord and a custom-trained "Aetheris"** as the favourite.
   - Two-stage detection: a cheap first stage, then a verifier on the last 1.5 s (openWakeWord's custom verifier,
     trained on Ari's own voice samples, 20–30 recordings).
   - After a detection, a short earcon plays, the session opens, and audio starts flowing to the STT path. No audio
     leaves the phone before the wake word fires, and the wake model runs only on-device.
   - The service pauses during phone calls, while another app records, and (optionally) when the battery is below
     15%. Bluetooth headset mics are used when they are the active input.
7. **Ending a conversation, in order of priority:**
   1. Ari says a closing phrase ("that's all", "thanks", "never mind", "stop", "goodbye"). This is matched on the
      phone, so the brain isn't called.
   2. The brain calls `voice` action `end` (it judged the conversation finished), or `open_thread` (hand-off).
   3. Silence: after a reply finishes, the app listens up to **7 s** for a follow-up (VAD, no wake word needed). If
      nothing comes, it closes.
   4. Hard limit: 3 minutes of inactivity, or a tap outside the sheet.

   Barge-in: speech while TTS is playing stops the playback and starts a new turn. This needs echo cancellation:
   `AcousticEchoCanceler` + `VOICE_COMMUNICATION` source. **The spike checks** whether this works on the Pixel
   speaker.
8. **Hand-off to the app.**
   - For a new project or anything long, the brain calls `voice` `open_thread {"thread": "project:<name>" | "main"}`.
   - The overlay speaks the short reply, then calls `requestDismissKeyguard`. Once Ari unlocks, it launches
     `aetheris://thread/<id>`, and the session closes.
9. **Confirmation rules for phone actions (approved by Ari 2026-12-22):**
   - **Just do it, then say what was done:** timers, alarms, stopwatch, media play/pause/skip, open an app,
     navigation (opens Maps), flashlight, volume, Do Not Disturb, reminders that the brain stores itself.
   - **Read back and need a spoken "yes":** calls, texts, emails, posting anything, calendar invites to other
     people, deleting alarms or reminders. Calls and texts also require the **phone to be unlocked** (unlocking
     counts as authentication).
   - **Always need unlock:** reading messages or notifications aloud, the contents of private threads, anything
     touching money or accounts.
   - Contacts are resolved on the phone. An ambiguous name gets a question ("Sam Lee or Sam Ortiz?").
   - All actions are logged in the brain's audit log, which the device channel already does.
10. **Who owns what:**
    - The **Aetheris Android app** owns the assistant role, the wake word, the overlay and phone actions.
    - The **eDEX launcher** (the desktop) only gets a shortcut that opens the same conversation.
    - On the phone there's a launcher shortcut and a quick settings tile, both opening the same session through
      `VoiceInteractionService.showSession`, or the `ACTION_VOICE_COMMAND` activity as a fallback.
    - No other app gets assistant code.
11. **No accessibility service in v1.** Everything listed works through intents and public APIs (table below).
    Leaving out accessibility avoids its Play declaration and review.

## Phone actions: mechanism and permissions

| Action (`phone` sub-action) | Mechanism | Permission / note |
|---|---|---|
| `timer` set/cancel | `AlarmClock.ACTION_SET_TIMER` (`EXTRA_SKIP_UI`), `ACTION_DISMISS_TIMER` | `com.android.alarm.permission.SET_ALARM` (normal) |
| `alarm` set/list/dismiss | `ACTION_SET_ALARM`, `ACTION_SHOW_ALARMS`, `ACTION_DISMISS_ALARM` | same |
| `call` | `ACTION_CALL` after confirmation | `CALL_PHONE` (runtime). Without it, `ACTION_DIAL` |
| `text` | `SmsManager.sendTextMessage` after confirmation | `SEND_SMS`, which Play restricts to default SMS apps. **Play build: `ACTION_SENDTO smsto:` opens Messages pre-filled, Ari taps send. GitHub build: direct send behind the spoken yes** |
| `contacts` lookup | `ContactsContract` | `READ_CONTACTS` (runtime) |
| `open_app` | `PackageManager.getLaunchIntentForPackage` + fuzzy label match | `<queries>` launcher intent (no QUERY_ALL_PACKAGES) |
| `media` play/pause/next/"play X" | `MediaSessionManager` transport controls; "play X" through `MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH` | Controlling other apps' sessions needs notification-listener access (`NotificationListenerService`, a user toggle). Without it, only `AudioManager.dispatchMediaKeyEvent` play/pause/next |
| `navigate` | `google.navigation:q=` / `geo:` intent | none |
| `flashlight` | `CameraManager.setTorchMode` | none |
| `volume` / `dnd` | `AudioManager`; `NotificationManager.setInterruptionFilter` | DND needs notification-policy access (user toggle) |
| wifi/bluetooth/other toggles | `Settings.Panel.*` (opens the panel; apps can't flip these directly since API 29) | none |
| `reminder` | Brain-side (it already has scheduling/notify) → push. Optional: `CalendarContract` event | `WRITE_CALENDAR` only if calendar is wanted |
| `read_notifications` (unlocked only) | `NotificationListenerService` | same toggle as media |
| `web_search` / everything else | the brain answers | — |

Settings gets a **"Phone permissions"** page listing each toggle, what it enables, and a button for each.

## Architecture

```
 wake word (FGS, on-device) ─┐
 power-button hold ──────────┼─> VoiceInteractionSession overlay (works over the lock screen)
 launcher shortcut / tile ───┘     │ VAD + mic (AEC) ── clip ──> POST /api/a/stt ──> brain STT (Scribe → whisper)
                                   │ on-device SpeechRecognizer: live captions / offline fallback
                                   │ POST /api/a/threads/main/messages {surface:"voice-assistant", locked}
                                   │ GET  /api/a/stream  text_delta → sentences → POST /api/a/tts (ElevenLabs → Kokoro)
                                   │                                     └ fallback: Android TextToSpeech
                                   │ GET /api/device/channel caps=phone,voice  ← brain `device` tool requests
                                   └ actions run locally (intents) with spoken confirmation → POST /api/device/results
```

### Latency budget (wake word end → first audio)

| Step | Target |
|---|---|
| Wake word detected → sheet open + earcon | ≤ 300 ms |
| End of speech (VAD hangover) | 600–700 ms |
| STT upload + Scribe (≈4 s clip) | ≤ 700 ms (whisper fallback ≈ 1–2 s on the VM) |
| Brain to first sentence (`text_delta`) | 1.5–3 s (Sonnet/Opus first token + first sentence; tools add more) |
| First TTS chunk (Flash) | ≤ 500 ms |
| **Total, end of speech → first word heard** | **≈ 3–4.5 s, target p50 ≤ 4 s** |

To cut this: the earcon plays instantly, and while the brain is working there's a filler cue (a soft tone,
not speech).

### Brain-side changes (a branch in `~/Projects/aetheris-app-backend`, merged by the aetheris thread)

1. `surface.py`: add `voice-assistant` to `SURFACES` and `STYLE`. Accept and store a `locked` flag on app messages
   and show it in `where:`, e.g. "phone locked: don't read private content aloud".
2. `prompts.py`: one short paragraph on the voice surface, the `voice` and `phone` device actions, the confirmation
   rules (the phone enforces them too), and when to hand off.
3. `device` tool: actions `phone` (sub-actions above) and `voice` (`end`, `open_thread`, `ask_unlock`). Desktops
   ignore actions they don't have caps for. Validation stays in `brain._g_device`.
4. App API voice:
   - `POST tts` accepts `profile: "assistant"`, which maps to `voice.assistant.tts_provider` and `voice_id`
     (default elevenlabs/Flash).
   - `POST stt` accepts `?profile=assistant`, which maps to `voice.assistant.stt_provider` (default elevenlabs
     Scribe).
   - Both keep `fallback_local`, and the response says which provider answered (so the phone can show "fallback
     voice").
5. Optional (M5): `POST tts/stream` (chunked ogg/opus per sentence) and a streaming STT relay.
6. Update `docs/protocol.md` (app repo): add a "Voice assistant" section, add `voice-assistant` to Surfaces, add the
   `phone`/`voice` actions to Device channel, and document the `locked` field.

### App structure (new code)

```
apps/android/app/src/main/java/dev/nullsect0r/aetheris/assistant/
  AetherisVoiceService.kt        VoiceInteractionService (starts/keeps the wake FGS, onLaunchVoiceAssistFromKeyguard)
  AssistSessionService.kt        VoiceInteractionSessionService
  AssistSession.kt               the overlay session: state machine Listening → Thinking → Speaking → FollowUp → Closed
  AssistUi.kt                    Compose sheet (orb, captions, reply, action confirmations)
  StubRecognitionService.kt      required by the role
  Conversation.kt                turn loop, end detection, barge-in, hand-off
  Mic.kt                         AudioRecord 16 kHz, AEC/NS, ring buffer (keeps the wake-word pre-roll)
  Vad.kt                         Silero VAD (onnxruntime-android)
  SpeechOut.kt                   sentence chunker, TTS queue (brain → Android TTS fallback), earcons
  wake/WakeService.kt            microphone FGS, engine host, pause rules
  wake/WakeEngine.kt             interface + implementation(s) chosen by the spike; model in assets/
  actions/PhoneActions.kt        the table above; Confirm.kt (spoken yes/no + unlock rules)
  actions/DeviceChannel.kt       SSE client for /api/device/channel (phone caps)
apps/android/app/src/main/res/xml/aetheris_voice_interaction.xml
scripts/wakeword/                training recipe for "Aetheris" (Piper synthetic positives, negatives), README with dataset licences
```

Flavours: **github** gets everything. **play** gets everything except direct SMS send. The play build keeps the
wake FGS only once the Play declaration is approved; until then, the wake word is GitHub-build only (same pattern as
LiveService).

## M0 spike results (2026-12-23, Ari's Pixel 11 Pro XL, Android 17 / API 37)

- **Assistant role:** holding power opens Aetheris; being the assistant puts the app on the Doze allowlist. Once
  (after an update) Android kept the role but stopped binding the service: the app now detects that
  (AssistantHealth) and asks to re-select.
- **Wake engine:** sherpa-onnx open-vocabulary keyword spotting misses a made-up word (best spelling 9/16 synthetic,
  with false hits on "the theory is"). **openWakeWord with a custom "Aetheris" head** (Piper positives voiced
  uh-THEER-iss, ACAV100M negatives; ~/ae-wakeword, RESULT.md): 0 false accepts/hour on 11 h of validation audio at
  threshold 0.5 (0.18/h at 0.3). On the Pixel with Ari's voice: about 75% of attempts (screen on and locked), misses
  score 0.05-0.27; he reports no false alarms. Retraining with his saved clips (hits and near misses as positives,
  speed/volume/noise augmentation) and hard negatives is the next model.
- **Cost:** openWakeWord 3.1 ms CPU per 80 ms chunk on a fast core (embedding 85%); the always-on service runs on the
  efficiency cores (~18 ms per chunk at 614 MHz). Battery per hour unplugged not measured yet (the night run was cut
  short by charging).
- **Locked / Doze:** the microphone service keeps hearing with the screen off and locked. Android 13+ drops a
  background app's plain vibration (mark it as an alarm). **Android 17 refuses to start a microphone foreground
  service from the background** (boot, update, assistant binding): it starts when the app or the overlay is visible,
  and otherwise a "Tap to turn hands-free back on" notification starts it (v0.5.13).
- **Barge-in (AEC):** plain mic hears the reply 30 dB over the room; voice-communication + AEC is louder (AGC); only
  call-style audio mode cancels the reply fully (−1 dB). Barge-in needs that mode and a better VAD than the energy
  endpointer (Silero): later.

## Milestones

**M0: Spike on Ari's phone (½–1 day; throwaway branch `spike/assistant`)**
- Confirm the model and Android version (`adb shell getprop ro.product.model ro.build.version.release
  ro.build.version.sdk`).
- Minimal VIS + session: it appears under Default digital assistant. Holding power opens it, including from the lock
  screen.
- Wake FGS with sherpa-onnx KWS ("AETHERIS", no training) and a quickly trained openWakeWord head. Measure:
  - battery drain per hour with the screen off (`dumpsys batterystats`), aiming for **≤ 1.5%/h**
  - detection from across the room and in a pocket
  - false accepts over a long TV/podcast run
  - whether it survives Doze overnight
  - whether it restarts after reboot or a process kill without opening the app (via the VIS exemption)
- AEC barge-in check on the speaker.
- **Output:** a short spike report in the PR, the engine choice, and go/no-go on the wake word's reliability.

**M1: Assistant role, overlay, push-to-talk, brain voice surface**
- VIS + session + stub recognizer. Settings button for the role, with the Settings fallback.
- Overlay with Listening/Thinking/Speaking states, over the lock screen.
- Clip STT via the brain, reply streaming, sentence TTS via the brain, Android TTS/STT fallbacks.
- Follow-up loop and end detection (closing phrases + 7 s silence). Barge-in if the spike said yes.
- Brain branch: `voice-assistant` surface + style, the `locked` flag, assistant voice profiles. Mock (`apps/web`
  mock / DemoBackend) accepts the new surface.
- Hand-off: `voice open_thread`, unlock, then the deep link.

**M2: Hands-free wake word**
- WakeService (microphone FGS, persistent low-priority notification "Listening for 'Aetheris'" with Pause for 1
  h/Stop).
- Pause rules, restart via the VIS, model in assets, Settings toggle and sensitivity slider.
- Optional "Train on my voice" (record 20 samples, verifier stored only on the phone).
- `scripts/wakeword` recipe, so the model can be rebuilt.

**M3: Phone actions**
- Device channel client with `phone`/`voice` caps.
- PhoneActions per the table, spoken confirmation, unlock rules, contact disambiguation.
- Phone permissions page. Brain `device` tool + prompt.

**M4: Polish, Play, release**
- Earcons, haptics, the orb animation, a quick settings tile, and a "fallback voice" indicator.
- Settings: an assistant voice picker (lists ElevenLabs voices from the brain), follow-up window, closing phrases.
- Play: data safety update (audio is sent to the owner's own server; not shared). Microphone FGS declaration + demo
  video. Permission declarations if `READ_CONTACTS`/`CALL_PHONE` need them. Release through the existing closed test
  track (`alpha`).
- `docs/assistant.md` user guide, protocol docs, README.

### M4 status (audited 2026-12-27)

Checked against the code. Paths are under `apps/android/app/src/` unless they start with `apps/` or `docs/`.

| M4 item | State | Where |
|---|---|---|
| Earcons | **Done** (2026-12-28). Chimes synthesized in code (two-note sine, soft attack, decay to silence; rising = listening, one note = heard, falling = closed), static `AudioTrack` on `USAGE_ASSISTANCE_SONIFICATION`; setting "Sounds" (default on). Synthesis is a pure function with unit tests. | `main/java/…/assistant/Earcons.kt`, `apps/android/shared/src/main/kotlin/…/core/assistant/EarconSynth.kt`, `apps/android/shared/src/test/kotlin/…/core/assistant/AssistantM4Test.kt` |
| Haptics | **Done** (2026-12-28). `EFFECT_TICK` on listening, `EFFECT_CLICK` on heard, `EFFECT_DOUBLE_CLICK` on closed; setting "Haptics" (default on); silent when the system's touch feedback is off. `VIBRATE` in the main manifest. | `main/java/…/assistant/Haptics.kt`, `Conversation.kt`, `main/AndroidManifest.xml` |
| Orb animation | **Done.** Ring follows the mic level while listening, breathes while thinking, glows while speaking. | `main/java/…/assistant/AssistUi.kt` (`Orb`) |
| Quick Settings tile | **Done** (2026-12-27). Phone tile "Aetheris": tap starts a voice turn (overlay or voice sheet, also over the lock screen); lit while hands-free is on (GitHub build); Play build: "Tap to talk", never lit; not paired / demo: opens the app (after unlock). State logic is a pure function with unit tests. | `main/java/…/assistant/VoiceTile.kt`, `main/AndroidManifest.xml` (`VoiceTileService`), `test/java/…/core/assistant/VoiceTileStateTest.kt` |
| "Fallback voice" indicator | **Done.** The brain's `fallback` flag (or the phone speaking itself) sets the sheet's note "Fallback voice". | `main/java/…/assistant/SpeechOut.kt` (`fallbackVoice`), `Conversation.kt` |
| Settings: assistant voice picker (ElevenLabs voices from the brain) | **App side done** (2026-12-28); **needs the brain's `GET /app/v1/voices` and the tts `voice` field.** Settings → Voice → Voice asks `GET /api/a/voices` (web proxy allowlist: `voices`, GET, `status` scope); on any failure it shows "Set on the server". A picked id is sent as `"voice"` in every `POST tts` body. Parsing unit-tested. Spec below. | `apps/android/shared/src/main/kotlin/…/core/assistant/Voices.kt`, `apps/android/shared/src/main/kotlin/…/net/Api.kt` (`voices`, `ttsProfile`), `main/java/…/ui/settings/AssistantSettings.kt` (`VoicePicker`), `main/java/…/assistant/SpeechOut.kt`, `apps/web/lib/backend.ts` |
| Settings: follow-up window | **Done** (2026-12-28). "Keep listening after it answers": 4 / 7 / 12 s (7 default); 5 s more after a question (`ASKED_EXTRA_MS`). Pure `followUpMs` with a unit test. | `main/java/…/ui/settings/AssistantSettings.kt` (`FollowUpChoice`), `main/java/…/assistant/Conversation.kt` (`FOLLOW_UPS`, `followUpMs`), `main/java/…/Prefs.kt` |
| Settings: closing phrases | **Done** (2026-12-28). The fixed list is `Closing.DEFAULTS`; Settings → Voice → Closing phrases adds your own (comma- or line-separated) and turns single defaults off; the matcher takes `Closing.effective(custom, off)`. Unit tests with custom phrases. | `apps/android/shared/src/main/kotlin/…/core/assistant/Closing.kt`, `main/java/…/ui/settings/AssistantSettings.kt` (`ClosingPhrases`), `apps/android/shared/src/test/kotlin/…/core/assistant/AssistantM4Test.kt` |
| Play: data safety update | **Open, owner-only** (Play Console). | — |
| Play: microphone FGS declaration + demo video | **Deferred** (decision below): the Play build has no wake word. | `play/AndroidManifest.xml`, `play/java/…/assistant/wake/WakeWord.kt` |
| Play: `READ_CONTACTS` / `CALL_PHONE` declarations | **Open, owner-only** if Play asks for them in review. SMS sending is GitHub-only (Play opens Messages pre-filled). | `github/java/…/assistant/actions/Sms.kt`, `play/…/Sms.kt` |
| Release through the closed test (`alpha`) | Ongoing: every `v*` tag goes to `alpha` (the Play build without hands-free). | CI |
| `docs/assistant.md`, protocol docs, README | **Done.** | `docs/assistant.md`, `docs/wakeword.md`, `docs/protocol.md` ("Voice assistant", "Surfaces", "Device channel"), `README.md` |

**Brain side still open: voices.** Spec for the backend (the phone already speaks it):

- `GET /app/v1/voices` (proxied as `GET /api/a/voices`, `status` scope) →
  `{"voices": [{"id": "JBFqnCBsd6RMkjVDRZzb", "name": "George", "provider": "elevenlabs"}, …], "current": "JBFqnCBsd6RMkjVDRZzb"}`.
  `id` is what the provider needs; `name` is shown; `provider` optional; `current` = the assistant profile's voice
  today. 404 or an empty list = no picker on the phone.
- `POST /app/v1/tts` accepts an optional `"voice": id` next to `text` and `profile`: speak this turn in that
  voice if it is one of the listed ones, else ignore it (never an error). The fallback chain is unchanged.

**Decision (2026-12-27): hands-free stays GitHub-build-only for now.** An always-on wake word needs a
`microphone` foreground service, and Google Play requires a foreground-service declaration for it in the Play
Console (with a demo video showing the feature and its notification), plus a data safety update. Until Ari wants
hands-free on Play, the Play build keeps `WakeWord.available = false` and its manifest removes `FOREGROUND_SERVICE`;
it gets push-to-talk, the power-button assistant and the Quick Settings tile ("Tap to talk"). Nothing about the
tile adds a permission to either build.

Draft Play declaration (for later; Play Console → App content → Foreground service permissions →
`FOREGROUND_SERVICE_MICROPHONE`):

> **Feature:** Hands-free "Aetheris". When the user switches on Settings → Voice → Hands-free, the app listens on
> the device for its name ("Aetheris") so the user can start the voice assistant without touching the phone, also
> with the screen off. Wake-word detection runs entirely on the device; no audio leaves the phone until the name is
> heard. A persistent notification ("Listening for 'Aetheris'") with Pause and Stop is shown the whole time, and the
> system microphone indicator is on.
> **Why a foreground service:** detection has to keep running while the app is in the background and the screen is
> off; the user starts it explicitly and can stop it at any time from the notification or Settings. It can't be
> deferred or interrupted (WorkManager/JobScheduler can't hold the microphone continuously).
> **Video:** turn on Hands-free in Settings → the notification appears → lock the phone → say "Aetheris" → the
> assistant opens and answers → Pause/Stop from the notification.

### On-phone acceptance (Ari)

- [ ] **Wake word, quiet room:** 20 tries saying "Aetheris" at a normal voice from 1–3 m: at least 18 open the
  assistant.
- [ ] **Wake word, casual speech:** 20 tries saying it mid-sentence in casual speech ("hey, Aetheris, what's…"): at
  least 18 open it.
- [ ] **No false wakes:** one evening (TV, talk, music) with hands-free on and the phone nearby: no wake without
  the name (check Settings → Voice → Share diagnostics log for "wake").
- [ ] **Tile added:** pull down Quick Settings → edit → drag "Aetheris" in.
- [ ] **Tile state:** with hands-free on it's lit ("Hands-free on"); switch hands-free off in Settings, reopen Quick
  Settings: it's dim ("Tap to talk").
- [ ] **Tile tap, unlocked and locked:** a tap closes the shade and opens the listening sheet; ask a status question
  and get a spoken answer. Same from the lock screen.
- [ ] **Tile on the Play build** (closed-test install): dim "Tap to talk", a tap talks; no hands-free switch in
  Settings.

**M5 (only if p50 > 4 s): streaming.** Streaming STT relay and streaming TTS endpoint.

## Offline and failure behaviour (what Ari hears)

| Failure | Behaviour |
|---|---|
| ElevenLabs down, out of quota, or bad key | The brain falls back to Kokoro/whisper (`fallback_local`). The overlay shows a small "fallback voice" badge, and Ari only hears a different voice. |
| Brain/VM or network unreachable (connect fails or no first token in 15 s) | Android TTS says: "I can't reach Aetheris right now." **Local intents still work:** an on-device grammar for timers, alarms, calls, open app, flashlight, media keys, navigation. Anything else: "I'll send it when I'm back online." The message is queued and sent when the connection returns. |
| STT fails everywhere | "Sorry, I didn't catch that," then it listens once more, then closes. |
| Brain turn running long (tools) | After 4 s, one short spoken filler ("On it."). After 25 s: "This is taking a while, I'll notify you," the session closes, and the reply arrives as a normal notification. |
| Phone locked + private request | "Unlock to hear that," with an unlock prompt. |

## Privacy

- The wake word runs entirely on the phone. No audio is stored or sent until the wake word, gesture or shortcut
  fires, apart from a 1 s pre-roll held in RAM.
- Audio goes only to Ari's own server, which forwards it to ElevenLabs when that provider is on. That's stated in
  Settings and in Play data safety.
- The persistent notification and the system mic indicator are always visible, and the wake word can be paused from
  the notification.
- The voice verifier samples stay on the phone.

## Costs (estimates)

- **Voice:** ≈ $0.01 per turn (ElevenLabs). 30 turns/day ≈ **$9/month**. Check that the ElevenLabs plan has the
  characters.
- **Brain:** a turn on `main` with its cached context is roughly $0.03–0.15. 30 turns/day ≈ **$30–130/month**, within
  the $500/month API cap but noticeable. Possible later saving: run short status questions on a cheaper model
  (that's the brain's own decision; not in scope).

## Risks

1. **Wake-word reliability** (biggest). Ari has accepted the battery cost, but a third-party always-on mic still
   costs more than the DSP path. If false wakes or missed wakes fail the test-plan gates, retrain or add the
   personal verifier before release. The power-button gesture always works in the meantime.
2. **Background start of the mic FGS** after a reboot or kill may be blocked despite the VIS exemption. Mitigation:
   a one-tap "resume listening" notification, and the gesture always works.
3. **Play policy:** mic FGS declaration, SMS restriction (handled with the `smsto:` intent), and the assistant role
   must be a core function (it is).
4. **Android 17 background-audio hardening** if we move to targetSdk 37. Stay on 36 for now.
5. **Licences:** we ship only self-trained wake weights + Apache-2.0 components. Every dataset and model is recorded
   in `scripts/wakeword/README.md`. No Porcupine.
6. **Brain latency on `main`:** if replies are slow because main is busy (a long worker digest), the voice turn
   queues behind it. Check how main serialises turns, and make voice turns interrupt or run ahead if needed (brain
   change).
7. **Android Auto / headsets:** Android Auto's assistant is Google-only (out of scope). BT headset mic + output
   work through `AudioManager` routing (cheap; in M1). The headset button's long-press triggers the assist intent
   (we test it, but don't promise it).

## Test plan (on Ari's phone)

- **Role:** Aetheris is selectable in Default apps → Digital assistant. Holding power opens it, unlocked and locked.
  Swapping back to Google works.
- **Lock screen:** a status question works while locked. "Read my messages" and "text Sam" ask for unlock.
- **Conversation:**
  - "What's Lapboard doing?" gets a 1–3 sentence spoken answer.
  - A follow-up without the wake word works.
  - "That's all" closes it. Silence closes it after 7 s.
  - "Start a new project for X" makes it speak, ask for unlock, and open the app on the project thread.
- **Wake word:**
  - 20 tries each at 1 m, 3 m and in a pocket: **≥ 90% detected at 1–3 m**.
  - An 8 h TV/podcast run: **≤ 1 false wake**.
  - Overnight battery cost with the screen off: record it and report it to Ari. It's not a gate, because he
    accepted the cost.
  - Survives a reboot (or shows the resume notification).
- **Actions:** a timer, an alarm, an "open Spotify", play/pause, navigate home and the flashlight each work without
  a confirmation step. A call and a text ask "yes?" and do nothing on "no" or silence. Ambiguous contact names get
  a question.
- **Failure:** with ElevenLabs disabled (bad key), the Kokoro voice and the badge show up. In airplane mode, local
  timers still work and other requests get the offline line. With the brain stopped, the fallback message plays and
  the request is queued.
- **Latency:** log timings per stage. Over 20 turns, p50 end-of-speech → first audio ≤ 4 s.
- **Automated:**
  - unit tests for the sentence chunker, closing-phrase matcher, confirmation rules, local intent grammar and VAD
    endpointing
  - brain tests for the surface, `locked`, device actions and voice profiles
  - the existing test that every phone send path is tagged covers the new surface

## Repo rules (for the builder)

- App code goes in `~/Projects/aetheris-app`. The brain changes go on a branch in `~/Projects/aetheris-app-backend`;
  **never edit `~/aetheris-src`**. Hand the branch to the aetheris thread to merge and deploy (`tell_owner`).
- Stage exact files only, and never `git add apps/android` while sub-agents edit the tree.
- Releases: a `v*` tag triggers CI, which uploads to the Play `alpha` track. `PLAY_SKIP=true` skips the upload.
- Licence header on every new file: `SPDX-License-Identifier: AGPL-3.0-or-later`.

## Ari's answers (2026-12-22, relayed by Aetheris)

1. **Phone:** Pixel 11 Pro XL, "Android 27". The real build gets verified over adb in M0. Ari enables wireless
   debugging later (he's away from his laptop), so **M0 waits for adb access**. Until then the builder can start M1
   code on emulators: role, overlay, brain surface.
2. **Wake word:** on all day is approved. The permanent notification and the battery cost are fine. The spike's
   battery number is now informational, not a gate. The gates that remain are detection rate, false wakes and
   surviving a reboot.
3. **Confirmation:** approved as written. Timers, music, apps and navigation have no confirmation step; calls and
   texts read back, wait for "yes" and need the phone unlocked.
4. **Voice:** not chosen yet. The default is **George** (see decision 5). Aetheris will relay Ari's choice, and it's
   a config change.
5. **Launcher:** the Aetheris app owns the assistant and the wake word. The launcher only has a shortcut into the
   same conversation (decision 10).

There are no open questions. The build starts on Ari's go.
