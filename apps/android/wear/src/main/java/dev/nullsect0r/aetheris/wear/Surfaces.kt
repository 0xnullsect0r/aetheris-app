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
 * Complication: waiting questions (SHORT_TEXT, with the mark as a monochrome icon). Tap opens the
 * app. Refreshed every 15 minutes and whenever the app sees the numbers change.
 */
class QuestionsComplicationService : SuspendingComplicationDataSourceService() {
    private fun data(n: Int?): ComplicationData {
        val text = n?.toString() ?: "–"
        return ShortTextComplicationData.Builder(
            PlainComplicationText.Builder(text).build(),
            PlainComplicationText.Builder(if (n == null) "Aetheris" else "$n questions waiting in Aetheris").build(),
        )
            .setTitle(PlainComplicationText.Builder("ASK").build())
            .setMonochromaticImage(MonochromaticImage.Builder(Icon.createWithResource(this, R.drawable.ic_stat_aetheris)).build())
            .setTapAction(Surfaces.open(this))
            .build()
    }

    override fun getPreviewData(type: ComplicationType): ComplicationData? = if (type == ComplicationType.SHORT_TEXT) data(1) else null

    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData? {
        if (request.complicationType != ComplicationType.SHORT_TEXT) return null
        val repo = WearRepo.init(applicationContext)
        val n = if (repo.paired.value) withTimeoutOrNull(8000) { runCatching { WearModel.counts(repo.api().threads()).second }.getOrNull() } else null
        return data(n)
    }
}
