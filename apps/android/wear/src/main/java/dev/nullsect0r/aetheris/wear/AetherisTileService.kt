// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)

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

/** The "Aetheris" tile: how many agents are working and how many questions wait for you. */
class AetherisTileService : TileService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onTileRequest(requestParams: RequestBuilders.TileRequest): ListenableFuture<TileBuilders.Tile> = scope.future {
        val repo = WearRepo.init(applicationContext)
        val counts = if (repo.paired.value) withTimeoutOrNull(8000) { runCatching { WearModel.counts(repo.api().threads()) }.getOrNull() } else null
        TileBuilders.Tile.Builder()
            .setResourcesVersion("1")
            .setFreshnessIntervalMillis(10 * 60 * 1000)
            .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout(repo.paired.value, counts)))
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

    private fun layout(paired: Boolean, counts: Pair<Int, Int>?): LayoutElementBuilders.LayoutElement {
        val open = ModifiersBuilders.Clickable.Builder().setId("open").setOnClick(
            ActionBuilders.LaunchAction.Builder().setAndroidActivity(
                ActionBuilders.AndroidActivity.Builder().setPackageName(packageName).setClassName(WearActivity::class.java.name).build(),
            ).build(),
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
            )
        }
        return LayoutElementBuilders.Box.Builder()
            .setWidth(expand()).setHeight(expand())
            .setModifiers(ModifiersBuilders.Modifiers.Builder().setClickable(open).build())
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
