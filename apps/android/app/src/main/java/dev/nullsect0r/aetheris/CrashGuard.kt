// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.widget.Toast
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * A crash right after launch that a restart doesn't cure (2026-12-23: v0.5.11 on Ari's Pixel closed about a second after
 * showing, until he reinstalled) points at stored state. Every crash is written to files/crash.log (shared with
 * Settings → Voice → Share diagnostics log). Two crashes in a row within 15 s of starting: the next start clears what
 * the app can rebuild (drafts, the read position, the widget's data, the image cache), keeps the pairing, and says so.
 * A run that survives 30 s resets the count.
 */
object CrashGuard {
    private const val PREFS = "crashguard"
    private const val EARLY_MS = 15_000L
    private val started = SystemClock.elapsedRealtime()

    fun install(app: Context) {
        val p = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            runCatching {
                val up = SystemClock.elapsedRealtime() - started
                val stamp = SimpleDateFormat("MM-dd HH:mm:ss", Locale.US).format(Date())
                val f = File(app.filesDir, "crash.log")
                if (f.length() > 64 * 1024) f.writeText(f.readText().takeLast(32 * 1024))
                f.appendText("$stamp crash ${up / 1000} s after start (v${BuildConfig.VERSION_NAME}), thread ${t.name}:\n${e.stackTraceToString().take(6000)}\n")
                p.edit().putInt("early", if (up < EARLY_MS) p.getInt("early", 0) + 1 else 0).commit()
            }
            previous?.uncaughtException(t, e)
        }
        if (p.getInt("early", 0) >= 2) {
            runCatching { reset(app) }
            p.edit().putInt("early", 0).apply()
            Handler(Looper.getMainLooper()).post {
                runCatching { Toast.makeText(app, "Aetheris kept closing as it started, so it cleared its cached data. You're still paired.", Toast.LENGTH_LONG).show() }
            }
        }
        Handler(Looper.getMainLooper()).postDelayed({ p.edit().putInt("early", 0).apply() }, 30_000)
    }

    /** What can be rebuilt from the instance; never the pairing, the token or the settings. */
    private fun reset(app: Context) {
        val main = app.getSharedPreferences("aetheris", Context.MODE_PRIVATE)
        val e = main.edit()
        main.all.keys.filter { it.startsWith("draft:") || it.startsWith("to:") || it == "lastSeenId" || it == "priorityNudgeHiddenUntil" }
            .forEach { e.remove(it) }
        e.commit()
        app.getSharedPreferences("aetheris-widget", Context.MODE_PRIVATE).edit().clear().commit()
        app.cacheDir.listFiles()?.forEach { it.deleteRecursively() }
        File(app.filesDir, "crash.log").appendText("cleared cached data after two crashes at start\n")
    }

    fun log(app: Context): String = runCatching { File(app.filesDir, "crash.log").readText() }.getOrDefault("")
}
