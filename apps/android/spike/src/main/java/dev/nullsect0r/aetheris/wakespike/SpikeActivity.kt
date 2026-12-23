// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wakespike

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** Start / stop the always-on listener, run the echo test, see the logs. Plain views: it's a throwaway. */
class SpikeActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var out: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32, 96, 32, 32) }
        fun button(t: String, f: () -> Unit) = col.addView(Button(this).apply { text = t; setOnClickListener { f() } })
        button("Start listening") { WakeService.start(this); show() }
        button("Stop listening") { WakeService.stop(this); show() }
        button("Echo test (keep quiet)") { echo(talk = false) }
        button("Echo test (talk over it)") { echo(talk = true) }
        button("Refresh") { show() }
        out = TextView(this).apply { textSize = 12f; setTextIsSelectable(true) }
        col.addView(out)
        setContentView(ScrollView(this).apply { addView(col, ViewGroup.LayoutParams(-1, -2)) })
        val need = listOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
            .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (need.isNotEmpty()) requestPermissions(need.toTypedArray(), 1)
        show()
    }

    override fun onDestroy() { scope.cancel(); super.onDestroy() }

    private fun show() {
        fun tail(n: String, k: Int) = File(filesDir, n).takeIf { it.exists() }?.readLines()?.takeLast(k)?.joinToString("\n") ?: "(none)"
        out.text = "Detections:\n${tail("detections.csv", 15)}\n\nStats (time, battery %, cpu ms, audio s, hits):\n${tail("stats.csv", 15)}\n\nEcho:\n${tail("echo.txt", 20)}"
    }

    private fun echo(talk: Boolean) {
        out.text = if (talk) "Echo test: talk over the voice when it starts…" else "Echo test: stay quiet…"
        scope.launch {
            val r = withContext(Dispatchers.Default) { runCatching { EchoTest(this@SpikeActivity).run(talk) }.getOrElse { "failed: $it" } }
            WakeService.log(File(filesDir, "echo.txt"), r)
            show()
        }
    }
}
