// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders.argb
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.DimensionBuilders.sp
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.ModifiersBuilders
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import androidx.wear.tiles.TileService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.guava.future
import kotlinx.coroutines.withTimeoutOrNull

/** The "Aetheris" tile: how many projects are running and how many questions wait for you. */
class AetherisTileService : TileService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onTileRequest(requestParams: RequestBuilders.TileRequest): ListenableFuture<TileBuilders.Tile> = scope.future {
        val repo = WearRepo.init(applicationContext)
        // Counts, and the newest open question (its first line; tap opens it).
        val data = if (!repo.paired.value) null else withTimeoutOrNull(8000) {
            runCatching {
                val api = repo.api()
                val threads = api.threads()
                val asking = threads.filter { it.pendingQuestions > 0 && !it.archived }.take(4)
                val byThread = asking.associate { t ->
                    t.id to dev.nullsect0r.aetheris.core.ThreadStore(t.id).apply { addPage(api.events(t.id, limit = 40).events, false) }.timeline
                }
                WearModel.counts(threads) to WearModel.newestQuestion(byThread)
            }.getOrNull()
        }
        // Offline: the cached numbers, with their age.
        val cached = if (repo.paired.value && data == null) WearCache.loadHome() else null
        TileBuilders.Tile.Builder()
            .setResourcesVersion("1")
            .setFreshnessIntervalMillis(15 * 60 * 1000)
            .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout(repo.paired.value, data?.first ?: cached?.let { WearModel.counts(it.threads) }, data?.second, cached?.let { dev.nullsect0r.aetheris.core.Freshness.label(it.savedAt, System.currentTimeMillis()) })))
            .build()
    }

    override fun onTileResourcesRequest(requestParams: RequestBuilders.ResourcesRequest): ListenableFuture<ResourceBuilders.Resources> =
        Futures.immediateFuture(ResourceBuilders.Resources.Builder().setVersion("1").build())

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun text(s: String, size: Float, color: Int, bold: Boolean = false) = LayoutElementBuilders.Text.Builder()
        .setText(s)
        .setFontStyle(
            LayoutElementBuilders.FontStyle.Builder().setSize(sp(size)).setColor(argb(color))
                .setWeight(if (bold) LayoutElementBuilders.FONT_WEIGHT_BOLD else LayoutElementBuilders.FONT_WEIGHT_NORMAL).build(),
        )
        .build()

    private fun stat(n: Int, label: String, color: Int) = LayoutElementBuilders.Column.Builder()
        .addContent(text(n.toString(), 34f, color, bold = true))
        .addContent(text(label, 13f, PAPER))
        .build()

    private fun layout(paired: Boolean, counts: Pair<Int, Int>?, question: Pair<String, dev.nullsect0r.aetheris.core.QuestionItem>?, age: String? = null): LayoutElementBuilders.LayoutElement {
        val activity = ActionBuilders.AndroidActivity.Builder().setPackageName(packageName).setClassName(WearActivity::class.java.name)
        if (question != null) {
            activity.addKeyToExtraMapping(WearActivity.EXTRA_THREAD, ActionBuilders.AndroidStringExtra.Builder().setValue(question.first).build())
            activity.addKeyToExtraMapping(WearActivity.EXTRA_QID, ActionBuilders.AndroidStringExtra.Builder().setValue(question.second.qid).build())
        }
        val open = ModifiersBuilders.Clickable.Builder().setId("open").setOnClick(
            ActionBuilders.LaunchAction.Builder().setAndroidActivity(activity.build()).build(),
        ).build()
        val col = LayoutElementBuilders.Column.Builder()
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .addContent(text("AETHERIS", 12f, LABEL, bold = true))
            .addContent(LayoutElementBuilders.Spacer.Builder().setHeight(dp(8f)).build())
        when {
            !paired -> col.addContent(text("Set up from your phone", 15f, BONE))
            counts == null -> col.addContent(text("No connection", 15f, PAPER))
            else -> col.addContent(
                LayoutElementBuilders.Row.Builder()
                    .addContent(stat(counts.first, "running", BRIGHT))
                    .addContent(LayoutElementBuilders.Spacer.Builder().setWidth(dp(22f)).build())
                    .addContent(stat(counts.second, if (counts.second == 1) "question" else "questions", if (counts.second > 0) ACCENT else BONE))
                    .build(),
            ).also {
                if (age != null) {
                    col.addContent(LayoutElementBuilders.Spacer.Builder().setHeight(dp(6f)).build())
                    col.addContent(text(age, 12f, LABEL))
                }
                if (question != null) {
                    col.addContent(LayoutElementBuilders.Spacer.Builder().setHeight(dp(8f)).build())
                    // A fixed width, so the line wraps inside the round screen.
                    col.addContent(LayoutElementBuilders.Box.Builder().setWidth(dp(176f)).addContent(
                        LayoutElementBuilders.Text.Builder()
                            .setText(WearModel.firstLine(question.second.question, 44))
                            .setMaxLines(2)
                            .setMultilineAlignment(LayoutElementBuilders.TEXT_ALIGN_CENTER)
                            .setFontStyle(LayoutElementBuilders.FontStyle.Builder().setSize(sp(14f)).setColor(argb(BONE)).build())
                            .build(),
                    ).build())
                }
            }
        }
        val spoken = when {
            !paired -> "Aetheris: set up from your phone"
            counts == null -> "Aetheris: no connection"
            else -> "Aetheris: ${WearModel.longText(counts)}" + (question?.let { ". Newest question: " + WearModel.firstLine(it.second.question, 80) } ?: "")
        }
        return LayoutElementBuilders.Box.Builder()
            .setWidth(expand()).setHeight(expand())
            .setModifiers(ModifiersBuilders.Modifiers.Builder().setClickable(open)
                .setSemantics(ModifiersBuilders.Semantics.Builder().setContentDescription(spoken).build()).build())
            .addContent(col.build())
            .build()
    }

    private companion object {
        const val ACCENT = 0xFF4AA8F5.toInt()
        const val BRIGHT = 0xFF8DCBFA.toInt()
        const val BONE = 0xFFE2DAC2.toInt()
        const val PAPER = 0xFFB2AC94.toInt()
        const val LABEL = 0xFF8C8972.toInt()
    }
}
