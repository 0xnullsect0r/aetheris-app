// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.nullsect0r.aetheris.core.Gerunds
import dev.nullsect0r.aetheris.core.LiveTurn
import dev.nullsect0r.aetheris.core.PrettyJson
import dev.nullsect0r.aetheris.core.ThinkingStep
import dev.nullsect0r.aetheris.core.ToolStep
import dev.nullsect0r.aetheris.core.TurnItem
import dev.nullsect0r.aetheris.core.Receipts
import dev.nullsect0r.aetheris.core.TurnSummary
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.TurnSpinner
import dev.nullsect0r.aetheris.ui.theme.reducedMotion
import kotlinx.coroutines.delay

/** How much of a long tool input/output is drawn before "Show all". */
private const val CLIP = 6000

/**
 * A turn's activity, Claude Code style. Running: spinner, a whimsical gerund, elapsed seconds,
 * the latest tool call, and (behind a chevron) the thinking as it streams. Finished: one tappable
 * summary line that opens the full timeline.
 */
@Composable
fun TurnView(turn: TurnItem, live: LiveTurn?, showThinking: Boolean) {
    if (turn.running) RunningTurn(turn, live, showThinking) else FinishedTurn(turn)
}

@Composable
private fun RunningTurn(turn: TurnItem, live: LiveTurn?, showThinking: Boolean) {
    var open by rememberSaveable(turn.key) { mutableStateOf(showThinking) }
    // Elapsed time from when this phone first saw the turn, or its server start if earlier on screen.
    val seenAt = remember(turn.key) { System.currentTimeMillis() }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(turn.key) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val startMs = (turn.ts * 1000).toLong().takeIf { it in 1..now } ?: seenAt
    val elapsed = ((now - startMs) / 1000).coerceAtLeast(0)
    val word = Gerunds.at(elapsed)
    // No new events for 2 min: stop claiming progress (core/Receipts.kt).
    val stalled = Receipts.stallText(maxOf(turn.lastTs, live?.lastTs ?: 0.0), turn.openTool, now / 1000.0)
    val thinking = remember(turn.steps, live) {
        (turn.thinkingSteps.map { it.text } + listOfNotNull(live?.thinkingText?.takeIf { it.isNotBlank() })).joinToString("\n\n")
    }
    val last = turn.lastCall()
    val hasThinking = thinking.isNotBlank()
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp)
                .clickable(enabled = hasThinking, role = Role.Button, onClickLabel = if (open) "Hide thinking" else "Show thinking") { open = !open }
                .semantics(mergeDescendants = true) {
                    contentDescription = (stalled ?: "Working") + ", ${TurnSummary.duration(elapsed.toDouble())}" + (turn.label?.takeIf { it.isNotBlank() }?.let { ", $it" } ?: "")
                    if (hasThinking) stateDescription = if (open) "Thinking shown" else "Thinking hidden"
                },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (stalled != null) Text("·", style = AeType.mono, color = Ae.c.label, modifier = Modifier.width(16.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
            else TurnSpinner(size = 16.dp)
            Spacer(Modifier.width(12.dp))
            if (stalled != null) Text(stalled, style = AeType.monoSmall, color = Ae.c.label)
            else Text("$word…", style = AeType.name.copy(fontSize = AeType.mono.fontSize * 1.1f), color = Ae.c.accentBright)
            if (stalled == null) {
                Spacer(Modifier.width(10.dp))
                Text(TurnSummary.duration(elapsed.toDouble()), style = AeType.monoSmall, color = Ae.c.label)
            }
            if (!turn.label.isNullOrBlank()) {
                Text(" · ${turn.label}", style = AeType.monoSmall, color = Ae.c.label, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            } else Spacer(Modifier.weight(1f))
            if (hasThinking) Chevron(open, "thinking")
        }
        if (last != null) {
            Row(Modifier.padding(start = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("⎿", style = AeType.mono, color = Ae.c.label)
                Spacer(Modifier.width(10.dp))
                Icon(kindIcon(last.kind), null, Modifier.size(14.dp), tint = Ae.c.paper)
                Spacer(Modifier.width(6.dp))
                Text(
                    last.name + (last.summary.takeIf { it.isNotBlank() }?.let { "  $it" } ?: ""),
                    style = AeType.monoSmall, color = Ae.c.paper, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Reveal(open && hasThinking) {
            ThinkingText(thinking, Modifier.padding(top = 4.dp, bottom = 8.dp).semantics { liveRegion = LiveRegionMode.Polite })
        }
    }
}

@Composable
private fun FinishedTurn(turn: TurnItem) {
    var open by rememberSaveable(turn.key) { mutableStateOf(false) }
    val summary = turn.summary()
    val hasDetail = turn.steps.isNotEmpty()
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 44.dp)
                .clickable(enabled = hasDetail, role = Role.Button, onClickLabel = if (open) "Hide activity" else "Show activity") { open = !open }
                .semantics(mergeDescendants = true) { if (hasDetail) stateDescription = if (open) "Expanded" else "Collapsed" },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("✻", style = AeType.mono, color = if (turn.end?.status == "error") Ae.c.danger else Ae.c.label)
            Spacer(Modifier.width(10.dp))
            Text(summary, style = AeType.monoSmall, color = Ae.c.paper, modifier = Modifier.weight(1f, fill = false))
            if (hasDetail) { Spacer(Modifier.width(4.dp)); Chevron(open, null) }
        }
        Reveal(open) { Timeline(turn) }
    }
}

@Composable
private fun Chevron(open: Boolean, label: String?) {
    val still = reducedMotion()
    val angle by animateFloatAsState(if (open) 180f else 0f, label = "chev")
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (label != null) Text(label, style = AeType.monoSmall, color = Ae.c.label)
        Icon(AeIcons.ChevronDown, null, Modifier.size(18.dp).rotate(if (still) (if (open) 180f else 0f) else angle), tint = Ae.c.label)
    }
}

@Composable
private fun Reveal(visible: Boolean, content: @Composable () -> Unit) {
    if (reducedMotion()) { if (visible) content(); return }
    AnimatedVisibility(visible, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) { content() }
}

@Composable
private fun ThinkingText(text: String, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        Box(Modifier.width(1.dp).fillMaxHeight().background(Ae.c.lineStrong))
        Spacer(Modifier.width(12.dp))
        SelectionContainer { Text(text, style = AeType.small, color = Ae.c.paper) }
    }
}

/** The expanded turn: thinking blocks and every tool call, sub-agent calls nested. */
@Composable
private fun Timeline(turn: TurnItem) {
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(start = 5.dp, bottom = 8.dp)) {
        Box(Modifier.width(1.dp).fillMaxHeight().background(Ae.c.line))
        Column(Modifier.padding(start = 12.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            turn.steps.forEach { s ->
                when (s) {
                    is ThinkingStep -> ThinkingBlock(s)
                    is ToolStep -> ToolCallView(s, 0)
                }
            }
            turn.end?.let { e ->
                val bits = listOfNotNull(
                    "Total ${TurnSummary.duration(e.seconds)}".takeIf { e.seconds > 0 },
                    e.costUsd?.let { "$" + String.format(java.util.Locale.US, "%.2f", it) + " session" },
                    when (e.status) { "interrupted" -> "interrupted"; "error" -> "ended with an error"; else -> null },
                )
                if (bits.isNotEmpty()) Text(bits.joinToString(" · "), style = AeType.monoSmall, color = Ae.c.label, modifier = Modifier.padding(top = 6.dp))
            }
        }
    }
}

@Composable
private fun ThinkingBlock(s: ThinkingStep) {
    var open by rememberSaveable("think${s.block}${s.text.length}") { mutableStateOf(false) }
    Column {
        StepHeader(AeIcons.Brain, "Thinking", if (s.seconds > 0) TurnSummary.duration(s.seconds) else null, open, null) { open = !open }
        Reveal(open) { ThinkingText(s.text, Modifier.padding(start = 26.dp, bottom = 8.dp)) }
    }
}

fun kindIcon(kind: String): ImageVector = when (kind) {
    "bash" -> AeIcons.Terminal
    "mcp" -> AeIcons.Plug
    "agent" -> AeIcons.Agent
    else -> AeIcons.Wrench
}

@Composable
private fun StepHeader(icon: ImageVector, name: String, summary: String?, open: Boolean, error: Boolean?, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = Role.Button, onClickLabel = if (open) "Hide details" else "Show details") { onClick() }
            .semantics(mergeDescendants = true) { stateDescription = if (open) "Expanded" else "Collapsed" },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(16.dp), tint = if (error == true) Ae.c.danger else Ae.c.paper)
        Spacer(Modifier.width(10.dp))
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(name, style = AeType.monoSmall.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Bold), color = Ae.c.bone, maxLines = 1)
            if (!summary.isNullOrBlank()) {
                Spacer(Modifier.width(8.dp))
                Text(summary, style = AeType.monoSmall, color = Ae.c.paper, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (error == true) Text("ERROR", style = AeType.label, color = Ae.c.danger)
        Icon(AeIcons.ChevronDown, null, Modifier.size(16.dp).rotate(if (open) 180f else 0f), tint = Ae.c.label)
    }
}

@Composable
private fun ToolCallView(s: ToolStep, depth: Int) {
    var open by rememberSaveable(s.callId) { mutableStateOf(false) }
    Column {
        StepHeader(kindIcon(s.kind), s.name, s.summary, open, s.result?.isError) { open = !open }
        Reveal(open) {
            Column(Modifier.padding(start = 26.dp, bottom = 10.dp, top = 2.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val cmd = s.command
                if (s.isBash && cmd != null) {
                    Clipped("$ $cmd") { CodeBlock(it, terminal = true) }
                } else if (s.input.isNotEmpty()) {
                    Clipped(remember(s.input) { PrettyJson.format(s.input) }) { CodeBlock(it, "input") }
                }
                val r = s.result
                when {
                    r == null -> Text("No result yet", style = AeType.monoSmall, color = Ae.c.label)
                    r.output.isBlank() -> Text(if (r.isError) "Failed with no output" else "No output", style = AeType.monoSmall, color = if (r.isError) Ae.c.danger else Ae.c.label)
                    else -> Clipped(r.output) { CodeBlock(it, if (r.isError) "error" else "output", color = if (r.isError) Ae.c.danger else Ae.c.bone) }
                }
                // A tool that read an image file (data.attachments on the result).
                if (r != null && r.attachments.isNotEmpty()) AttachmentImages(r.attachments, small = true)
                if (r?.truncated == true) Text("Output cut at 64 KB by the backend", style = AeType.monoSmall, color = Ae.c.label)
            }
        }
        if (s.children.isNotEmpty()) {
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(start = 7.dp)) {
                Box(Modifier.width(1.dp).fillMaxHeight().background(Ae.c.lineStrong))
                Column(Modifier.padding(start = 12.dp).weight(1f)) {
                    s.children.forEach { ToolCallView(it, depth + 1) }
                }
            }
        }
    }
}

/** Long text is drawn clipped, with a button for the rest. */
@Composable
private fun Clipped(text: String, content: @Composable (String) -> Unit) {
    var all by remember(text) { mutableStateOf(false) }
    if (text.length <= CLIP || all) { content(text); return }
    Column {
        content(text.take(CLIP) + "\n…")
        Text(
            "Show all (${text.length / 1024} KB)", style = AeType.control, color = Ae.c.accentBright,
            modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { all = true }.padding(vertical = 14.dp),
        )
    }
}

/**
 * The working row without a turn: the worker is running but the timeline holds no open turn (it
 * began before the replay window, or turn_start was missed). Spinner, a gerund and the worker's own
 * activity line; the real turn replaces it as soon as its events arrive.
 */
@Composable
fun LiveWorkingRow(activity: String, label: String?) {
    val seenAt = remember { System.currentTimeMillis() }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val word = Gerunds.at((now - seenAt) / 1000)
    Column(
        Modifier.fillMaxWidth().padding(vertical = 4.dp)
            .semantics(mergeDescendants = true) { contentDescription = "Working" + (activity.takeIf { it.isNotBlank() }?.let { ", $it" } ?: "") },
    ) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            TurnSpinner(size = 16.dp)
            Spacer(Modifier.width(12.dp))
            Text("$word…", style = AeType.name.copy(fontSize = AeType.mono.fontSize * 1.1f), color = Ae.c.accentBright)
            if (!label.isNullOrBlank()) {
                Spacer(Modifier.width(10.dp))
                Text(label, style = AeType.monoSmall, color = Ae.c.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (activity.isNotBlank()) {
            Row(Modifier.padding(start = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("⎿", style = AeType.mono, color = Ae.c.label)
                Spacer(Modifier.width(10.dp))
                Text(activity, style = AeType.monoSmall, color = Ae.c.paper, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** The quiet last line while the worker waits on background work ("Waiting on background work: cargo test"). */
@Composable
fun BackgroundFooter(text: String) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 6.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        dev.nullsect0r.aetheris.ui.theme.PulseDot(Ae.c.accent, pulse = true, size = 6.dp, slow = true)
        Spacer(Modifier.width(10.dp))
        Text(text, style = AeType.monoSmall, color = Ae.c.label, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}
