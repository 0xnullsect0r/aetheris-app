# Setting up Aetheris from zero

Everything you need to run your own Aetheris: the server (the orchestrator, called "the brain", and this web app),
the Android app built from source, the watch, and the release pipeline. Nothing here depends on anyone else's
instance or account.

- [1. The server](#1-the-server)
- [2. The Android app: build it](#2-the-android-app-build-it)
- [3. Install it and pair it](#3-install-it-and-pair-it)
- [4. The voice assistant and hands-free "Aetheris"](#4-the-voice-assistant-and-hands-free-aetheris)
- [5. The web app (development)](#5-the-web-app-development)
- [6. Releases: GitHub APK, Docker images, Google Play closed test](#6-releases)
- [7. The watch](#7-the-watch)

## 1. The server

Follow the README's [Run your own](../README.md#run-your-own): one compose file runs the brain
([github.com/0xnullsect0r/aetheris](https://github.com/0xnullsect0r/aetheris)), the web app and an updater. In short:

1. Copy `docker-compose.yml` and `.env.example` (as `.env`) from the latest release, and the brain's
   `config.example.yaml` to `config/config.yaml`.
2. In `.env`, set `PUBLIC_URL` (your HTTPS address) and generate `SECRET_KEY`, `AETHERIS_APP_TOKEN` and
   `AETHERIS_API_TOKEN` with `openssl rand -hex 32` each. Add `ANTHROPIC_API_KEY` and, for the coding workers,
   `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`). Never commit `.env`.
3. `docker compose up -d`, put an HTTPS reverse proxy in front (turn response buffering off for `/api/a/stream`
   and `/api/device/channel`: they're Server-Sent Events).
4. Open `PUBLIC_URL`, create the owner on `/setup` (before the proxy is public, or set `SETUP_TOKEN`).

The updater checks GHCR every `UPDATE_INTERVAL` seconds (300) and recreates `aetheris` or `web` when its image
changed. It then waits up to `UPDATE_HEALTH_TIMEOUT` seconds (180) for the new container to be healthy (the web
image's `HEALTHCHECK` on `/api/health`; the orchestrator image has none, so it must stay running without a restart
for 30 s). If it isn't, the updater rolls back to the previous image and skips that release until a newer one is
published; the old image is removed only after the new one is healthy. See
[troubleshooting.md](troubleshooting.md#an-update-was-rolled-back).

Optional on the brain: voice (`AETHERIS_VOICE`, `ELEVENLABS_API_KEY`; without ElevenLabs it falls back to local
Kokoro speech and faster-whisper recognition). The voice assistant's voice and recogniser are runtime settings on the
brain (`voice.assistant.*`, see [assistant.md](assistant.md#the-brain-side)).

## 2. The Android app: build it

Requirements: **JDK 17**, the **Android SDK** with platform 36 and build-tools, a few GB of disk. Linux, macOS or
Windows.

```sh
git clone https://github.com/0xnullsect0r/aetheris-app && cd aetheris-app/apps/android
echo "sdk.dir=$HOME/Android/Sdk" > local.properties     # where your SDK is (gitignored)
./gradlew :app:assembleGithubDebug                         # app/build/outputs/apk/github/debug/app-github-debug.apk
./gradlew :app:testGithubDebugUnitTest :wear:testDebugUnitTest   # the unit tests
```

There are two flavours with the same application id (`dev.nullsect0r.aetheris`): **github** (the APK on GitHub
releases; it has the hands-free wake word and direct SMS) and **play** (Google Play: no always-on microphone service,
texts open Messages pre-filled). Details: [apps/android/README.md](../apps/android/README.md).

The wake-word models are in the repository (`apps/android/app/src/github/assets/wake/`): nothing to download. To make
your own model, see [wakeword.md](wakeword.md).

### Signing a release build

Without a keystore, release builds are signed with the debug key: they install, but can't update an app signed with
another key, and Google Play rejects them. To sign your own:

```sh
keytool -genkeypair -v -keystore ~/aetheris-release.jks -alias aetheris -keyalg RSA -keysize 4096 -validity 10000
export ANDROID_KEYSTORE_FILE=~/aetheris-release.jks
export ANDROID_KEYSTORE_PASSWORD='…' ANDROID_KEY_ALIAS=aetheris ANDROID_KEY_PASSWORD='…'
export AETHERIS_VERSION=1.0.0 AETHERIS_VERSION_CODE=10000        # optional: versionName / versionCode
./gradlew :app:assembleGithubRelease :app:bundlePlayRelease
```

Keep the keystore and its passwords in a password manager, never in the repository: losing them means you can never
update the installed app again. Release builds are minified by R8; the ONNX Runtime classes the wake word needs are
kept by `app/proguard-rules.pro` (without that rule every release build crashed as soon as hands-free listened).
**Always test a release build**, not only debug builds.

## 3. Install it and pair it

**From a release:** download [`Aetheris.apk`](https://github.com/0xnullsect0r/aetheris-app/releases/latest/download/Aetheris.apk) (always the newest; each release also has `Aetheris-<version>.apk`) from the GitHub releases page and open it on the phone
(allow "install unknown apps" for your browser or file manager). A later APK installs over it and keeps your data.

**With adb**, cable or wireless:

```sh
adb install -r app/build/outputs/apk/github/debug/app-github-debug.apk      # cable, USB debugging on
# Wireless (Android 11+): Settings → Developer options → Wireless debugging → Pair device with pairing code
adb pair <phone-ip>:<pairing-port>          # enter the 6-digit code
adb connect <phone-ip>:<port>               # the port on the Wireless debugging screen (it changes when toggled)
adb install -r Aetheris-<version>.apk
```

A debug-signed APK can't replace a release-signed one (and the other way round): uninstall first, which forgets the
pairing.

**Pairing:** on the website, **Settings → Phones → Pair a phone** shows a code and a QR (`aetheris://pair?…`). Scan
it with the app (or type the instance address and the code). The phone gets its own revocable token, stored encrypted
with an Android Keystore key. **Settings → Devices** on the website lists it; there you also grant it the
**Phone actions** scope if the assistant should set timers, call or text (passkey or password needed).

## 4. The voice assistant and hands-free "Aetheris"

How it works: [assistant.md](assistant.md). To turn it on:

1. App: **Settings → Voice → Make Aetheris your assistant** (or Android Settings → Apps → Default apps → Digital
   assistant app → Aetheris). Holding the power button (or swiping up from a bottom corner) then opens it, also on
   the lock screen.
2. Allow the microphone when asked.
3. Hands-free (GitHub build): on by default once paired (**Settings → Voice → Hands-free: say "Aetheris"**); a quiet
   "Listening for 'Aetheris'" notification shows while it runs. Open the app once after installing or updating:
   Android only lets an app start an always-on microphone while it's on screen (see
   [troubleshooting.md](troubleshooting.md#hands-free-doesnt-start-after-a-restart-or-an-update)).
4. Optional, **Settings → Voice → Phone permissions**: contacts (call and text by name), calls (dial directly),
   texts (send directly, GitHub build), Do Not Disturb.

## 5. The web app (development)

```sh
cd apps/web && pnpm install
pnpm mock                                   # a stand-in brain on :8787 (scripted turns, voice turns, device requests)
SECRET_KEY=$(openssl rand -hex 32) AETHERIS_API_URL=http://127.0.0.1:8787 AETHERIS_APP_TOKEN=dev-token \
  COOKIE_SECURE=false pnpm dev
pnpm typecheck && pnpm test && pnpm style
```

The mock also serves the voice assistant's routes (`stt`, `tts` with the assistant profile, voice turns with tool
calls) and has `POST /app/v1/mock/say {"texts": [...]}` to script what the next speech-to-text calls return. With an
emulator, pair against `http://10.0.2.2:3000`; debug builds take a "fake microphone": WAV files (16 kHz mono) put in
the app's `files/fake-mic/` (`adb shell run-as dev.nullsect0r.aetheris …`) are played as the next utterances.

## 6. Releases

Push a `v*` tag (`git tag v1.2.3 && git push origin v1.2.3`). The `release` workflow tests everything, publishes
`ghcr.io/<owner>/aetheris-web`, builds the signed APKs and bundles, uploads the bundles to Google Play's closed test
(track `alpha`, and `wear:Wear alpha` for the watch), and cuts a GitHub Release with the APKs, the compose file and
`.env.example`.

Repository secrets it needs (names only; the values never go in the repository):

| Secret | Use |
|---|---|
| `ANDROID_KEYSTORE_B64` | the release keystore, base64 |
| `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | its passwords and alias |
| `PLAY_SERVICE_ACCOUNT_JSON` | a Google Cloud service account with release rights in the Play Console |

Repository variables: `PLAY_SKIP=true` skips the whole Play upload (for test builds, or while a build is in review;
delete it afterwards), `PLAY_SKIP_PHONE=true` holds back only the phone bundle, `PLAY_RELEASE_STATUS` /
`PLAY_WEAR_RELEASE_STATUS` (default `completed`).

**Google Play closed testing.** Create the app in the Play Console with the package name `dev.nullsect0r.aetheris`,
upload the first bundle by hand, set up the closed testing track `alpha` with a Google Group of testers, add the
service account under Users and permissions, and fill in the store listing and data safety (`apps/android/store/`
has the listing text and screenshots). The Play build has no always-on microphone service: hands-free needs a
foreground-service declaration and review first. Release notes per version come from `scripts/play-whatsnew.py`.

## 7. The watch

Wear OS: [wear.md](wear.md). It pairs with a code from the phone app (**Settings → Pairing code for another device**).
