# Troubleshooting

## The app

### It closes right after opening
A crash at start that a restart doesn't fix usually comes from something stored on the phone. The app records every
crash (**Settings → Voice → Share diagnostics log**), and after two crashes in a row right at start it clears its
cached data on the next start (you stay paired). If it still closes, uninstall and reinstall (you'll pair again), and
send the log. With adb: `adb logcat -b crash -d`, or `adb shell dumpsys dropbox --print data_app_crash`.

A release build that crashes only once hands-free starts (`JNI DETECTED ERROR … java_class == null` in `OrtSession`)
was built without the ONNX Runtime keep rules: `app/proguard-rules.pro` must keep `ai.onnxruntime.**`. Hands-free now
turns itself off after such a crash instead of looping.

### "This device isn't paired any more"
The device was removed on the website (**Settings → Devices**) or its token expired. Unpair in the app and pair again.

### No notifications
See [push.md](push.md): UnifiedPush with a distributor (ntfy), or **Settings → Keep a live connection** (GitHub build).

## The assistant

### Holding power vibrates but nothing opens / the wake word does nothing
Android sometimes keeps Aetheris as the chosen assistant but stops running its service, for example after an app
update (seen on a Pixel with Android 17). The app notices: a notification "Holding power won't open Aetheris" and a
**Fix it** notice in **Settings → Voice**. Fix: Android Settings → Apps → Default apps → Digital assistant app →
choose another assistant, then Aetheris again. With adb:

```sh
adb shell cmd role get-role-holders android.app.role.ASSISTANT     # should be dev.nullsect0r.aetheris
adb shell dumpsys voiceinteraction | grep mBound                    # mBound=true when Android runs the service
adb shell cmd role remove-role-holder android.app.role.ASSISTANT dev.nullsect0r.aetheris
adb shell cmd role add-role-holder android.app.role.ASSISTANT dev.nullsect0r.aetheris
```

Meanwhile a wake-word hit opens Aetheris's own voice screen instead (a full-screen notification).

### It stops listening while I'm still talking
Raise **Settings → Voice → Pause before it answers** (1.3 s by default, 2 s for slow speech).

### It closes after asking me something
It waits 12 s for the answer after a reply that ends with a question (7 s otherwise), with a short tone. If it still
closes, share the diagnostics log: each listen is logged with its room level and why it ended.

### "I couldn't turn that into text" / "I couldn't send that"
The reason is on the sheet, with **Try again**. Speech recognition runs on your instance (`POST /api/a/stt`): check
the brain's voice settings and its log (it logs every assistant speech call with the engine that answered).

### Timers, calls or texts don't happen
Switch on **Phone actions** for this phone on the website (**Settings → Devices**; a new pairing starts without it),
and the permissions in **Settings → Voice → Phone permissions**. Calls and texts need a spoken "yes" and an unlocked
phone.

## Hands-free "Aetheris"

### Hands-free doesn't start after a restart or an update
Android 15+ only lets an app start an always-on microphone while it's on screen. Open the app once, hold power once,
or tap the notification **Tap to turn hands-free back on**.

### It doesn't hear me
- **Settings → Voice** shows a live line while hands-free runs: the best score of the last half second and the
  microphone level. Say "Aetheris": the score should jump well above the threshold (0.6). If the mic level doesn't
  move, another app holds the microphone (a call, a recorder, another assistant or wake-word app). If the score stays
  low, the model doesn't know your voice yet: see [wakeword.md](wakeword.md#train-your-own) (record ~30 tries, or
  **Share wake-word clips** after using it a while).
- It doesn't listen while the Aetheris app itself is open, during calls, during a voice session, or when paused from
  its notification. The live line says why ("Not listening: the Aetheris app is open").
- The microphone permission must be allowed; **Settings → Voice → Hands-free** must be on.
- With adb: `adb logcat -s AetherisWake AetherisAssist`.

### It wakes by itself
Note when and what was playing, and share the clips (**Share wake-word clips**) and the diagnostics log. The default
threshold gave 0.35 false wakes per hour on 11 hours of test audio (TV, podcasts, music).

### Battery
Hands-free costs a few percent of one efficiency core while it listens. **Pause 1 h** or **Turn off** in its
notification, or switch it off in Settings.

## The server

### After an automatic update the assistant lost its config or projects
The updater in older compose files recreated the orchestrator with `./config` and `./projects` pointing at
`/srv/aetheris/...` on the host instead of your install folder. Your files are untouched. In the install folder,
download the current `docker-compose.yml` from the latest release and run `docker compose up -d`: that puts the
mounts back and starts the fixed updater. `docker compose logs updater` says what each check did.

### An update was rolled back
`docker compose logs updater` shows `rolled back web to <old>; the new image <new> was unhealthy`: the new container
didn't report healthy within `UPDATE_HEALTH_TIMEOUT` seconds (default 180; for a service without a health check, it
stopped or restarted within 30 s). You are back on the previous image, and the updater won't try that release again
until a newer one is published (or the updater restarts). To see why, `docker compose logs web` (or `aetheris`)
around the update time. On a slow machine, raise `UPDATE_HEALTH_TIMEOUT` in `.env` and `docker compose up -d updater`.
