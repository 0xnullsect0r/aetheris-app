# Aetheris for Android

The phone client for a self-hosted Aetheris instance: chat with Aetheris and every project
thread, with live Claude-Code-style turn activity. Kotlin, Jetpack Compose, Material 3; dark only,
in the shared design system (square corners, hairline borders, IBM Plex Sans and Mono, Aetheris
blue `#4AA8F5` / `#8DCBFA`).

The app speaks the contract in [`docs/protocol.md`](../../docs/protocol.md): the web server's
`/api/instance`, `/api/device/pair`, `/api/device/me`, `/api/settings` and the forwarded
`/api/a/…` routes, with the device token as a Bearer header.

## Build

Needs JDK 17 and the Android SDK (platform 36). Put `sdk.dir=…` in `local.properties`
(gitignored).

```sh
./gradlew :app:assembleGithubDebug :app:testGithubDebugUnitTest :app:assemblePlayRelease
```

| Variant | Output |
| --- | --- |
| `githubDebug` | `app/build/outputs/apk/github/debug/app-github-debug.apk` |
| `githubRelease` | `app/build/outputs/apk/github/release/app-github-release.apk` (the GitHub APK) |
| `playRelease` | `./gradlew :app:bundlePlayRelease` → `app/build/outputs/bundle/playRelease/app-play-release.aab` |

Release builds are shrunk and obfuscated with R8; the mapping is in
`app/build/outputs/mapping/<variant>Release/mapping.txt`.

## Flavours

`store` dimension, same applicationId (`dev.nullsect0r.aetheris`) and key, so a phone can move
between them without reinstalling.

| | `github` | `play` |
| --- | --- | --- |
| `BuildConfig.STORE` | `"github"` | `"play"` |
| Updates | in-app self-updater: checks the latest GitHub release on open and in Settings → About, downloads the APK, checks its SHA-256 against the release's SHA256SUMS and installs it through Android's installer (`update/Updater.kt`; holds REQUEST_INSTALL_PACKAGES) | Google Play (no self-updater, no install permission) |
| Hands-free wake word | yes (microphone foreground service) | no (needs a Play declaration first) |
| Texts by voice | sent directly after a spoken yes (SMS permission) | Messages opens pre-filled |
| Native code | arm64-v8a and x86_64 only (ONNX Runtime) | split per device by Play |

## Version and signing (environment)

| Variable | Use |
| --- | --- |
| `AETHERIS_VERSION` | versionName (default `0.1.0`), e.g. `1.2.3` from the tag `v1.2.3` |
| `AETHERIS_VERSION_CODE` | versionCode (default `1`), e.g. `10203` |
| `ANDROID_KEYSTORE_FILE` | path to the release keystore; without it release builds use the debug key |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_KEY_ALIAS` | key alias |
| `ANDROID_KEY_PASSWORD` | key password |

A debug-signed release installs, but can't update a release-signed install, and Play rejects it.

## Layout

| Path | What |
| --- | --- |
| `core/` | Pure Kotlin, unit-tested: events (`Events.kt`), the event → chat reducer (`Timeline.kt`: turns, tool call/result pairing, sub-agent nesting, live deltas, optimistic sends), the SSE line parser and backoff (`Sse.kt`), URL and pairing-link rules (`Instance.kt`), a compact Markdown reader (`Markdown.kt`), relative times and the spinner words (`Format.kt`) |
| `net/` | OkHttp API client, kotlinx.serialization models, the stream (`Stream.kt`: Last-Event-ID resume, reconnect with backoff, the background drain) |
| `data/Repo.kt` | Single source of truth: thread list, an in-memory cache of the 8 most recent threads, the live stream while the app is in front, settings |
| `notify/` | Notification channels (questions, messages) and the 15-minute WorkManager check while the app is in the background |
| `assistant/` | The voice assistant ([docs/assistant.md](../../docs/assistant.md)): `AetherisVoiceService` / `AssistSession` (the assistant role and its overlay), `AssistActivity`, `Conversation` (the turn loop), `Mic` + `core/assistant/Endpointer`, `SpeechOut` (sentence voice and the typed-out reply), `actions/` (device channel, phone actions), `AssistantHealth`, `AssistLog` |
| `assistant/wake/` (github flavour) | Hands-free "Aetheris": `WakeService` (microphone foreground service), `OpenWakeWord` (the openWakeWord streaming port, ONNX Runtime); models in `src/github/assets/wake/` ([docs/wakeword.md](../../docs/wakeword.md)) |
| `voice/` | Voice replies (`POST /api/a/tts`) and dictation (`SpeechRecognizer`) |
| `ui/` | Setup (instance → pair by code, QR or `aetheris://pair` link), threads, chat, settings; `ui/theme` holds the tokens, icons and components |

## Demo mode

Setup → **Try the demo** runs the app with no instance: `demo/DemoBackend.kt` answers the whole
API in-process (it implements `net/Backend`, like `Api`) with scripted data ported from
`apps/web/scripts/mock-backend.mjs`: the main thread and three projects (idle, exited,
paused) with history and a pending question; every message gets a scripted turn
(`demo/DemoScript.kt`: streamed thinking, three tool calls including a Bash with output, the
streamed reply), except that a message containing `#silent` is never answered, `#stall` starts
a turn that goes quiet after one tool call, and `#noreply` ends a turn without a reply (to show the
receipts and the "No reply yet" nudge, docs/protocol.md); controls post notices; answering works;
settings stay on the phone. It opens no
socket (checked in airplane mode) and schedules no background check. A bar on every screen says
"Demo — not connected to an instance" with **Exit demo**, which returns to setup and forgets the
demo's state. For Google Play review, the demo is the app-access path (`store/listing.md`).

## Wear OS (`:wear`) and `:shared`

`:shared` is plain Kotlin used by both apps: the protocol models and API client (`net/`), the
event → chat reducer, SSE reader and Markdown reader (`core/`).

`:wear` is the watch app (Wear Compose Material 3, minSdk 30, standalone: it talks to the instance
over the watch's own network). Same applicationId as the phone (`dev.nullsect0r.aetheris`), one
Play listing. Screens: home (open questions first, Aetheris, projects without archived ones),
a conversation (last messages as plain text, a calm "Pondering… 12 s" line while a turn runs, a
mic edge button for voice, quick replies), a question (options as buttons, or voice). A tile shows
running agents and waiting questions.

- **Setup**: the phone's Settings → Set up watch (Play build) pairs a new device "<phone> watch"
  (`POST /api/device/pair-code`, then the normal `/api/device/pair`) and sends the instance and
  its token to the watch over the Wearable Data Layer (`/aetheris/pair`). The watch keeps the
  token Keystore-encrypted. Debug watch builds also take `adb shell am broadcast -n
  dev.nullsect0r.aetheris/dev.nullsect0r.aetheris.wear.DebugPairReceiver --es url … --es token … --es name …`.
- **Version codes**: watch = 100000000 + the phone's `AETHERIS_VERSION_CODE` (phone 10203 →
  watch 100010203), so both stay unique in the listing and grow together.
- **Build**: `./gradlew :wear:assembleDebug :wear:testDebugUnitTest :wear:bundleRelease`
  → `wear/build/outputs/bundle/release/wear-release.aab` (APK: `:wear:assembleRelease` →
  `wear/build/outputs/apk/release/wear-release.apk`). Signed from the same `ANDROID_*` env as the phone.
- **Pair with a code** (on the watch, when the phone can't hand over: a Play phone app and a
  sideloaded watch app have different signing keys, so the Data Layer won't join them): the
  instance address, then an 8-character code from the website (Settings → Phones → Pair a phone)
  or from the phone app (Settings → Pairing code for another device, `POST /api/device/pair-code`).
- Watch screens: home with a summary ("2 agents working · 1 question") and state dots; a
  conversation with sender labels and times, long messages folded (tap to read all), image
  thumbnails (tap for full screen), a worker's running turn as "Pondering… 12 s" plus its current
  step, finished turns as "Worked 2 min · 5 steps"; dictation (one tap → speech, then a confirm
  screen, or straight away with Settings → Send dictation immediately); quick replies that put an
  open question's options first (editable on the watch); a full-screen question with "Open on
  phone" (`aetheris://open?thread=…`, which the phone app handles). Tile: counts and the newest
  question (tap opens it), refreshed when the app sees the numbers change and every 15 minutes.
  Complication: waiting questions (SHORT_TEXT) or the summary (LONG_TEXT).
- Phone notifications carry **Answer** (a question's options as choices) and **Reply** (quick
  replies) actions, so they can be answered from the watch's bridged notifications too.
- **Offline cache** (`WearCache`): the last thread list and each opened thread's newest 80 events
  as JSON in no-backup storage (the token stays Keystore-sealed in preferences); shown at once, with
  "Offline · Updated 2 min ago" (`core/Freshness.kt`) until the network answers. Cleared on unpair.
- **Conversation**: the crown (or a swipe) at the top loads older pages; "↓ Latest"; long-press a
  message → Read aloud (`WearSpeech`, the watch's TTS) or Reply to this (`core/Quotes.kt`: quotes
  its first line); tap a finished turn → its steps (`WearModel.steps`, summaries only). Projects on
  home show the running step from `worker.activity`; long-press → Pause / Resume / Interrupt with an
  `AlertDialog` confirm. Ambient (`Ambient.kt`, `AmbientLifecycleObserver`): a black, text-only,
  once-a-minute layer over the app, which stays composed underneath.
- **The watch's own notifications** (`Notifications.kt`, Settings → Notifications, default on): its
  own UnifiedPush endpoint when a distributor is installed on the watch (`PUT /api/device/push` with
  the watch's token), else `WatchCheckWorker` every 15 minutes (network, battery not low; new
  questions only). Never twice: one key per thing (`core/Notify.kt`: `q:<qid>`, `ev:<event id>`);
  the phone puts it in each notification's Wear bridge tag and dismissal id; the watch excludes the
  bridge tags of what it showed itself (`BridgingManager`), and stays quiet while a phone that
  announced the same instance (Data Layer item `/aetheris/phone`, Play builds) is connected.
  Debug builds: `adb shell am broadcast -n dev.nullsect0r.aetheris/dev.nullsect0r.aetheris.wear.DebugNotifyReceiver --es kind question --es qid q1 --es body …`.
- **Ask Aetheris tile** (`AskTile.kt`): one mic → `DictationActivity` → the main conversation.
  Complication: SHORT_TEXT and LONG_TEXT.

## Phone extras

- **Message menu** (long-press): Copy text, Share, Read aloud (`voice/ReadAloud`: the instance's
  voice when voice replies are on, else the phone's TTS), Reply with quote, Select text. Code
  blocks keep their copy button.
- **Search** (top bar): filters the loaded messages (`core/Search.kt`, case- and accent-blind),
  excerpts with matches marked; tapping one shows it in the thread, still marked. **Jump to thread**
  (thread list and chat menus): `QuickSwitch.filter`.
- **Widget** (Glance, `widget/`): open questions, the newest one (tap → its thread) and who's
  working; small, tall and wide layouts. Settings → Home-screen widget → Add to home screen.
- Haptic on send, a scroll-to-newest button with the count that arrived meanwhile, drafts per
  thread kept across restarts (`Prefs.draft`), proper Markdown tables (column widths from content,
  aligned rows, numbers right-aligned).

## Images, archive and notifications

- **Images** (docs/protocol.md "Images"): the composer's attach button opens the photo picker (up to
  8); images shared into the app ask for a thread first. Each is uploaded at once (`POST
  attachments`; HEIC and anything over 10 MB re-encoded to JPEG first) and sent as `attachments`.
  Message and tool-result images show inline; tap for the viewer (swipe, pinch or double-tap zoom,
  Save to Pictures/Aetheris, Share). `data/Images.kt` fetches through the Backend with the device
  token, caches originals on disk by id and decoded bitmaps in memory.
- **Archive**: archived projects leave the thread list for an "Archived (N)" section; a project's
  menu has Archive (confirmed) and Restore.
- **Notifications** (docs/push.md), Settings → Notifications:
  - **Push**: UnifiedPush (`org.unifiedpush.android:connector`, which makes the WebPush keys and
    decrypts). With one distributor installed (ntfy) it registers at once; with several, the owner
    picks; with none, a link to ntfy. The endpoint and keys go to `PUT /api/device/push`;
    `notify/AetherisPushService` shows each payload on its channel (Worker questions, Messages,
    Milestones), grouped by thread, the event id as notification id, never for the thread on screen.
  - **Keep a live connection**: `notify/LiveService`, a `remoteMessaging` foreground service that
    keeps the event stream open and notifies with `PushRules.classify` (a port of
    `apps/web/lib/push.ts`); started again after a reboot.
  - Neither on: the 15-minute WorkManager check.

## App icons

Settings → App icon switches the launcher icon between **Aetheris** (default: the mark in blue on
ink) and **Line** (the mark as white outlines on a transparent background, in the style and
proportions of the Arcticons icon pack).
Each is an `<activity-alias>` of `MainActivity` (`.LauncherDefault`, `.LauncherLine`) with the
MAIN/LAUNCHER filter; `ui/AppIcons.kt` enables the chosen one first, then disables the other
(`PackageManager.setComponentEnabledSetting`, `DONT_KILL_APP`), so there is never no launcher
entry. The switch is applied when the app goes to the background, not while it is open: Android
closes a task whose launcher alias is disabled, so switching in front would close the app (about
ten seconds later, when the delayed package change lands). `MainActivity` itself keeps the pairing-link filter
and no launcher entry; notifications open it by class, so they work with either icon. Both adaptive
icons have a `<monochrome>` layer for Android 13+ themed icons.

The Line icon is generated by `scripts/gen-line-icon.py` (repository root) from nullsector-brand
`logos/aetheris/mark.svg`: Arcticons proportions (48-unit grid, glyph edge on 4–44, round strokes
of 1.15 units, measured against Arcticons icons on a real home screen), white on a fully
transparent background. It is a plain (non-adaptive) vector, `res/drawable/ic_launcher_line_legacy.xml`,
on purpose: launchers mask adaptive icons and fill a transparent background (a black disc), while
a plain icon is drawn bare, full size, like an icon pack's glyph. That suits launchers with an icon
pack (Lawnchair, Nova…: `store/screenshots/icons-line-lawnchair-arcticons-dock.png`); Pixel Launcher
puts plain icons on a white disc (`icons-line-pixel-launcher.png`), so there the default Aetheris
icon, with its monochrome layer for themed icons, is the one to use.

### Contributing to Arcticons

`store/arcticons/aetheris.svg` is the icon in Arcticons' own format (48 × 48, `stroke:#fff`,
round caps and joins, default 1-unit stroke, no fills) and `store/arcticons/appfilter.xml` has the
appfilter lines, one per alias:

```xml
<item component="ComponentInfo{dev.nullsect0r.aetheris/dev.nullsect0r.aetheris.LauncherDefault}" drawable="aetheris" />
<item component="ComponentInfo{dev.nullsect0r.aetheris/dev.nullsect0r.aetheris.LauncherLine}" drawable="aetheris" />
```

To contribute: copy the SVG to `newicons/aetheris.svg` in the Arcticons repository, add the lines
to `newicons/appfilter.xml`, and open a pull request there (their CONTRIBUTING guide has the
details). The alias names are part of that contract: don't rename them.

## Trying it without a backend

Run the web app with the mock backend (`apps/web/scripts/mock-backend.mjs`), sign in, make a
pairing code in Settings → Devices, then on an emulator:

```sh
adb reverse tcp:3000 tcp:3000
adb shell am start -a android.intent.action.VIEW -d "'aetheris://pair?server=http%3A%2F%2Flocalhost%3A3000&code=ABCD2345'"
```

## License

Aetheris is free software under the GNU Affero General Public License v3 (AGPL-3.0-or-later). IBM
Plex is under the SIL Open Font License (`app/src/main/assets/licenses/IBMPlex-OFL.txt`).
