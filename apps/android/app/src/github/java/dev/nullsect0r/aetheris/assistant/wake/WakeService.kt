// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant.wake

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import dev.nullsect0r.aetheris.MainActivity
import dev.nullsect0r.aetheris.R
import dev.nullsect0r.aetheris.assistant.AetherisVoiceService
import dev.nullsect0r.aetheris.assistant.AssistLog
import dev.nullsect0r.aetheris.assistant.AssistantHealth
import dev.nullsect0r.aetheris.data.Repo
import java.io.File
import kotlin.concurrent.thread

/**
 * Hands-free "Aetheris" (docs/PLAN-ASSISTANT.md, M2): a microphone foreground service running the openWakeWord model on
 * the phone; nothing leaves the phone before the word is heard. On a hit it lets go of the microphone and asks the
 * assistant service to open the voice session (over the lock screen too); it listens again when the session closes.
 * It pauses during calls and for an hour from its notification.
 */
class WakeService : Service() {
    @Volatile private var running = false
    // Three separate reasons not to listen (one shared flag let a stray timer re-arm it mid-session; 2026-12-25 review):
    // `paused` from a hit until the session opens (or 10 s), `pausedUntil` for "Pause 1 h", and `sessionOpen` (companion).
    @Volatile private var paused = false
    @Volatile private var pausedUntil = 0L
    private val resume = Runnable { paused = false }
    // The "no session opened within 10 s" check, one at a time: an older hit's check mustn't drop a newer hand-over.
    private val noSession = Runnable {
        if (paused && !sessionOpen) {
            AssistLog.w("wake word: no voice session opened within 10 s; listening again")
            paused = false
            handover = null   // nobody took it: never hand it to a later, unrelated session
        }
    }
    private var worker: Thread? = null
    private val main = Handler(Looper.getMainLooper())

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        AssistLog.init(this)
        when (intent?.action) {
            STOP -> { Repo.init(this); Repo.prefs.wakeWord = false; AssistLog.i("wake word turned off from its notification"); stopSelf(); return START_NOT_STICKY }
            PAUSE_HOUR -> { pauseFor(3_600_000L) }
            // A session that starts within 600 ms of the last one's end (rotation, holding power again) cancels the
            // pending re-arm; the loop also checks sessionOpen itself.
            SESSION_START -> { main.removeCallbacks(resume); paused = true }
            SESSION_END -> { main.removeCallbacks(resume); main.postDelayed(resume, 600) }
        }
        runCatching { startForeground(NOTE_ID, note(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) }.onFailure {
            // Already listening (started from the assistant binding): a later background start (BOOT_COMPLETED arriving
            // after the binding) must not stop a working listener (2026-12-25 review).
            if (running) { AssistLog.i("wake word: ignored a background re-start; already listening"); return START_STICKY }
            // Android only lets a microphone service start while the app is visible (not at boot, after an update,
            // or from the assistant binding): ask for a tap, which starts it from the foreground.
            AssistLog.w("wake word: Android won't start the microphone service from the background; asking for a tap", it)
            WakeWord.askForTap(this)
            stopSelf(); return START_NOT_STICKY
        }
        WakeWord.clearTap(this)
        if (!running) { running = true; worker = thread(name = "wake") { loop() } }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        main.removeCallbacksAndMessages(null)   // no re-arm or pause timer may re-post the notification after this
        AssistLog.i("wake word service stopped"); super.onDestroy()
    }

    private fun pauseFor(ms: Long) {
        pausedUntil = SystemClock.elapsedRealtime() + ms
        AssistLog.i("wake word paused for ${ms / 60000} min")
        main.postDelayed({ refresh() }, ms + 100)
        refresh()
    }

    @SuppressLint("MissingPermission")
    private fun loop() {
        Repo.init(this)
        // A failure in the native inference can kill the whole process, where no catch can reach it (it did, in the
        // v0.5.12-v0.5.14 release builds). A marker is set until the model has run once: found at the next start, the
        // last attempt killed the app, so hands-free turns itself off instead of crash-looping.
        val marker = File(filesDir, "wake-starting")
        if (marker.exists()) {
            marker.delete()
            AssistLog.w("wake word: the last start crashed the app; hands-free is off until it's turned on again")
            WakeWord.disabledAfterCrash(this)
            stopSelf(); return
        }
        marker.writeText(System.currentTimeMillis().toString())
        val engine = try {
            OpenWakeWord(this, Repo.prefs.wakeThreshold).also { it.accept(FloatArray(1280 * 3)) }   // one real run
        } catch (e: Throwable) {
            marker.delete()
            AssistLog.w("wake word: the model didn't load or run; hands-free is off", e)
            WakeWord.disabledAfterCrash(this)
            stopSelf(); return
        }
        marker.delete()
        AssistLog.i("wake word listening (${engine.name})")
        val am = getSystemService(AudioManager::class.java)
        var rec: AudioRecord? = null
        val buf = ShortArray(1280)
        val f = FloatArray(1280)
        val dither = java.util.Random()
        var lastHit = 0L
        var lastNear = 0L
        var clipAt = 0L
        var clipTag = ""
        // Live debug (tag AetherisWake, and Settings → Voice): the best score and the input level every 0.5 s.
        var winMax = 0f
        var winSq = 0.0
        var winN = 0
        var winAt = SystemClock.elapsedRealtime()
        var why = ""
        // After a hit the microphone stays open until the voice session starts listening (2.7 s at most): what Ari says right
        // after the name ("Aetheris, one thing I want to do is ...") is handed to the session instead of lost.
        var handingOver = false
        var hoUntil = 0L
        var hoBuf = ShortArray(16000 * 3)
        var hoN = 0
        val roomWin = ArrayDeque<Double>()     // recent 0.5 s levels: the room is the quietest of the last ~10 s
        var othersAt = 0L
        var others = false
        try {
            while (running) {
                if (handingOver && rec != null) {
                    val n = rec.read(buf, 0, buf.size).also { fakeIn(buf, it) }
                    if (n > 0 && hoN + n <= hoBuf.size) { System.arraycopy(buf, 0, hoBuf, hoN, n); hoN += n }
                    // Until the session's first listen takes it (its own microphone opens right after): ending when the session
                    // merely opened lost what was said during the listening tone (2026-12-24).
                    if (handoverWanted || SystemClock.elapsedRealtime() > hoUntil || hoN + buf.size > hoBuf.size) {
                        handover = hoBuf.copyOf(hoN) to (roomWin.minOrNull() ?: -60.0)
                        handoverAt = SystemClock.elapsedRealtime()
                        fakeRest()
                        handoverPending = false
                        Log.i(TAG, "handed ${hoN / 16} ms of audio after the name to the voice session")
                        handingOver = false
                        runCatching { rec.stop() }; rec.release(); rec = null
                    }
                    continue
                }
                val inCall = am.mode == AudioManager.MODE_IN_CALL || am.mode == AudioManager.MODE_IN_COMMUNICATION
                // Not while the Aetheris app itself is open: Ari's own dictation there woke it (2026-12-23).
                val appOpen = Repo.foreground.value
                // Nor while another app records: dictating with Wispr Flow (or any voice keyboard, a voice note, a
                // call app) in another app is Ari talking, not to Aetheris. Android lists every active recording
                // (anonymised); any that isn't this microphone counts.
                val now = SystemClock.elapsedRealtime()
                if (now - othersAt >= 400) {
                    othersAt = now
                    val mine = rec?.audioSessionId ?: -1
                    others = runCatching { am.activeRecordingConfigurations.any { it.clientAudioSessionId != mine } }.getOrDefault(false)
                }
                val userPaused = now < pausedUntil
                if (paused || sessionOpen || userPaused || inCall || appOpen || others) {
                    val reason = if (inCall) "call or communication audio mode (${am.mode})" else if (sessionOpen) "voice session open"
                        else if (appOpen) "the Aetheris app is open" else if (others) "another app is using the microphone"
                        else if (userPaused) "paused for an hour from the notification" else "waiting for the voice session"
                    if (reason != why) { why = reason; Log.i(TAG, "not listening: $reason"); live.value = "Not listening: $reason" }
                    rec?.let { runCatching { it.stop() }; it.release() }; rec = null
                    Thread.sleep(300); continue
                }
                if (why.isNotEmpty()) { Log.i(TAG, "listening again (was: $why)"); why = ""; engine.reset() }
                if (rec == null) {
                    rec = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, 16000 * 2)
                    if (rec.state != AudioRecord.STATE_INITIALIZED) { Log.w(TAG, "the microphone didn't open"); rec.release(); rec = null; Thread.sleep(2000); continue }
                    rec.startRecording()
                    Log.i(TAG, "microphone opened: ${rec.sampleRate} Hz, source VOICE_RECOGNITION, session ${rec.audioSessionId}")
                }
                val n = rec.read(buf, 0, buf.size).also { fakeIn(buf, it) }
                if (n <= 0) { Thread.sleep(20); continue }
                // A faint noise floor (about -70 dBFS, below any real microphone's): digital silence or a 1-bit floor
                // (a silenced or just-opened microphone, the emulator) gives the front end features no training clip
                // has, and the next "Aetheris" was missed (2 of 12 test sentences woke after silence, 8 of 12 after
                // room noise; 2026-12-24). On real room sound it changes nothing.
                for (i in 0 until n) f[i] = buf[i] / 32768f + (dither.nextGaussian() * DITHER).toFloat()
                keep(buf, n)
                val hit = engine.accept(if (n == f.size) f else f.copyOf(n))
                val t = SystemClock.elapsedRealtime()
                for (i in 0 until n) winSq += f[i] * f[i]
                winN += n
                if (engine.score > winMax) winMax = engine.score
                if (t - winAt >= 500) {
                    val db = 10 * kotlin.math.log10(winSq / winN.coerceAtLeast(1) + 1e-12)
                    val line = "score max %.2f, mic %.0f dB (threshold %.2f)".format(winMax, db, Repo.prefs.wakeThreshold)
                    Log.i(TAG, line)
                    live.value = line
                    roomWin.addLast(db); if (roomWin.size > 20) roomWin.removeFirst()
                    winMax = 0f; winSq = 0.0; winN = 0; winAt = t
                }
                // A near miss (the model half-heard its name): logged with its score and kept as a clip, so missed
                // attempts become training data (Settings → Voice → Share wake-word clips).
                if (hit == null && engine.score >= NEAR && t - lastNear > 2000 && t - lastHit > 2500) {
                    lastNear = t
                    AssistLog.i("wake word near miss (score ${"%.2f".format(engine.score)})")
                    if (clipAt == 0L) { clipAt = t + 1000; clipTag = "near-${"%.2f".format(engine.score)}" }
                }
                if (clipAt != 0L && t >= clipAt) { saveClip(clipTag); clipAt = 0L }
                if (hit != null && t - lastHit > 2500) {
                    lastHit = t
                    AssistLog.i("wake word heard (score ${"%.2f".format(engine.score)}): opening the assistant")
                    saveClip("hit-${"%.2f".format(engine.score)}")       // the word just ended: the last 3 s hold it
                    // Keep listening until the voice session takes over, and hand it what comes after the name.
                    // The hit lands 80-240 ms into the next word when Ari runs straight on ("Aetheris, text my dad"): start
                    // the hand-over with the last 240 ms so that word isn't clipped (the transcript drops any end of the name).
                    val pre = 16 * PRE_MS
                    for (i in 0 until pre) hoBuf[i] = ring[(ringAt - pre + i + ring.size) % ring.size]
                    handingOver = true; hoN = pre; hoUntil = t + 2_700; handoverWanted = false; handoverPending = true; handover = null
                    paused = true
                    main.post { wake() }
                }
            }
        } finally {
            handoverPending = false   // stopped mid-hand-over: later sessions mustn't wait for it
            rec?.let { runCatching { it.stop() }; it.release() }
            engine.release()
        }
    }

    /**
     * Debug builds only: 16 kHz mono 16-bit WAVs in files/fake-wake replace what the microphone heard, one after the
     * other, in real time (deleted once played). The emulator has no voice: this tests the wake word, the hand-over and
     * the session with recorded sentences ("Aetheris, text my dad wake up").
     */
    private var fakePcm: ShortArray? = null
    private var fakeAt = 0
    private fun fakeIn(buf: ShortArray, n: Int) {
        if (!dev.nullsect0r.aetheris.BuildConfig.DEBUG || n <= 0) return
        if (fakePcm == null || fakeAt >= fakePcm!!.size) {
            fakePcm = null
            val f = File(filesDir, "fake-wake").listFiles { x -> x.name.endsWith(".wav") }?.minByOrNull { it.name } ?: return
            val b = f.readBytes(); f.delete(); fakeAt = 0
            fakePcm = ShortArray((b.size - 44) / 2) { i -> ((b[44 + 2 * i].toInt() and 0xff) or (b[45 + 2 * i].toInt() shl 8)).toShort() }
            Log.i(TAG, "fake input: ${f.name} (${fakePcm!!.size / 16} ms)")
        }
        val pcm = fakePcm!!
        for (i in 0 until n) buf[i] = if (fakeAt + i < pcm.size) pcm[fakeAt + i] else 0
        fakeAt += n
    }

    /** Debug: the rest of a fake sentence goes on to the session's microphone (Mic's files/fake-mic). */
    private fun fakeRest() {
        val pcm = fakePcm ?: return
        if (fakeAt >= pcm.size) return
        runCatching {
            val dir = File(filesDir, "fake-mic").apply { mkdirs() }
            File(dir, "0-wake-rest.wav").writeBytes(dev.nullsect0r.aetheris.core.assistant.Wav.encode(pcm.copyOfRange(fakeAt, pcm.size)))
        }
        fakeAt = pcm.size
    }

    // The last 3 s of audio, kept for clips of hits and near misses (on the phone only; shared only by the owner).
    private val ring = ShortArray(16000 * 3)
    private var ringAt = 0
    private fun keep(src: ShortArray, n: Int) { for (i in 0 until n) { ring[ringAt] = src[i]; ringAt = (ringAt + 1) % ring.size } }
    private fun saveClip(tag: String) {
        runCatching {
            val dir = WakeWord.clipDir(this)
            val files = dir.listFiles().orEmpty().sortedBy { it.name }
            if (files.size >= MAX_CLIPS) files.take(files.size - MAX_CLIPS + 1).forEach { it.delete() }
            val pcm = ShortArray(ring.size) { ring[(ringAt + it) % ring.size] }
            File(dir, "${System.currentTimeMillis() / 1000}-$tag.wav").writeBytes(dev.nullsect0r.aetheris.core.assistant.Wav.encode(pcm))
        }
    }

    /**
     * Open the assistant: through the assistant service (its overlay, also over the lock screen); if Android isn't
     * running that service (it stopped binding it after updates on Ari's Pixel, 2026-12-23: every hit went nowhere),
     * through Aetheris's own voice screen (AssistActivity) by a full-screen notification, which Android opens directly
     * over the lock screen, and as a heads-up "tap to talk" otherwise. Listening resumes after the session, or after
     * 10 s if nothing opened.
     */
    private fun wake() {
        val s = AetherisVoiceService.instance
        if (s != null) {
            AssistLog.i("wake word: asking the assistant service for the overlay")
            runCatching { s.showSession(Bundle().apply { putBoolean("wake", true) }, 0) }
                .onFailure { AssistLog.w("wake word: showSession failed", it); fallback("showSession failed") }
        } else fallback("the assistant service isn't bound (Android stopped running it)")
        main.removeCallbacks(noSession)
        main.postDelayed(noSession, 10_000)
    }

    private fun fallback(why: String) {
        AssistLog.w("wake word: $why; opening Aetheris's own voice screen instead")
        if (AssistantHealth.check(this) == AssistantHealth.State.STALE) AssistantHealth.notifyStale(this)
        val i = Intent(this, dev.nullsect0r.aetheris.assistant.AssistActivity::class.java)
            .setAction(Intent.ACTION_VOICE_COMMAND).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val pi = PendingIntent.getActivity(this, 7304, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("wake_talk", "Hands-free: talk now", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Opens the voice screen when Aetheris hears its name"; setSound(null, null)
        })
        val canFull = android.os.Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent()
        val n = Notification.Builder(this, "wake_talk").setSmallIcon(R.drawable.ic_stat_aetheris)
            .setContentTitle("Aetheris is listening").setContentText("Tap to talk")
            .setCategory(Notification.CATEGORY_CALL).setContentIntent(pi).setFullScreenIntent(pi, true)
            .setAutoCancel(true).setTimeoutAfter(15_000).build()
        runCatching { nm.notify(7304, n) }.onFailure { AssistLog.w("wake word: couldn't post the talk notification", it) }
        AssistLog.i("wake word: talk notification posted (full screen ${if (canFull) "allowed" else "not allowed: heads-up only"})")
    }

    private fun refresh() = runCatching { getSystemService(NotificationManager::class.java).notify(NOTE_ID, note()) }

    private fun note(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Hands-free “Aetheris”", NotificationManager.IMPORTANCE_MIN).apply {
            description = "Shown while Aetheris listens for its name"; setShowBadge(false)
        })
        fun action(a: String, req: Int) = PendingIntent.getService(this, req, Intent(this, WakeService::class.java).setAction(a), PendingIntent.FLAG_IMMUTABLE)
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_stat_aetheris)
            .setContentTitle(if (SystemClock.elapsedRealtime() < pausedUntil) "Hands-free paused" else "Listening for “Aetheris”")
            .setContentText("Say “Aetheris” to talk. Nothing leaves the phone until it hears its name.")
            .setContentIntent(open).setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Pause 1 h", action(PAUSE_HOUR, 1)).build())
            .addAction(Notification.Action.Builder(null, "Turn off", action(STOP, 2)).build())
            .build()
    }

    companion object {
        const val STOP = "stop"
        const val PAUSE_HOUR = "pause"
        const val SESSION_START = "session_start"
        const val SESSION_END = "session_end"
        private const val CHANNEL = "wake"
        private const val NOTE_ID = 7302
        private const val NEAR = 0.15f
        private const val MAX_CLIPS = 200
        private const val PRE_MS = 240
        private const val DITHER = 3e-4
        @Volatile var sessionOpen = false
        /** The audio after the name (16 kHz) and the room level, for the voice session's first listen. */
        @Volatile var handover: Pair<ShortArray, Double>? = null
        @Volatile var handoverAt = 0L
        @Volatile var handoverPending = false
        @Volatile var handoverWanted = false
        private const val TAG = "AetherisWake"
        /** The latest live line (Settings → Voice shows it while hands-free runs). */
        val live = kotlinx.coroutines.flow.MutableStateFlow("")
    }
}

/** The GitHub build has hands-free "Aetheris". */
object WakeWord {
    const val available = true

    fun start(ctx: Context, why: String) {
        Repo.init(ctx.applicationContext)
        if (!Repo.prefs.wakeWord || !Repo.prefs.paired) return
        AssistLog.init(ctx); AssistLog.i("wake word start ($why)")
        runCatching { ctx.startForegroundService(Intent(ctx, WakeService::class.java)) }
            .onFailure { AssistLog.w("wake word: Android refused to start it ($why)", it); askForTap(ctx) }
    }

    /** Hands-free failed (or crashed the app): switch it off and say so, with a way back in Settings. */
    fun disabledAfterCrash(ctx: Context) {
        Repo.init(ctx.applicationContext)
        Repo.prefs.wakeWord = false
        if (!dev.nullsect0r.aetheris.notify.Notifier.canPost(ctx)) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("wake_tap", "Hands-free “Aetheris” off", NotificationManager.IMPORTANCE_DEFAULT))
        val pi = PendingIntent.getActivity(ctx, TAP_ID + 1, Intent(ctx, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        runCatching {
            nm.notify(TAP_ID + 1, Notification.Builder(ctx, "wake_tap").setSmallIcon(R.drawable.ic_stat_aetheris)
                .setContentTitle("Hands-free turned itself off")
                .setContentText("Listening for “Aetheris” failed on this phone. Settings → Voice → Hands-free turns it back on.")
                .setContentIntent(pi).setAutoCancel(true).build())
        }
    }

    /** The live debug line ("score max 0.12, mic -52 dB"), empty when not running. */
    val live: kotlinx.coroutines.flow.StateFlow<String> get() = WakeService.live

    /**
     * The voice session's first listen takes what the wake word heard after its name (waiting briefly while it's still
     * being recorded); null when the session wasn't opened by the wake word.
     */
    suspend fun takeHandover(): Pair<ShortArray, Double>? {
        var waited = 0
        WakeService.handoverWanted = true
        while (WakeService.handoverPending && waited < 600) { kotlinx.coroutines.delay(20); waited += 20 }
        val h = WakeService.handover.also { WakeService.handover = null }
        // Only audio from just now: a hand-over no session took (the overlay never opened, the tap came late) is stale.
        val age = android.os.SystemClock.elapsedRealtime() - WakeService.handoverAt
        if (h != null && age > HANDOVER_MAX_AGE_MS) { AssistLog.w("wake word: dropped a hand-over ${age} ms old"); return null }
        return h
    }

    fun clipDir(ctx: Context): File = File(ctx.filesDir, "wake-clips").apply { mkdirs() }

    /** The kept clips as one zip in the cache, for the share sheet (null: none). */
    fun zipClips(ctx: Context): File? {
        val clips = clipDir(ctx).listFiles().orEmpty().filter { it.name.endsWith(".wav") }
        if (clips.isEmpty()) return null
        val out = File(File(ctx.cacheDir, "share").apply { mkdirs() }, "aetheris-wake-clips.zip")   // file_paths: cache/share
        java.util.zip.ZipOutputStream(out.outputStream()).use { z ->
            clips.forEach { f -> z.putNextEntry(java.util.zip.ZipEntry(f.name)); f.inputStream().use { it.copyTo(z) }; z.closeEntry() }
        }
        return out
    }

    fun stop(ctx: Context) { runCatching { ctx.stopService(Intent(ctx, WakeService::class.java)) }; clearTap(ctx) }

    private const val TAP_ID = 7303
    private const val HANDOVER_MAX_AGE_MS = 4_000L

    /** "Hands-free is off until you tap here": the tap starts it from the foreground (WakeStartActivity). */
    fun askForTap(ctx: Context) {
        if (!dev.nullsect0r.aetheris.notify.Notifier.canPost(ctx)) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("wake_tap", "Hands-free “Aetheris” off", NotificationManager.IMPORTANCE_DEFAULT))
        val pi = PendingIntent.getActivity(ctx, TAP_ID, Intent(ctx, WakeStartActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(ctx, "wake_tap").setSmallIcon(R.drawable.ic_stat_aetheris)
            .setContentTitle("Tap to turn hands-free back on")
            .setContentText("After a restart or an update Android lets Aetheris listen for its name only once you tap here.")
            .setStyle(Notification.BigTextStyle().bigText("After a restart or an update Android lets Aetheris listen for its name only once you tap here (or open the app, or hold power to talk)."))
            .setContentIntent(pi).setAutoCancel(true).build()
        runCatching { nm.notify(TAP_ID, n) }
    }

    fun clearTap(ctx: Context) { runCatching { ctx.getSystemService(NotificationManager::class.java).cancel(TAP_ID) } }

    fun sessionStarted(ctx: Context) { WakeService.sessionOpen = true; send(ctx, WakeService.SESSION_START) }
    fun sessionEnded(ctx: Context) { WakeService.sessionOpen = false; send(ctx, WakeService.SESSION_END) }

    private fun send(ctx: Context, action: String) {
        Repo.init(ctx.applicationContext)
        if (!Repo.prefs.wakeWord) return
        runCatching { ctx.startService(Intent(ctx, WakeService::class.java).setAction(action)) }
    }
}

/** The tap target of "Tap to turn hands-free back on": starts the wake word from the foreground, shows nothing. */
class WakeStartActivity : android.app.Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WakeWord.start(this, "tapped the notification")
        finish()
    }
}
