# The voice assistant and hands-free "Aetheris"

Aetheris can be Android's digital assistant: hold the power button (or swipe up from a bottom corner), or just say
"Aetheris", and talk to the same Aetheris you chat with in the app, in thread `main`. It answers in a voice, can set
timers, play music, open apps and navigate, and calls or texts after you confirm by voice. It works on the lock
screen. Design and the reasoning behind it: [PLAN-ASSISTANT.md](PLAN-ASSISTANT.md) (with the M0 spike results).

Code: `apps/android/app/src/main/java/dev/nullsect0r/aetheris/assistant/` (and the wake word in the `github` flavour,
`src/github/java/…/assistant/wake/`); pure logic in `apps/android/shared/src/main/kotlin/…/core/assistant/` with unit
tests in `app/src/test/…/core/assistant/AssistantLogicTest.kt`. Protocol: [protocol.md](protocol.md) ("Voice
assistant", "Surfaces", "Device channel").

## Turning it on

**Settings → Voice → Make Aetheris your assistant.** Android doesn't let apps ask for the assistant role directly,
so the button opens Android's own picker (Default apps → Digital assistant app). Then grant the microphone. For phone
actions, switch on **Phone actions** for the phone on the website (**Settings → Devices**), and the permissions under
**Settings → Voice → Phone permissions**. Step by step: [SETUP.md](SETUP.md#4-the-voice-assistant-and-hands-free-aetheris).

## How a conversation goes

1. **Opening.** Holding power, the assist gesture, the launcher shortcut "Talk to Aetheris", the Quick Settings
   tile "Aetheris" (`VoiceTile.kt`; lit while hands-free is on) or the wake word open the overlay (`AssistSession`, a `VoiceInteractionSession`, shown over the lock screen too). If Android isn't
   running the assistant service, the same sheet opens in `AssistActivity` instead.
2. **Listening** (`Mic`, `Endpointer`). 16 kHz from the `VOICE_RECOGNITION` microphone; an energy endpointer
   measures the room, starts when speech is 9 dB above it, keeps going while it's 6 dB above (so soft word endings
   don't count as the end), and ends after a pause: 1.3 s by default (**Settings → Voice → Pause before it
   answers**: 0.9, 1.3 or 2 s). A request can be up to 30 s.
3. **Speech to text** on the brain: `POST /api/a/stt?profile=assistant` (ElevenLabs Scribe by default, local
   whisper as the fallback, also when Scribe returns nothing for clear speech).
4. **The turn.** The text goes to `main` with surface `voice-assistant` and whether the phone is locked; the brain
   answers in 1-3 spoken sentences, and doesn't read private things aloud on a locked phone. A spoken turn runs in
   main's own side session, so it never waits behind a long turn or a compaction.
5. **What it's doing.** A small line at the bottom of the sheet says it in plain words while the brain works
   ("Thinking", "Running a command", "Checking the server", "Searching the web", "Still working…" after 8 s of
   nothing), from the turn's tool-call events (`core/assistant/Doing.kt`).
6. **The reply** (`SpeechOut`). Sentences are spoken as they stream in (`SpeechChunker`), each fetched from
   `POST /api/a/tts {"profile": "assistant"}` while the one before plays; the phone's own text-to-speech takes over if
   the brain can't speak. **The text types out as it is spoken**: each sentence is revealed while its audio plays,
   by playback position for the brain's voice and by the phone voice's word callbacks otherwise, a whole word at a
   time (`core/assistant/Reveal.kt`). Nothing shows before the voice starts, and the text stops where the voice
   stops (talking over it, closing).
7. **Follow-up.** After the reply it listens again for 7 s (**Settings → Voice → Keep listening after it answers**:
   4, 7 or 12 s), 5 s longer with the listening chime if the reply ended with a question, using the room level it measured before (right after the reply the room still echoes). Silence,
   "that's all" / "thanks" / "never mind" / "stop" / "goodbye", the brain's `voice end`, or a tap outside the sheet
   (not in its first 1.5 s) close it. The closing phrases are **Settings → Voice → Closing phrases**: the built-in
   ones (each can be turned off) plus your own, comma- or line-separated (`core/assistant/Closing.kt`). "Open in app" (or the brain's `voice open_thread`) unlocks if needed and opens
   the thread.

**Cues and settings** (Settings → Voice, `ui/settings/AssistantSettings.kt`):

- **Sounds** (on by default): chimes synthesized on the phone (`core/assistant/EarconSynth.kt`, played by
  `assistant/Earcons.kt` on the sonification usage): rising when it starts listening, one soft note when it heard
  you, falling when it closes.
- **Haptics** (on by default): a tick, a click and a double click at the same moments (`assistant/Haptics.kt`);
  nothing when the phone's touch feedback is off.
- **Pause before it answers**, **Keep listening after it answers** and **Closing phrases** (above).
- **Voice**: when the brain lists voices (`GET /api/a/voices`), pick one; the phone sends it as `"voice"` in each
  `POST tts`. Until then it reads "Set on the server".

Failures stay on the sheet with the reason and **Try again** (speech recognition failed, couldn't send it…). A turn
with no reply for 25 s says it will notify you, and the reply arrives as a normal notification.

## Phone actions and confirmation

The brain asks the phone through the device channel (`GET /api/device/channel?caps=phone,voice,open_url`, open while
a conversation runs; the phone needs the **phone** scope, granted per device on the website). `actions/PhoneActions.kt`:

| Action | How | Confirmation |
|---|---|---|
| timer, alarm | the clock app (`AlarmClock` intents, skip UI) | none (deleting an alarm: spoken yes) |
| media | media keys, or "play X" by search intent | none |
| open_app | launcher apps by fuzzy name | none |
| navigate | `google.navigation:` / `geo:` | none |
| flashlight, volume, Do Not Disturb, settings panels | Android APIs | none |
| call | `ACTION_CALL` (needs the call permission, else the dialer) | read back, spoken "yes" (or Yes), unlocked phone |
| text | direct SMS on the GitHub build (permission), Messages pre-filled otherwise | read back, spoken "yes", unlocked phone |
| contacts | lookup by name; several matches go back to the brain to ask which | none |

Unclear answers or silence count as no. Unlocking (`UnlockActivity`, the system PIN pad) is asked only when needed.

## Hands-free "Aetheris" (GitHub build)

`WakeService` is a microphone foreground service running an [openWakeWord](https://github.com/dscripka/openWakeWord)
model on the phone: its melspectrogram and embedding models plus our own "Aetheris" head (`assets/wake/`), in ONNX
Runtime. Every 80 ms of audio is scored; a hit needs two chunks in a row over the threshold (0.6 by default,
`Prefs.wakeThreshold`). **Nothing leaves the phone until it hears its name.** How the model is made and how to train
your own: [wakeword.md](wakeword.md).

- **On a hit** it keeps the microphone until the voice session starts listening (up to 2.7 s) and hands it what it
  heard, starting 240 ms before the hit (the hit lands up to a quarter of a second into the next word), so "Aetheris,
  set a timer for five minutes" in one breath isn't cut. Any end of the name that speech-to-text writes at the front
  ("theris, set a timer") is taken off (`WakeName`). It asks the assistant service
  for the overlay; if Android isn't running that service, it opens Aetheris's own voice screen through a full-screen
  notification (Android opens it straight over the lock screen; "Tap to talk" otherwise).
- **It pauses** while a voice session runs, during calls, while the Aetheris app itself is open or another app is recording (dictating
  mustn't wake it), and for an hour from its notification (**Pause 1 h**; **Turn off** switches it off). After a pause
  it forgets what it heard, so the last word can't wake it again.
- **Starting.** On by default once paired; Android 15+ only allows an always-on microphone to start while the app is
  visible, so it starts when the app opens, when the overlay shows and after pairing, and after a restart or an
  update it asks with a notification **Tap to turn hands-free back on**.
- **Safety net.** If loading or running the model ever crashes the app (a native crash no code can catch), the next
  start turns hands-free off with a notification instead of crash-looping.
- **Seeing it work.** **Settings → Voice** shows a live line ("score max 0.12, mic −52 dB") and logcat tag
  `AetherisWake` logs it every 0.5 s with every pause and resume. Hits and near misses (score ≥ 0.15) are kept as 3 s
  clips on the phone (200 at most; **Share wake-word clips** sends them as a zip) for training on your voice.

Battery: about 3 ms of CPU per 80 ms on a fast core; in the background Android runs it on the efficiency cores.

## The brain side

Brain repository: [github.com/0xnullsect0r/aetheris](https://github.com/0xnullsect0r/aetheris). It adds the
`voice-assistant` surface and its spoken style, the `locked` flag in the `where:` line, the `device` tool's `phone`
and `voice` actions, the assistant voice profile and the voice side session. Runtime settings (the brain's `voice`
tool, or `voice.assistant.*` in its config):

| Setting | Default | |
|---|---|---|
| `assistant.tts_provider` | `elevenlabs` | `kokoro` for local speech |
| `assistant.voice_id` | ElevenLabs "George" | any ElevenLabs voice id |
| `assistant.model` | `eleven_flash_v2_5` | |
| `assistant.kokoro_voice` | `bm_george` | the local fallback voice |
| `assistant.stt_provider` | `elevenlabs` | `faster-whisper` for local recognition |
| `assistant.local_stt_model` | `base.en` | the local recogniser (1.4 s for a 4 s clip on 4 vCPUs) |
| `assistant.pronounce`, `assistant.kokoro_pronounce` | `Aetheris=uh-THEER-iss`, `Aetheris=Utheeris` | how the name is said |

A provider that refuses (bad key, quota, disabled account) is skipped for 10 minutes. Every assistant speech call is
logged on the brain with its engine, length and time.

## Diagnostics

- **Settings → Voice → Share diagnostics log**: the assistant's own log on the phone (every listen with its
  endpointer result, timings, errors, the assistant-service state) and any app crashes.
- logcat tags `AetherisAssist` and `AetherisWake`.
- Common problems and fixes: [troubleshooting.md](troubleshooting.md).
