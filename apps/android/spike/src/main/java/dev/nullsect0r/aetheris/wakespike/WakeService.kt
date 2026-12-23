// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wakespike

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
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.BatteryManager
import android.os.IBinder
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import java.io.File
import kotlin.concurrent.thread

/**
 * The always-on microphone (docs/PLAN-ASSISTANT.md, M0): 16 kHz audio through a wake engine, every detection logged to
 * files/detections.csv (and a buzz), and a line a minute in files/stats.csv: battery, this process's CPU time, audio
 * seconds processed, detections. The minute lines show whether audio kept flowing through Doze.
 */
class WakeService : Service() {
    @Volatile private var running = false
    private var worker: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) { stopSelf(); return START_NOT_STICKY }
        startForeground(1, note(if (intent?.action == BENCH) "Benchmark" else "Listening"), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        if (intent?.action == BENCH) { thread(name = "bench") { bench(); if (!running) stopSelf() }; return START_NOT_STICKY }
        if (!running) { running = true; worker = thread(name = "wake") { loop() } }
        return START_STICKY
    }

    override fun onDestroy() { running = false; worker?.join(2000); log(File(filesDir, "stats.csv"), "${now()},stopped"); super.onDestroy() }

    @SuppressLint("MissingPermission")
    private fun loop() {
        val engine: WakeEngine = EngineFactory.create(this)
        val rec = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, 16000 * 2)
        val det = File(filesDir, "detections.csv")
        val stats = File(filesDir, "stats.csv")
        log(stats, "${now()},start,${engine.name}")
        val buf = ShortArray(1600)   // 100 ms
        val f = FloatArray(1600)
        var audioMs = 0L
        var hits = 0
        var lastStat = SystemClock.elapsedRealtime()
        var lastHit = 0L
        var sumDb = 0.0
        var maxDb = -120.0
        var frames = 0
        var silencedNoted = false
        var maxScore = 0f
        var lastNear = 0L
        var clipAt = 0L          // save the pending clip at this time (1 s after the event, to include its end)
        var clipTag = ""
        rec.startRecording()
        try {
            while (running) {
                val n = rec.read(buf, 0, buf.size)
                if (n <= 0) { Thread.sleep(20); continue }
                for (i in 0 until n) f[i] = buf[i] / 32768f
                keep(buf, n)
                val db = dev.nullsect0r.aetheris.core.assistant.Endpointer.levelDb(buf, n)
                sumDb += db; frames++; if (db > maxDb) maxDb = db
                val k = engine.accept(if (n == f.size) f else f.copyOf(n))
                audioMs += n / 16
                val t = SystemClock.elapsedRealtime()
                val sc = (engine as? Scored)?.score ?: 0f
                if (sc > maxScore) maxScore = sc
                // A near miss (the model half-heard it): logged, so a missed "Aetheris" shows how close it came.
                if (k == null && sc >= 0.05f && t - lastNear > 1500 && t - lastHit > 1500) {
                    lastNear = t; log(det, "${now()},near miss,score ${"%.2f".format(sc)},level ${"%.0f".format(db)} dB,${screen()}")
                    if (clipAt == 0L) { clipAt = t + 1000; clipTag = "near-${"%.2f".format(sc)}" }
                }
                if (clipAt != 0L && t >= clipAt) { saveClip(clipTag); clipAt = 0L }
                if (k != null && t - lastHit > 1500) {
                    lastHit = t; hits++
                    log(det, "${now()},$k,score ${"%.2f".format((engine as? Scored)?.score ?: -1f)},level ${"%.0f".format(db)} dB,${screen()}")
                    clipAt = t + 1000; clipTag = "hit-${"%.2f".format(sc)}"
                    buzz()
                    getSystemService(NotificationManager::class.java).notify(1, note("Heard it $hits times"))
                }
                if (t - lastStat >= 60_000) {
                    lastStat = t
                    val level = battery()
                    // Android hands a background-started microphone service silence: say so, don't pretend to listen.
                    val silenced = runCatching { rec.activeRecordingConfiguration?.isClientSilenced }.getOrNull() == true
                    log(stats, "${now()},$level,${cpuMs()},${audioMs / 1000},$hits,mean ${"%.0f".format(sumDb / frames.coerceAtLeast(1))} dB,max ${"%.0f".format(maxDb)} dB,best score ${"%.2f".format(maxScore)},${screen()}${if (silenced) ",SILENCED" else ""}")
                    if (silenced != silencedNoted) {
                        silencedNoted = silenced
                        getSystemService(NotificationManager::class.java).notify(1, note(
                            if (silenced) "Mic blocked by Android: open Wake spike and tap Start listening" else "Listening (heard it $hits times)"))
                    }
                    sumDb = 0.0; maxDb = -120.0; frames = 0; maxScore = 0f
                    // Never run the owner's phone flat: below 20% and not charging, the spike stops itself.
                    if (level in 0..19 && !getSystemService(BatteryManager::class.java).isCharging) {
                        log(stats, "${now()},stopped: battery $level%")
                        running = false
                        stopSelf()
                    }
                }
            }
        } finally {
            rec.stop(); rec.release(); engine.release()
        }
    }

    private fun battery() = getSystemService(BatteryManager::class.java).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)

    /** This process's user + system CPU time, ms (/proc/self/stat fields 14 and 15, in clock ticks of 10 ms). */
    private fun cpuMs(): Long = runCatching {
        val p = File("/proc/self/stat").readText().substringAfterLast(") ").split(" ")
        (p[11].toLong() + p[12].toLong()) * 10
    }.getOrDefault(-1)

    /**
     * Marked as an alarm: since Android 13 a vibration from an app not on screen is dropped unless it says what it is,
     * which is why the spike was silent with the phone locked even when it heard the word.
     */
    private fun buzz() {
        runCatching {
            val v = getSystemService(Vibrator::class.java)
            val e = VibrationEffect.createOneShot(150, 255)
            if (android.os.Build.VERSION.SDK_INT >= 33) v.vibrate(e, android.os.VibrationAttributes.createForUsage(android.os.VibrationAttributes.USAGE_ALARM))
            else @Suppress("DEPRECATION") v.vibrate(e, android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ALARM).build())
        }
    }

    /** Screen on / locked, for the log: the locked case is what matters for a wake word. */
    private fun screen(): String {
        val on = getSystemService(android.os.PowerManager::class.java).isInteractive
        val locked = getSystemService(android.app.KeyguardManager::class.java).isKeyguardLocked
        return "${if (on) "screen on" else "screen off"}${if (locked) " locked" else ""}"
    }

    // The last 3 s of audio, so each hit and near miss can be kept as a clip (training data from his own voice).
    private val ring = ShortArray(16000 * 3)
    private var ringAt = 0
    private fun keep(src: ShortArray, n: Int) { for (i in 0 until n) { ring[ringAt] = src[i]; ringAt = (ringAt + 1) % ring.size } }
    private fun saveClip(tag: String) {
        val dir = File(filesDir, "clips").apply { mkdirs() }
        val files = dir.listFiles().orEmpty()
        if (files.size >= 400) return
        val pcm = ShortArray(ring.size) { ring[(ringAt + it) % ring.size] }
        File(dir, "${now()}-$tag.wav").writeBytes(dev.nullsect0r.aetheris.core.assistant.Wav.encode(pcm))
    }

    private fun note(text: String): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("wake", "Wake spike", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, SpikeActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, "wake").setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Wake spike").setContentText(text).setContentIntent(open).setOngoing(true).build()
    }

    /** 300 chunks of quiet noise through the engine, timed (files/bench.txt); the engine decides what it reports. */
    private fun bench() {
        val e = EngineFactory.create(this)
        val r = java.util.Random(1)
        val chunk = FloatArray(1280)
        repeat(20) { for (i in chunk.indices) chunk[i] = (r.nextGaussian() * 0.003).toFloat(); e.accept(chunk) }
        val t0 = System.nanoTime()
        val c0 = android.os.Process.getElapsedCpuTime()
        repeat(300) { for (i in chunk.indices) chunk[i] = (r.nextGaussian() * 0.003).toFloat(); e.accept(chunk) }
        val wall = (System.nanoTime() - t0) / 1e6 / 300
        val cpu = (android.os.Process.getElapsedCpuTime() - c0).toDouble() / 300
        log(File(filesDir, "bench.txt"), "${now()} ${e.name}: ${"%.2f".format(wall)} ms wall, ${"%.2f".format(cpu)} ms cpu per 80 ms chunk ${e.detail()}")
        e.release()
    }

    companion object {
        const val STOP = "stop"
        const val BENCH = "bench"
        fun now() = System.currentTimeMillis() / 1000
        @Synchronized fun log(f: File, line: String) = f.appendText(line + "\n")
        fun start(ctx: Context) = ctx.startForegroundService(Intent(ctx, WakeService::class.java))
        fun stop(ctx: Context) = ctx.startService(Intent(ctx, WakeService::class.java).setAction(STOP))
    }
}
