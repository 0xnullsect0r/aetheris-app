// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.app.RemoteInput
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import android.speech.RecognizerIntent
import android.view.HapticFeedbackConstants
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import androidx.wear.compose.material3.Text
import androidx.wear.input.RemoteInputIntentHelper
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The "Ask Aetheris" tile: one big mic. Tap → [DictationActivity] → speech → the main
 * conversation (straight away, or the confirm screen unless Send dictation immediately is on).
 */
class AskTileService : TileService() {
    override fun onTileRequest(requestParams: RequestBuilders.TileRequest): ListenableFuture<TileBuilders.Tile> {
        val paired = WearRepo.init(applicationContext).paired.value
        val launch = ActionBuilders.LaunchAction.Builder().setAndroidActivity(
            ActionBuilders.AndroidActivity.Builder().setPackageName(packageName)
                .setClassName(if (paired) DictationActivity::class.java.name else WearActivity::class.java.name).build(),
        ).build()
        val click = ModifiersBuilders.Clickable.Builder().setId("ask").setOnClick(launch).build()
        val mic = LayoutElementBuilders.Box.Builder()
            .setWidth(dp(96f)).setHeight(dp(96f))
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
            .setModifiers(
                ModifiersBuilders.Modifiers.Builder()
                    .setClickable(click)
                    .setBackground(ModifiersBuilders.Background.Builder().setColor(argb(ACCENT)).setCorner(ModifiersBuilders.Corner.Builder().setRadius(dp(48f)).build()).build())
                    .setSemantics(ModifiersBuilders.Semantics.Builder().setContentDescription(if (paired) "Ask Aetheris by voice" else "Set up Aetheris").build())
                    .build(),
            )
            .addContent(LayoutElementBuilders.Image.Builder().setResourceId(MIC).setWidth(dp(44f)).setHeight(dp(44f)).build())
            .build()
        val col = LayoutElementBuilders.Column.Builder()
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .addContent(label("ASK AETHERIS", 12f, LABEL, bold = true))
            .addContent(LayoutElementBuilders.Spacer.Builder().setHeight(dp(12f)).build())
            .addContent(mic)
            .addContent(LayoutElementBuilders.Spacer.Builder().setHeight(dp(12f)).build())
            .addContent(label(if (paired) "Tap and speak" else "Set up from your phone", 14f, PAPER))
            .build()
        val root = LayoutElementBuilders.Box.Builder().setWidth(expand()).setHeight(expand()).addContent(col).build()
        return Futures.immediateFuture(
            TileBuilders.Tile.Builder().setResourcesVersion(RES)
                .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(root)).build(),
        )
    }

    override fun onTileResourcesRequest(requestParams: RequestBuilders.ResourcesRequest): ListenableFuture<ResourceBuilders.Resources> =
        Futures.immediateFuture(
            ResourceBuilders.Resources.Builder().setVersion(RES).addIdToImageMapping(
                MIC, ResourceBuilders.ImageResource.Builder().setAndroidResourceByResId(
                    ResourceBuilders.AndroidImageResourceByResId.Builder().setResourceId(R.drawable.ic_tile_mic).build(),
                ).build(),
            ).build(),
        )

    private fun label(s: String, size: Float, color: Int, bold: Boolean = false) = LayoutElementBuilders.Text.Builder()
        .setText(s)
        .setFontStyle(
            LayoutElementBuilders.FontStyle.Builder().setSize(sp(size)).setColor(argb(color))
                .setWeight(if (bold) LayoutElementBuilders.FONT_WEIGHT_BOLD else LayoutElementBuilders.FONT_WEIGHT_NORMAL).build(),
        ).build()

    private companion object {
        const val RES = "ask-1"
        const val MIC = "mic"
        const val ACCENT = 0xFF4AA8F5.toInt()
        const val PAPER = 0xFFB2AC94.toInt()
        const val LABEL = 0xFF8C8972.toInt()
    }
}

/**
 * Dictation straight into the main conversation (the Ask Aetheris tile): speech input at once,
 * then send (with a short "Sent" and a buzz) or, unless Send dictation immediately is on, the
 * app's confirm screen. Cancelling just closes it.
 */
class DictationActivity : ComponentActivity() {
    private var message by androidx.compose.runtime.mutableStateOf<String?>(null)

    private val speech = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        done(r.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull())
    }
    private val picker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        done(r.data?.let { RemoteInput.getResultsFromIntent(it) }?.getCharSequence("text")?.toString())
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val repo = WearRepo.init(this)
        setContent {
            Box(Modifier.fillMaxSize().background(Color.Black).padding(24.dp), contentAlignment = Alignment.Center) {
                message?.let { Text(it, color = Color(0xFFE2DAC2), fontSize = 16.sp, textAlign = TextAlign.Center, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
            }
        }
        if (!repo.paired.value) {
            startActivity(Intent(this, WearActivity::class.java))
            finish(); return
        }
        if (savedInstanceState != null) return
        try {
            speech.launch(
                Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_PROMPT, "Ask Aetheris"),
            )
        } catch (_: ActivityNotFoundException) {
            val i = RemoteInputIntentHelper.createActionRemoteInputIntent()
            RemoteInputIntentHelper.putRemoteInputsExtra(i, listOf(RemoteInput.Builder("text").setLabel("Ask Aetheris").build()))
            picker.launch(i)
        }
    }

    private fun done(said: String?) {
        val text = said?.trim()
        if (text.isNullOrEmpty()) { finish(); return }
        val repo = WearRepo.init(this)
        if (!repo.sendImmediately) {
            startActivity(Intent(this, WearActivity::class.java).putExtra(WearActivity.EXTRA_THREAD, "main").putExtra(WearActivity.EXTRA_DRAFT, text)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
            finish(); return
        }
        repo.send("main", text, null)
        window.decorView.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
        message = "Sent to Aetheris"
        lifecycleScope.launch { delay(1200); finish() }
    }
}
