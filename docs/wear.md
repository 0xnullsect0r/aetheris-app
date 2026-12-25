# Aetheris on a Wear OS watch

The watch app shows open questions first, lets you talk to Aetheris or any project's agent by
voice or quick reply, and has a tile and a complication. It needs a watch with **Wear OS 3 or
newer** (Pixel Watch, Galaxy Watch 4 and later, most current watches) and your own Aetheris
instance. It talks to the instance over the watch's own connection (Wi-Fi, LTE, or through the
phone's Bluetooth link).

There are two ways to install it. They differ in how the watch gets its sign-in:

| Watch app from | Phone app from | Pair the watch with |
| --- | --- | --- |
| Google Play | Google Play | the phone: Aetheris → Settings → **Set up watch** |
| GitHub (adb) | anything, or no phone app | the watch itself: **Pair with a code** |

The phone hand-over only works between apps signed with the same key, so a watch app from
GitHub can't take it from a phone app from Google Play (and the other way round). Pair with a
code works in every case.

## A. From Google Play (closed test)

1. Make sure the Google account on the watch is in the test: join
   [aetheris-testers](https://groups.google.com/g/aetheris-testers) and press **Become a tester** on
   [play.google.com/apps/testing/dev.nullsect0r.aetheris](https://play.google.com/apps/testing/dev.nullsect0r.aetheris)
   with that account (usually the same account as the phone; once is enough for both).
2. On the phone, update **Aetheris** in the Play Store to **0.3.1** or newer (Set up watch arrived in 0.3.0).
3. Install on the watch, one of:
   - on the watch: **Play Store** → search **Aetheris** → **Install**;
   - on the phone: Play Store → Aetheris → under *Available on more devices*, install on the watch;
   - on a computer: the app's Play page → **Install** → choose the watch.
4. On the phone: Aetheris → **Settings → Set up watch**. The phone makes the watch its own device
   on your instance (you'll see "<phone> watch" under Settings → Phones on the website) and sends
   it over. Open Aetheris on the watch: it shows your agents.

## B. Sideload the APK with adb

You need a computer with `adb` (Android platform tools) on the same Wi-Fi as the watch.

1. Download [**Aetheris-wear.apk**](https://github.com/0xnullsect0r/aetheris-app/releases/latest/download/Aetheris-wear.apk) (or **Aetheris-<version>-wear.apk**) from the
   [latest release](https://github.com/0xnullsect0r/aetheris-app/releases/latest).
2. On the watch, turn on developer options: **Settings → System → About → Versions**, tap
   **Build number** seven times (on some watches it's under Settings → About watch → Software).
3. **Settings → Developer options**: turn on **ADB debugging** and **Wireless debugging**, then
   open Wireless debugging → **Pair new device**. The watch shows an address with a port and a
   six-digit code.
4. On the computer:

   ```sh
   adb pair <ip>:<pairing-port> <six-digit-code>
   adb connect <ip>:<port>        # the port on the Wireless debugging screen (not the pairing one)
   adb devices                     # note the watch's serial, e.g. 192.168.1.40:41235
   adb -s <serial> install -r Aetheris-<version>-wear.apk
   ```

   If the watch already has the Play version, remove it first, or the install fails with a
   signature mismatch: `adb -s <serial> uninstall dev.nullsect0r.aetheris` (on the watch only).
5. Open Aetheris on the watch → **Pair with a code**:
   - address: `aetheris.aricummings.com` (or your instance's; `https://` is added for you);
   - code: on the website, **Settings → Phones → Pair a phone**, or in the phone app,
     **Settings → Pairing code for another device**. Codes last 10 minutes and work once.
6. Turn Wireless debugging off again when you're done.

## Using it

- **Home**: a summary ("2 agents working · 1 question"), open questions first, then Aetheris and
  your projects with their state; a running project shows what it's doing now ("pnpm test…").
  Archived projects are hidden. **Touch and hold a project** for Pause / Resume / Interrupt (each
  asks to confirm).
- **Opens at once, also offline**: the watch keeps the last thread list and each conversation's
  recent messages. Without a connection they still show, with "Offline · Updated 2 min ago"; they
  refresh by themselves when the watch is back online.
- **Talk**: tap the big mic, speak, then **Send** (or turn on *Send dictation immediately* in the
  watch's Settings). Quick replies sit above the mic: a question's options first, then your own
  list (edit it in the watch's Settings).
- **Reading a conversation**: turn the crown (or swipe) up to the top for older messages; they load
  as you get there. **↓ Latest** jumps back. **Touch and hold a message** for **Read aloud** (the
  watch's text-to-speech) or **Reply to this** (your reply quotes its first line). Tap a "Worked
  2 min · 5 steps" line for the turn's steps, one line each.
- **Did it arrive?** Under your last message a small "Sent" (then "Seen" when a turn starts); after
  45 s without an answer (90 s in a project), or when the turn goes quiet for 2 min, "No reply yet"
  with a **Resend** chip; a message that could not be sent says "Not sent" with **Retry**. The
  running line reads "Stalled · no activity for 2 min" instead of the spinner once a turn goes quiet.
- **Always-on**: with the watch's always-on screen enabled, a conversation stays up when the watch
  dims: its newest message and "Working · 3 min" or "Question waiting", in grey on black, updated
  once a minute. Raise or tap to get the full screen back where you were.
- **Questions**: large option buttons, a voice answer, or **Open on phone** for long ones.
- **Tiles**: swipe to the tiles and add *Aetheris* (running agents, waiting questions and the newest
  question; tap to open it) and *Ask Aetheris* (one big mic: speak, and it goes to Aetheris).
  **Complication**: add *Aetheris questions* to a watch face: the number of waiting questions, or
  on a long slot "1 question · 2 working".
- **Notifications**: from the phone (questions, messages, milestones) they appear on the watch with
  **Answer** and **Reply** buttons. When the phone isn't nearby the watch notifies you itself
  (Settings → **Notifications**, on by default): instantly if a UnifiedPush app such as ntfy is
  installed on the watch (Settings offers it), otherwise it checks for new questions every 15
  minutes. You never get the same one twice: while a phone signed in to the same instance is
  connected, the watch leaves it to the phone.
## If something doesn't work

- *"Set up watch" isn't in the phone's Settings*: the phone app is the GitHub build or older than
  0.3.0. Use Pair with a code on the watch.
- *Set up watch says no watch is connected*: open the watch app once, keep the watch near the phone
  and connected in the Wear OS / Pixel Watch / Galaxy Wearable app, and try again.
- *The watch says it can't reach the instance*: check the watch has internet (Settings →
  Connectivity), and that the address opens in a browser.
- *Remove a watch*: website → Settings → Phones → Unpair it. The watch signs out at once.
