// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.MonochromaticImage
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.SuspendingComplicationDataSourceService
import kotlinx.coroutines.withTimeoutOrNull

/** The tile and the complication: asks the system to redraw them when the numbers change. */
object Surfaces {
    fun update(ctx: Context) {
        runCatching { TileService.getUpdater(ctx).requestUpdate(AetherisTileService::class.java) }
        runCatching { TileService.getUpdater(ctx).requestUpdate(AskTileService::class.java) }
        runCatching { ComplicationDataSourceUpdateRequester.create(ctx, ComponentName(ctx, QuestionsComplicationService::class.java)).requestUpdateAll() }
    }

    /** Opens the app (or, with [thread] and [qid], that question). */
    fun open(ctx: Context, thread: String? = null, qid: String? = null): PendingIntent {
        val i = Intent(ctx, WearActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        if (thread != null) i.putExtra(WearActivity.EXTRA_THREAD, thread)
        if (qid != null) i.putExtra(WearActivity.EXTRA_QID, qid)
        return PendingIntent.getActivity(ctx, (thread + qid).hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
}

/**
 * Complication: waiting questions (SHORT_TEXT: the number, with the mark as a monochrome icon) or
 * the summary (LONG_TEXT: "1 question · 2 working"). Tap opens the app. Refreshed every 15
 * minutes and whenever the app sees the numbers change; offline it shows the cached numbers.
 */
class QuestionsComplicationService : SuspendingComplicationDataSourceService() {
    private fun icon() = MonochromaticImage.Builder(Icon.createWithResource(this, R.drawable.ic_stat_aetheris)).build()

    private fun data(type: ComplicationType, counts: Pair<Int, Int>?): ComplicationData? = when (type) {
        ComplicationType.SHORT_TEXT -> {
            val n = counts?.second
            ShortTextComplicationData.Builder(
                PlainComplicationText.Builder(n?.toString() ?: "–").build(),
                PlainComplicationText.Builder(if (n == null) "Aetheris" else "$n questions waiting in Aetheris").build(),
            )
                .setTitle(PlainComplicationText.Builder("ASK").build())
                .setMonochromaticImage(icon())
                .setTapAction(Surfaces.open(this))
                .build()
        }
        ComplicationType.LONG_TEXT -> {
            val text = counts?.let { WearModel.longText(it) } ?: "Aetheris"
            LongTextComplicationData.Builder(
                PlainComplicationText.Builder(text).build(),
                PlainComplicationText.Builder("Aetheris: $text").build(),
            )
                .setTitle(PlainComplicationText.Builder("Aetheris").build())
                .setMonochromaticImage(icon())
                .setTapAction(Surfaces.open(this))
                .build()
        }
        else -> null
    }

    override fun getPreviewData(type: ComplicationType): ComplicationData? = data(type, 2 to 1)

    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData? {
        val repo = WearRepo.init(applicationContext)
        val counts = if (!repo.paired.value) null else
            withTimeoutOrNull(8000) { runCatching { WearModel.counts(repo.api().threads()) }.getOrNull() }
                ?: WearCache.loadHome()?.let { WearModel.counts(it.threads) }
        return data(request.complicationType, counts)
    }
}
