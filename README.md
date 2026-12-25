# Aetheris app

The Android and web app for [Aetheris](https://github.com/0xnullsect0r/aetheris), the open-source
personal orchestrator that hands real work to coding agents. Chat with Aetheris, open any agent's
thread, and watch every turn the way Claude Code shows it: a spinner while it works, the thinking
as it streams, then one line you can tap to see every tool call, command and output.

```
 Android app ──device token──┐                   ┌──────────── docker compose ────────────┐
                             ├──▶ reverse proxy ──▶ web (Next.js + SQLite)  ──app token──▶  │
 browser ────passkey/cookie──┘                   │                         aetheris        │
                                                 │                         (brain, memory, │
                                                 │                          Claude Code    │
                                                 │                          workers)       │
                                                 │ updater (follows GHCR releases)         │
                                                 └─────────────────────────────────────────┘
```

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js app: sign-in for the instance's one owner, paired phones, settings, and the chat. Forwards the app protocol to the orchestrator; the orchestrator's token never leaves the server. |
| `apps/android` | Aetheris for Android (`dev.nullsect0r.aetheris`): asks for your instance's address, pairs with a code or QR, then the same chat with notifications for agents' questions. |
| `apps/android/wear` | The Wear OS watch app ([docs/wear.md](docs/wear.md)). |
| `docs/protocol.md` | The app protocol: threads, events, the live stream, sending, control, devices, voice. |
| `scripts/wakeword/` | The training recipe for the hands-free "Aetheris" model ([docs/wakeword.md](docs/wakeword.md)). |
| `infra/` | Dockerfiles. |

## Documentation

| | |
| --- | --- |
| [docs/SETUP.md](docs/SETUP.md) | From zero: the server, building and signing the Android app, adb install, pairing, the assistant, releases and the Play closed test |
| [docs/assistant.md](docs/assistant.md) | The voice assistant and hands-free "Aetheris": how a conversation goes, phone actions, the wake word, the brain's settings |
| [docs/wakeword.md](docs/wakeword.md) | The wake-word model, its results and licence, and how to train your own on your voice |
| [docs/troubleshooting.md](docs/troubleshooting.md) | The assistant role, wake-word permissions, crashes, pairing, notifications |
| [docs/protocol.md](docs/protocol.md) | The API between the apps and the brain |
| [docs/guests.md](docs/guests.md), [docs/guest-agent.md](docs/guest-agent.md) | Guests: the agents granted to them (each in its own thread), invites, permissions, pings; a guest's own AI through MCP |
| [docs/push.md](docs/push.md), [docs/wear.md](docs/wear.md) | Notifications through UnifiedPush; the watch |
| [docs/PLAN-ASSISTANT.md](docs/PLAN-ASSISTANT.md), [docs/PLAN-WAKE-QUIET.md](docs/PLAN-WAKE-QUIET.md) | Design records for the assistant (with the M0 spike results) and the quiet-speech model |
| [CHANGELOG.md](CHANGELOG.md) | Every release |

## What it does

- **One conversation with Aetheris**, the same one it has on every other surface, plus **one
  thread per project** where you talk straight to that project's worker (or to Aetheris about it).
- **Live activity, Claude Code style.** A running turn shows a spinner (“Combobulating…”) with
  the elapsed time; the thinking streams under it behind a toggle. When the turn ends it folds
  into one line, *Thought for 12 s, ran 3 tool calls and 1 bash script*. Tap it for the whole
  timeline: thinking, each tool call with its input, every command in a terminal block and its
  output. Nothing of that is shown until you tap. Workers' Claude Code sessions are passed
  through call by call, sub-agents nested under the call that started them.
- **Control:** answer agents' questions with one tap, interrupt a turn, pause, resume or stop a
  worker. These go through the backend's control service (`AETHERIS_CONTROL_URL`, default the
  API host on port 8788), so they work while the orchestrator is hung; see
  [docs/protocol.md](docs/protocol.md) "Owner controls".
- **Notifications in seconds, without Google:** questions (high importance), every message from
  Aetheris, and agents' milestones are pushed through UnifiedPush (for example a self-hosted ntfy;
  [docs/push.md](docs/push.md)), end-to-end encrypted. Tap one to open its thread.
- **Images both ways:** send a screenshot to Aetheris or any agent (paste, drop or attach); agents
  send images back with `send_image`. They show inline; tap to enlarge and save.
- **Voice** is a setting, off by default: replies read aloud by the orchestrator's voice
  (ElevenLabs or local), and dictation into the message box.
- **A voice assistant on Android** ([docs/assistant.md](docs/assistant.md)): make Aetheris the phone's digital
  assistant and hold the power button, or just say **"Aetheris"** (hands-free, on the phone, GitHub build). It
  listens, answers in a voice with the reply typing out as it's spoken, waits for your answer when it asks something,
  and sets timers, plays music, opens apps and navigates; calls and texts after a spoken "yes". Works on the lock
  screen.
- **Devices:** desktops (the eDEX-DE launcher) and phones pair as devices; Aetheris can ask them to run a command,
  take a screenshot or act on the phone, each behind a scope you grant per device and an approval on the device.
- **A Wear OS watch app** for questions and quick replies ([docs/wear.md](docs/wear.md)).
- **One owner per instance.** No accounts to manage: the first visit to `/setup` makes the owner;
  after that you sign in with a passkey (or password, with an authenticator app or passkey as the
  second step). Phones pair with an 8-character code or a QR and get their own revocable token.

## Run your own

Everything runs from one compose file. No website or account anywhere else is involved.

```sh
mkdir aetheris && cd aetheris
curl -fsSLO https://github.com/0xnullsect0r/aetheris-app/releases/latest/download/docker-compose.yml
curl -fsSL https://github.com/0xnullsect0r/aetheris-app/releases/latest/download/default.env.example -o .env
mkdir config && curl -fsSL https://raw.githubusercontent.com/0xnullsect0r/aetheris/main/config.example.yaml -o config/config.yaml
# edit .env: PUBLIC_URL, SECRET_KEY / AETHERIS_APP_TOKEN / AETHERIS_API_TOKEN (openssl rand -hex 32 each),
#            ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN (`claude setup-token`)
# edit config/config.yaml: your name, time zone, spend caps, which features are on
docker compose up -d
```

Point a reverse proxy with HTTPS at `http://<BIND_ADDR>:<APP_PORT>` (the session cookie is
`Secure`; the live stream is Server-Sent Events, so turn response buffering off for `/api/a/stream`
if your proxy buffers). Open `PUBLIC_URL`, make the owner on `/setup` (do it before the proxy is
public, or set `SETUP_TOKEN`), then **Settings → Phones → Pair a phone** and scan the code with the
app.

| Variable | What it does |
| --- | --- |
| `PUBLIC_URL` | The instance's address. Pairing links and passkeys use it, never the request's Host. |
| `SECRET_KEY` | Signs sessions, encrypts the authenticator secret (≥ 32 characters). |
| `AETHERIS_APP_TOKEN` | Between the web app and the orchestrator. |
| `AETHERIS_CONTROL_URL` | Optional: the backend's control service for owner controls (answer, interrupt, pause, resume, stop), so they work while the orchestrator is hung. Default: `AETHERIS_API_URL`'s host on port 8788. |
| `AETHERIS_API_TOKEN` | Between the orchestrator and its workers. |
| `ANTHROPIC_API_KEY` | The orchestrator's own model calls, under the spend caps in `config.yaml`. |
| `CLAUDE_CODE_OAUTH_TOKEN` | Workers run the Claude Code CLI on your subscription. |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS`, `WEBAUTHN_RELATED_ORIGINS` | Passkey relying party; defaults to `PUBLIC_URL`'s host. Changing the RP ID makes stored passkeys unusable. |
| `SETUP_TOKEN` | Required on `/setup` when set. |
| `AETHERIS_DISCORD`, `DISCORD_*` | Optional: Discord as a second way to talk to Aetheris. Off by default. |
| `AETHERIS_VOICE`, `ELEVENLABS_API_KEY` | Optional: the voice behind “Voice replies”. |

Already running Aetheris outside Docker (a systemd unit, workers on another machine)? Run only the
`web` service and set `AETHERIS_API_URL` to the orchestrator's API (`api.host`/`api.port` in its
`config.yaml`) and the same `AETHERIS_APP_TOKEN` on both.

## Development

```sh
cd apps/web && pnpm install
pnpm mock                                   # a stand-in orchestrator on :8787 (scripted turns)
SECRET_KEY=$(openssl rand -hex 32) AETHERIS_API_URL=http://127.0.0.1:8787 AETHERIS_APP_TOKEN=dev-token \
  COOKIE_SECURE=false pnpm dev
pnpm typecheck && pnpm test && pnpm style   # types, unit tests, the shared style guard
node e2e/shots.mjs                          # walks setup → chat → activity → settings, screenshots
```

Android: see [apps/android/README.md](apps/android/README.md) and [docs/SETUP.md](docs/SETUP.md). Wear OS watch: [docs/wear.md](docs/wear.md) (install from Play or sideload with adb).

The website follows the shared design system of the owner's sites (vendored in `apps/web/vendor/brand`
at a pinned commit; `scripts/sync-brand.sh <commit>` updates it, CI checks the pin and runs the
style guard). The logo comes from the brand repository (`scripts/sync-icons.sh`).

## Releases

Push a `v*` tag: CI tests everything, publishes `ghcr.io/0xnullsect0r/aetheris-web`, builds the
signed APK and the Play bundle, uploads the bundle to the Google Play closed test, and cuts a
GitHub Release with the APK, the compose file and `.env.example`. The `updater` service follows
`:latest`. Secrets, variables (`PLAY_SKIP` for test builds) and the Play setup: [docs/SETUP.md](docs/SETUP.md#6-releases).
Every release: [CHANGELOG.md](CHANGELOG.md).

## License

Aetheris is free software, released under the **GNU Affero General Public License v3** or
(at your option) any later version ([LICENSE](LICENSE), SPDX `AGPL-3.0-or-later`). If you run a
modified Aetheris for others over a network, you must offer them its source.
