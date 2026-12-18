# Push notifications

The phone hears about new things within seconds even when the app is closed, without Google:
the web server follows the orchestrator's event stream and sends each notification as an
encrypted WebPush message (RFC 8291) to the phone's **UnifiedPush** endpoint. UnifiedPush is an
open standard: a *distributor* app on the phone holds one connection to a push server and wakes
the apps that registered with it. The usual distributor is **ntfy** (the ntfy Android app, with
your own ntfy server or ntfy.sh). Only the phone can read the messages; the push server relays
ciphertext.

**Desktops don't use push.** A desktop client (eDEX-DE) runs while its session runs, so it holds the
event stream (`GET /api/a/stream`) and its device channel open and shows notifications itself; it
registers no UnifiedPush endpoint and needs no ntfy (docs/protocol.md, "Devices"). Push is for phones
and watches, which the system may put to sleep.

## What is pushed

| Channel on the phone | Importance | Sent for |
| --- | --- | --- |
| Worker questions | high | every question an agent asks you (once, for the project thread) |
| Messages | default | every message Aetheris writes to you, in any thread |
| Milestones | default | an agent's own progress notes (`tell_owner`: releases, builds done, blockers) |

Each can be switched off in Settings (website or app). The phone does not show a notification
for the thread that is open on screen. Tapping a notification opens its thread.

## Setting it up

1. Install a UnifiedPush distributor on the phone: [ntfy](https://f-droid.org/packages/io.heckel.ntfy/)
   (also on Google Play). In ntfy, set the default server to yours (or keep ntfy.sh).
2. In Aetheris on the phone: Settings → Notifications → **Push: ntfy** (it picks the distributor and
   registers). **Send a test notification** checks the whole path.
3. No distributor? Settings → Notifications → **Keep a live connection**: a small foreground
   service holds the app's own stream open (an ongoing "Connected" notification; uses a little more
   battery). Without either, the app checks every 15 minutes in the background.

### Your own ntfy server (optional)

The root `docker-compose.yml` has an `ntfy` service in the `push` profile:

```sh
docker compose --profile push up -d
```

Point a reverse proxy with HTTPS at `NTFY_BIND` (default `127.0.0.1:3091`), set `NTFY_BASE_URL` in
`.env` to that address, and use it as the server in the ntfy app. Anything that speaks UnifiedPush
works instead; nothing in Aetheris is tied to ntfy.

## How it works

- `PUT /api/device/push` (device token) `{"endpoint", "p256dh", "auth"}`: the phone's UnifiedPush
  endpoint and WebPush keys. `GET` returns the instance's VAPID public key, `DELETE` stops pushing,
  `POST` sends a test notification.
- The web server (`apps/web/lib/push.ts`) reads `/app/v1/stream` from the last event it handled (kept
  in its database, so a restart neither misses nor repeats one), classifies each event and sends
  `{"v":1,"kind":"message|question|milestone","thread","title","body","event_id","qid"?}`. An endpoint
  that answers 404/410 is forgotten. `AETHERIS_PUSH=off` turns the notifier off.
