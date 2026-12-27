// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.widget

import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import dev.nullsect0r.aetheris.MainActivity
import dev.nullsect0r.aetheris.R
import dev.nullsect0r.aetheris.core.ThreadStore
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.notify.Notifier
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The home-screen widget: open questions (and the newest one; tap opens its thread) and the agents
 * running. Small: the numbers. Medium and up: the question's first line and who's working. Drawn
 * from the last saved [WidgetData], refreshed whenever the app loads the thread list, on a push,
 * and every 30 minutes.
 */
class AetherisWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(SMALL, TALL, MEDIUM))

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val d = load(context)
        provideContent { Content(context, d) }
    }

    companion object {
        val SMALL = DpSize(120.dp, 110.dp)
        val TALL = DpSize(120.dp, 180.dp)
        val MEDIUM = DpSize(250.dp, 110.dp)
        private const val PREFS = "aetheris-widget"
        private const val KEY = "data"

        fun load(ctx: Context): WidgetData = WidgetModel.decode(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null))

        private fun save(ctx: Context, d: WidgetData) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, WidgetModel.encode(d)).apply()
        }

        private suspend fun placed(ctx: Context) = runCatching { GlanceAppWidgetManager(ctx).getGlanceIds(AetherisWidget::class.java).isNotEmpty() }.getOrDefault(false)

        /** New numbers from [threads]; reads the newest question only when its thread changed. No-op without a widget. */
        suspend fun refresh(ctx: Context, threads: List<ThreadInfo>, force: Boolean = false) {
            if (!placed(ctx)) return
            val old = load(ctx)
            val asking = WidgetModel.asking(threads)
            val stamp = asking?.let(WidgetModel::stamp)
            val newest = when {
                asking == null -> null
                stamp == old.newestFor && old.newest != null -> old.newest
                else -> runCatching {
                    withContext(Dispatchers.IO) {
                        val page = Repo.api().events(asking.id, limit = 40)
                        WidgetModel.newest(asking, ThreadStore(asking.id).apply { addPage(page.events, page.more) }.timeline)
                    }
                }.getOrNull()
            }
            val d = WidgetModel.from(threads, newest, stamp.takeIf { newest != null }, System.currentTimeMillis())
            if (!force && d.copy(updatedAt = 0) == old.copy(updatedAt = 0)) return
            save(ctx, d)
            runCatching { AetherisWidget().updateAll(ctx) }
        }

        /** Unpaired: the widget says so. */
        fun clear(ctx: Context) {
            save(ctx, WidgetData())
            Repo.scope.launch { runCatching { AetherisWidget().updateAll(ctx) } }
        }
    }
}

private val INK = Color(0xFF070907)
private val INK3 = Color(0xFF151914)
private val LINE = Color(0xFF5F6357)
private val BONE = Color(0xFFE2DAC2)
private val PAPER = Color(0xFFB2AC94)
private val LABEL = Color(0xFF8C8972)
private val ACCENT = Color(0xFF4AA8F5)
private val BRIGHT = Color(0xFF8DCBFA)

private fun c(color: Color) = ColorProvider(color)

private fun open(ctx: Context, thread: String?) = actionStartActivity(
    Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        .apply { if (thread != null) putExtra(Notifier.EXTRA_THREAD, thread) },
)

@Composable
private fun Content(ctx: Context, d: WidgetData) {
    val size = LocalSize.current
    val wide = size.width >= 200.dp
    // Room for the newest question: medium, or a narrow widget that's tall enough.
    val roomy = wide || size.height >= 150.dp
    // A hairline frame: an outer box in the line colour, the ink inside it.
    Box(GlanceModifier.fillMaxSize().background(LINE).padding(1.dp)) {
        Column(
            GlanceModifier.fillMaxSize().background(INK).padding(horizontal = 14.dp, vertical = 12.dp)
                .clickable(open(ctx, d.newest?.thread)),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(ImageProvider(R.drawable.ic_stat_aetheris), contentDescription = null, modifier = GlanceModifier.size(14.dp))
                Spacer(GlanceModifier.width(6.dp))
                Text("AETHERIS", style = TextStyle(color = c(LABEL), fontSize = 11.sp, fontWeight = FontWeight.Bold))
            }
            Spacer(GlanceModifier.height(8.dp))
            if (!d.paired) {
                Text("Open Aetheris to connect", style = TextStyle(color = c(PAPER), fontSize = 13.sp))
                return@Column
            }
            val runLine = WidgetModel.runSummary(d)
            val spoken = WidgetModel.questions(d) + ". " + WidgetModel.running(d) + (runLine?.let { ". Projects: $it" } ?: "") + (d.newest?.let { ". Newest question from ${it.project}: ${it.text}" } ?: "")
            Row(GlanceModifier.semantics { contentDescription = spoken }, verticalAlignment = Alignment.Bottom) {
                Text(d.questions.toString(), style = TextStyle(color = c(if (d.questions > 0) BRIGHT else BONE), fontSize = 30.sp, fontWeight = FontWeight.Bold))
                Spacer(GlanceModifier.width(6.dp))
                Text(if (d.questions == 1) "question" else "questions", style = TextStyle(color = c(PAPER), fontSize = 13.sp), modifier = GlanceModifier.padding(bottom = 5.dp))
            }
            Text(WidgetModel.running(d, names = wide), style = TextStyle(color = c(if (d.running.isNotEmpty()) BRIGHT else LABEL), fontSize = 12.sp), maxLines = 1)
            if (runLine != null) Text(runLine, style = TextStyle(color = c(PAPER), fontSize = 11.sp), maxLines = 1)
            val q = d.newest
            if (roomy && q != null) {
                Spacer(GlanceModifier.height(8.dp))
                Column(GlanceModifier.fillMaxWidth().background(INK3).padding(horizontal = 10.dp, vertical = 8.dp).clickable(open(ctx, q.thread))) {
                    Text(q.project.uppercase(), style = TextStyle(color = c(ACCENT), fontSize = 10.sp, fontWeight = FontWeight.Bold), maxLines = 1)
                    Text(q.text, style = TextStyle(color = c(BONE), fontSize = 13.sp), maxLines = if (wide) 2 else 4)
                }
            } else if (roomy && d.questions == 0 && d.running.isEmpty()) {
                Spacer(GlanceModifier.height(8.dp))
                Text("All quiet.", style = TextStyle(color = c(LABEL), fontSize = 12.sp))
            }
        }
    }
}

class AetherisWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = AetherisWidget()

    override fun onUpdate(context: Context, appWidgetManager: android.appwidget.AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        // Placed, or the 30-minute update: fetch fresh numbers (the thread list is one small request).
        // (GlanceAppWidgetReceiver already holds the broadcast with goAsync: no second one here.)
        val repo = Repo.init(context.applicationContext)
        if (!repo.prefs.paired) return
        Repo.scope.launch {
            runCatching { AetherisWidget.refresh(context.applicationContext, withContext(Dispatchers.IO) { Repo.api().threads() }, force = true) }
        }
    }
}
