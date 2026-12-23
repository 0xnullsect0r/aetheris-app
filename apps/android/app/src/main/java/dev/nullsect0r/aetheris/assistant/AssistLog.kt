// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import android.content.Context
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * The assistant's own log on the phone (files/assistant.log, the newest ~256 KB), besides logcat: what each
 * conversation did and why it ended, so a failure can be read without a debugger (Settings → Voice → Share assistant
 * log). Holds no audio and no transcripts beyond their length.
 */
object AssistLog {
    private const val TAG = "AetherisAssist"
    private const val MAX = 256 * 1024
    @Volatile private var file: File? = null
    private val fmt = SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.US)

    fun init(ctx: Context) { if (file == null) file = File(ctx.filesDir, "assistant.log") }

    fun i(msg: String) { Log.i(TAG, msg); write("I", msg) }

    fun w(msg: String, e: Throwable? = null) {
        Log.w(TAG, msg, e)
        write("W", msg + (e?.let { " — ${it.javaClass.simpleName}: ${it.message}" } ?: ""))
    }

    @Synchronized private fun write(level: String, msg: String) {
        val f = file ?: return
        runCatching {
            if (f.length() > MAX) {
                val keep = f.readText().takeLast(MAX / 2)
                f.writeText(keep.substring(keep.indexOf('\n') + 1))
            }
            f.appendText("${fmt.format(Date())} $level $msg\n")
        }
    }

    fun text(): String = runCatching { file?.readText() }.getOrNull().orEmpty()
}
