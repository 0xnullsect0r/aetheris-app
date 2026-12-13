# Google Play store listing (Aetheris)

Paste into Play Console → Grow → Store presence → Main store listing. Limits are Play's.
Graphics: `icon-512.png` (from nullsector-brand `logos/aetheris/android/play-icon-512.png`),
`feature-graphic.png` (1024 × 500, `logos/aetheris/feature-graphic.png`), phone screenshots in
`screenshots/` (taken on an emulator against the mock backend in `apps/web/scripts/mock-backend.mjs`).

## App name (≤ 30)

Aetheris

## Short description (≤ 80)

The app for your own self-hosted Aetheris: chat with it and steer its workers.

## Full description (≤ 4000)

Aetheris is an open-source personal orchestrator that you run on your own server: a Claude "brain"
you talk to, plus Claude Code worker agents, one per project. This app is its phone client. It
does nothing on its own: you need your own Aetheris instance (see the source link below to set
one up).

WHAT YOU CAN DO

• Chat with Aetheris in your main conversation, and with every project thread: write to the
  project's worker, or ask Aetheris about the project.
• Watch work happen live, the way Claude Code shows it: a spinner while a turn runs, its thinking
  as it streams (if you want it), and the reply as it is written.
• Open any finished turn to see what it did: its thinking, every tool call with its input and
  output, shell commands in a terminal view, sub-agent calls nested under the agent that made
  them. Nothing of this is in your way until you tap it.
• Answer worker questions from cards with their options, or in your own words.
• Interrupt a running turn, pause or resume a project, or stop a worker.
• Optional: voice replies (read aloud in your instance's voice) and dictation. Both are off until
  you turn them on.
• Notifications when a worker has a question or Aetheris replies while the app is closed.

TRY IT FIRST

No instance yet? "Try the demo" on the first screen runs the whole app on your phone with made-up
threads and scripted replies, offline.

PAIRING

Enter your instance's address, then the 8-character code from Settings → Phones on its website,
or scan the QR there. The app stores the device token encrypted on the phone; remove the device on
the website at any time.

PRIVACY

• The app only talks to the instance you enter. No ads, no analytics, no trackers, no third-party
  services.
• Your conversations stay on your own server.
• Microphone (dictation) and camera (QR scan) are asked for only when you use them.

OPEN SOURCE

Aetheris is free software under the GNU Affero General Public License v3 (AGPL-3.0-or-later).
Source: https://github.com/0xnullsect0r/aetheris-app

## App access (Play Console → App content → App access)

All functionality needs the owner's own Aetheris server, except the built-in demo. Instructions for
reviewers: "Open the app and tap **Try the demo** on the first screen. It runs entirely on the
phone with scripted data (no account, no server, no network needed): open a thread, send a
message, expand the activity line under a reply, answer the question card in aetheris-app, try
Pause/Stop in a project's menu. **Exit demo** in the top bar returns to setup."

## Category

Productivity

## Contact / privacy policy

Privacy policy: `<your instance>/privacy` (shown in the app under Settings → About). For the store
listing itself, use the project's privacy page.

## Data safety (Play Console form)

- Data collected by the developer: none. The app sends messages, settings and the device name
  only to the owner's own Aetheris instance.
- Encrypted in transit: yes when the instance uses HTTPS (the app warns on plain HTTP).
- Users can request deletion: yes, on their own instance (remove the device, delete history).

## Wear OS (form factor: Wear OS, screenshots from the watch: `screenshots/wear-*.png`)

Aetheris on your wrist: see what your agents are doing and answer them without taking out your
phone. Open questions come first, with their options as buttons or an answer by voice. Talk to
Aetheris or a project's worker with the mic or a quick reply ("Yes", "Go ahead", "Status?"); a
calm status line shows while a turn runs. A tile shows how many agents are working and how many
questions wait for you. Set it up from the phone app (Settings → Set up watch): the watch becomes
its own device on your instance, removable at any time. Requires your own Aetheris instance.
