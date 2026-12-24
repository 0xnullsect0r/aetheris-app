// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.PrimaryButton
import dev.nullsect0r.aetheris.ui.theme.PulseDot
import dev.nullsect0r.aetheris.ui.theme.SecondaryButton
import dev.nullsect0r.aetheris.ui.theme.TextAction
import dev.nullsect0r.aetheris.ui.theme.reducedMotion

/**
 * The assistant sheet (docs/PLAN-ASSISTANT.md, decision 2): a scrim, and at the bottom the orb, what Ari said and what
 * Aetheris is saying, a confirmation's Yes/No, and "Open in app". The same sheet serves the voice-interaction session
 * (over the lock screen) and AssistActivity. A tap on the scrim closes it.
 */
@Composable
fun AssistSheet(c: Conversation, onDismiss: () -> Unit) {
    val s by c.state.collectAsState()
    // A tap on the backdrop closes the sheet, but not in its first 1.5 s: a hand on the phone as the wake word opens
    // it closed the session before Ari could speak (2026-12-23).
    val shownAt = remember { android.os.SystemClock.elapsedRealtime() }
    Box(
        Modifier.fillMaxSize().background(Ae.c.scrim)
            .clickable(remember { MutableInteractionSource() }, null) {
                if (android.os.SystemClock.elapsedRealtime() - shownAt > 1_500) onDismiss()
            },
        contentAlignment = Alignment.BottomCenter,
    ) {
        Column(
            Modifier.fillMaxWidth().background(Ae.c.ink).border(1.dp, Ae.c.lineStrong)
                .clickable(remember { MutableInteractionSource() }, null) {}   // taps on the sheet stay on it
                .navigationBarsPadding().padding(horizontal = 20.dp, vertical = 20.dp).animateContentSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(label(s.phase), style = AeType.label, color = Ae.c.label, modifier = Modifier.weight(1f))
                if (s.phase != Phase.FAILED) s.note?.let { Text(it, style = AeType.monoSmall, color = Ae.c.warn) }
            }
            Spacer(Modifier.height(16.dp))
            Orb(s.phase, s.level, Modifier.size(88.dp).clickable { c.interrupt() })
            Spacer(Modifier.height(16.dp))
            Column(Modifier.fillMaxWidth().heightIn(max = 280.dp).verticalScroll(rememberScrollState())) {
                if (s.heard.isNotBlank()) Text("“${s.heard}”", style = AeType.small, color = Ae.c.paper)
                if (s.reply.isNotBlank()) {
                    Spacer(Modifier.height(8.dp))
                    Text(s.reply, style = AeType.body, color = Ae.c.bone, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                }
                if (s.phase == Phase.FAILED) {
                    Spacer(Modifier.height(12.dp))
                    Text(s.note ?: "Something went wrong.", style = AeType.bodyStrong, color = Ae.c.danger)
                    Spacer(Modifier.height(12.dp))
                    PrimaryButton("Try again", { c.retry() }, Modifier.fillMaxWidth())
                }
                s.question?.let {
                    Spacer(Modifier.height(12.dp))
                    Text(it, style = AeType.bodyStrong, color = Ae.c.bone)
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        PrimaryButton("Yes", { c.answer(true) }, Modifier.weight(1f))
                        SecondaryButton("No", { c.answer(false) }, Modifier.weight(1f))
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                TextAction("Open in app", { c.openInApp() })
                Spacer(Modifier.weight(1f))
                TextAction("Close", onDismiss, color = Ae.c.label)
            }
            // What Aetheris is doing right now, until the reply is spoken (one small line at the bottom).
            s.doing?.let { d ->
                Row(Modifier.fillMaxWidth().padding(top = 6.dp).semantics { liveRegion = LiveRegionMode.Polite },
                    verticalAlignment = Alignment.CenterVertically) {
                    PulseDot(Ae.c.accentBright, pulse = true, size = 6.dp)
                    Spacer(Modifier.width(8.dp))
                    Text(d, style = AeType.monoSmall, color = Ae.c.label)
                }
            }
        }
    }
}

private fun label(p: Phase) = when (p) {
    Phase.LISTENING -> "LISTENING"
    Phase.HEARING -> "LISTENING"
    Phase.TRANSCRIBING, Phase.THINKING -> "THINKING"
    Phase.SPEAKING -> "AETHERIS"
    Phase.CONFIRMING -> "CONFIRM"
    Phase.UNLOCKING -> "UNLOCK YOUR PHONE"
    Phase.FAILED -> "SOMETHING WENT WRONG"
    Phase.CLOSED -> ""
}

/** The orb: a ring that follows the mic level while listening, breathes while thinking, glows while speaking. */
@Composable
private fun Orb(phase: Phase, level: Float, modifier: Modifier) {
    val still = reducedMotion()
    val t = rememberInfiniteTransition(label = "orb")
    val breath by t.animateFloat(0.85f, 1f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "breath")
    val lvl by animateFloatAsState(level, tween(90), label = "level")
    val accent = Ae.c.accent
    val bright = Ae.c.accentBright
    val line = Ae.c.lineStrong
    Canvas(modifier) {
        val r = size.minDimension / 2
        val scale = when (phase) {
            Phase.LISTENING, Phase.HEARING -> 0.55f + 0.45f * lvl
            Phase.TRANSCRIBING, Phase.THINKING, Phase.UNLOCKING -> if (still) 0.8f else 0.7f * breath
            Phase.SPEAKING, Phase.CONFIRMING -> if (still) 0.85f else 0.8f + 0.05f * breath
            Phase.CLOSED, Phase.FAILED -> 0.5f
        }
        drawCircle(line, r, style = Stroke(1.dp.toPx()))
        drawCircle(if (phase == Phase.SPEAKING) bright else accent, r * scale, alpha = 0.25f)
        drawCircle(if (phase == Phase.HEARING || phase == Phase.SPEAKING) bright else accent, r * scale * 0.6f)
    }
}
