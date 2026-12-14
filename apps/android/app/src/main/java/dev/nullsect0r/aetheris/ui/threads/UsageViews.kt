// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.threads

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.aetheris.core.Usage
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.UsageInfo
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeTextField
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.Hairline
import dev.nullsect0r.aetheris.ui.theme.IconAction
import dev.nullsect0r.aetheris.ui.theme.LabelRule
import dev.nullsect0r.aetheris.ui.theme.PrimaryButton
import dev.nullsect0r.aetheris.ui.theme.SecondaryButton
import dev.nullsect0r.aetheris.ui.theme.Square
import dev.nullsect0r.aetheris.ui.theme.TextAction
import dev.nullsect0r.aetheris.ui.theme.level
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.put

/** The top bar's usage chip: a level dot and the week's percent. */
@Composable
fun UsageChip(u: UsageInfo, onClick: () -> Unit) {
    val pct = Usage.percent(u)
    Row(
        Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClickLabel = "Weekly usage", onClick = onClick)
            .clearAndSetSemantics { contentDescription = "Weekly usage: " + if (u.known && u.used != null) "$pct used, ${Usage.levelWord(u.level)}" else "not known" }
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.border(1.dp, Ae.c.line).padding(horizontal = 7.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(7.dp).background(if (u.known) Ae.c.level(u.level) else Ae.c.label))
            Spacer(Modifier.width(6.dp))
            Text(pct, style = AeType.monoSmall, color = Ae.c.bone)
        }
    }
}

/** A thin bar of [used]% with a 2 dp marker at the pace ([budget]%). */
@Composable
private fun PaceBar(u: UsageInfo) {
    BoxWithConstraints(Modifier.fillMaxWidth().height(14.dp).clearAndSetSemantics { }) {
        val w = maxWidth
        Box(Modifier.align(Alignment.CenterStart).fillMaxWidth().height(4.dp).background(Ae.c.ink3))
        Box(Modifier.align(Alignment.CenterStart).width(w * Usage.fraction(u.used)).height(4.dp).background(Ae.c.level(u.level)))
        if (u.budget != null) {
            Box(Modifier.offset(x = (w * Usage.fraction(u.budget) - 1.dp).coerceAtLeast(0.dp)).width(2.dp).fillMaxHeight().background(Ae.c.bone))
        }
    }
}

/** Bottom sheets are dark, square, edged. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Sheet(onDismiss: () -> Unit, content: @Composable () -> Unit) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        shape = Square, containerColor = Ae.c.ink2, scrimColor = Ae.c.scrim,
        dragHandle = { Box(Modifier.padding(vertical = 10.dp).width(32.dp).height(3.dp).background(Ae.c.lineStrong)) },
    ) { content() }
}

/** "Weekly usage": what's used against the pace, the cap, the queue, overrides and the controls. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UsageSheet(u: UsageInfo, threads: List<ThreadInfo>, onDismiss: () -> Unit, onPriorities: () -> Unit) {
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var setting by remember { mutableStateOf(false) }
    var overriding by remember { mutableStateOf(false) }
    // Re-read on open: the usage rides on the thread list.
    LaunchedEffect(Unit) { Repo.refreshThreads() }
    fun act(action: String, extra: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit = {}) {
        scope.launch {
            busy = true
            error = Repo.usage(action, extra).exceptionOrNull()?.let(Repo::describe)
            busy = false
        }
    }
    val now = System.currentTimeMillis() / 1000.0
    Sheet(onDismiss) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 24.dp).navigationBarsPadding()) {
            Text("Weekly usage", style = AeType.title(20.sp), color = Ae.c.bone)
            Spacer(Modifier.height(16.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(if (u.known && u.used != null) "${Usage.percent(u)} used" else "Not known yet", style = AeType.title(32.sp), color = Ae.c.bone)
            }
            Spacer(Modifier.height(10.dp))
            if (u.known) {
                PaceBar(u)
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(7.dp).background(Ae.c.level(u.level)))
                    Spacer(Modifier.width(8.dp))
                    Text(Usage.levelWord(u.level), style = AeType.smallStrong, color = Ae.c.level(u.level))
                    u.budget?.let { Text("  ·  pace ${it.toInt()}%", style = AeType.small, color = Ae.c.label) }
                }
            }
            Spacer(Modifier.height(12.dp))
            Usage.resets(u.resetsAt)?.let { Text(it, style = AeType.small, color = Ae.c.paper) }
            u.fable?.let { Text("Fable ${it.toInt()}% used", style = AeType.small, color = Ae.c.paper) }
            if (u.maxRunning > 0) Text(Usage.agents(u.maxRunning), style = AeType.small, color = Ae.c.paper)
            u.error?.let { Spacer(Modifier.height(8.dp)); Text(it, style = AeType.small, color = Ae.c.danger) }

            if (u.queue.isNotEmpty()) {
                LabelRule("Queued (${u.queue.size})", Modifier.padding(top = 20.dp, bottom = 4.dp))
                u.queue.forEach { q ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                        Text(listOfNotNull(q.project ?: q.kind, q.why).joinToString(" · "), style = AeType.small, color = Ae.c.bone, modifier = Modifier.weight(1f))
                    }
                }
                TextAction("Clear queue", { act("clear-queue") }, color = Ae.c.danger)
            }
            if (u.overrides.isNotEmpty()) {
                LabelRule("Overrides", Modifier.padding(top = 20.dp, bottom = 4.dp))
                u.overrides.entries.sortedBy { it.value }.forEach { (p, until) ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("$p · ${Usage.until(until, now)}", style = AeType.small, color = Ae.c.bone, modifier = Modifier.weight(1f))
                        IconAction(AeIcons.Close, "Remove the override for $p", { act("clear-override") { put("project", p) } }, tint = Ae.c.paper)
                    }
                }
            }

            error?.let { Spacer(Modifier.height(12.dp)); Text(it, style = AeType.small, color = Ae.c.danger) }
            Spacer(Modifier.height(20.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SecondaryButton("Refresh", { act("refresh") }, enabled = !busy, icon = AeIcons.Refresh)
                SecondaryButton("Set usage…", { setting = true }, enabled = !busy)
                SecondaryButton("Override a project…", { overriding = true }, enabled = !busy)
                SecondaryButton("Priority projects…", onPriorities, enabled = !busy)
            }
        }
    }
    if (setting) SetUsageDialog(u.used, onDismiss = { setting = false }) { p -> setting = false; act("set") { put("percent", p) } }
    if (overriding) OverrideDialog(threads, onDismiss = { overriding = false }) { p, h ->
        overriding = false; act("override") { put("project", p); put("hours", h) }
    }
}

@Composable
private fun AeDialog(title: String, onDismiss: () -> Unit, confirm: @Composable () -> Unit, content: @Composable () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss, shape = Square, containerColor = Ae.c.ink2, modifier = Modifier.border(1.dp, Ae.c.lineStrong),
        title = { Text(title, style = AeType.title(20.sp), color = Ae.c.bone) },
        text = content, confirmButton = confirm,
        dismissButton = { TextAction("Cancel", onDismiss, color = Ae.c.paper) },
    )
}

@Composable
private fun SetUsageDialog(current: Double?, onDismiss: () -> Unit, onSet: (Double) -> Unit) {
    var text by remember { mutableStateOf("") }
    val value = Usage.parsePercent(text)
    AeDialog("Set usage", onDismiss, confirm = { TextAction("Set", { value?.let(onSet) }, color = if (value != null) Ae.c.accentBright else Ae.c.label) }) {
        AeTextField(
            "Week used (%)", text, { text = it.take(5) },
            placeholder = current?.toInt()?.toString(),
            error = if (text.isNotBlank() && value == null) "A number from 0 to 100" else null,
            hint = "What Claude's usage page shows for this week.",
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
        )
    }
}

@Composable
private fun OverrideDialog(threads: List<ThreadInfo>, onDismiss: () -> Unit, onOverride: (String, Int) -> Unit) {
    val projects = remember(threads) { Usage.rows(emptyList(), threads).filter { !it.archived } }
    var pick by remember { mutableStateOf(projects.firstOrNull()?.key) }
    var hours by remember { mutableStateOf(24) }
    AeDialog("Override a project", onDismiss, confirm = { TextAction("Override", { pick?.let { onOverride(it, hours) } }) }) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Text("Lets it keep working whatever the budget says, for a while.", style = AeType.small, color = Ae.c.paper)
            Spacer(Modifier.height(8.dp))
            projects.forEach { r ->
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 44.dp).selectable(pick == r.key, role = Role.RadioButton) { pick = r.key },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(pick == r.key, null, colors = RadioButtonDefaults.colors(selectedColor = Ae.c.accentBright, unselectedColor = Ae.c.lineStrong))
                    Spacer(Modifier.width(12.dp))
                    Text(r.title, style = AeType.body, color = Ae.c.bone)
                }
            }
            Spacer(Modifier.height(12.dp))
            Text("FOR", style = AeType.label, color = Ae.c.label)
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(2, 8, 24).forEach { h ->
                    val on = hours == h
                    Box(
                        Modifier.heightIn(min = 40.dp).border(1.dp, if (on) Ae.c.accentBright else Ae.c.lineStrong)
                            .background(if (on) Ae.c.ink3 else Ae.c.ink2)
                            .selectable(on, role = Role.RadioButton) { hours = h }.padding(horizontal = 14.dp),
                        contentAlignment = Alignment.Center,
                    ) { Text("$h h", style = AeType.control, color = if (on) Ae.c.accentBright else Ae.c.bone) }
                }
            }
        }
    }
}

/**
 * Priority projects: an ordered multi-select. Checked ones sit at the top in priority order with
 * move up/down; the rest below (archived greyed). Save posts the order (even empty).
 */
@Composable
fun PrioritySheet(u: UsageInfo, threads: List<ThreadInfo>, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var order by remember { mutableStateOf(u.priorityProjects) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val rows = remember(order, threads) { Usage.rows(order, threads) }
    Sheet(onDismiss) {
        Column(Modifier.fillMaxWidth().padding(bottom = 16.dp).navigationBarsPadding()) {
            Column(Modifier.padding(horizontal = 20.dp)) {
                Text("Priority projects", style = AeType.title(20.sp), color = Ae.c.bone)
                Spacer(Modifier.height(6.dp))
                Text("Priority projects keep working when the weekly budget runs low, in this order.", style = AeType.small, color = Ae.c.paper)
                Spacer(Modifier.height(12.dp))
            }
            Hairline()
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                if (rows.isEmpty()) Text("No projects yet.", style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(20.dp))
                rows.forEachIndexed { i, r ->
                    val n = if (r.checked) order.indexOf(r.key) else -1
                    PriorityRow(
                        r, n, first = n == 0, last = n == order.size - 1,
                        onToggle = { order = Usage.toggle(order, r.key) },
                        onUp = { order = Usage.moveUp(order, r.key) },
                        onDown = { order = Usage.moveDown(order, r.key) },
                    )
                    if (r.checked && rows.getOrNull(i + 1)?.checked == false) Hairline(color = Ae.c.lineStrong) else Hairline()
                }
            }
            error?.let { Text(it, style = AeType.small, color = Ae.c.danger, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) }
            Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                TextAction("Cancel", onDismiss, color = Ae.c.paper)
                PrimaryButton("Save", {
                    scope.launch {
                        busy = true
                        val r = Repo.usage("priorities") { put("projects", JsonArray(order.map { JsonPrimitive(it) })) }
                        busy = false
                        r.onSuccess { onDismiss() }.onFailure { error = Repo.describe(it) }
                    }
                }, enabled = !busy)
            }
        }
    }
}

@Composable
private fun PriorityRow(r: Usage.Row, n: Int, first: Boolean, last: Boolean, onToggle: () -> Unit, onUp: () -> Unit, onDown: () -> Unit) {
    val fg = if (r.archived && !r.checked) Ae.c.label else Ae.c.bone
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).heightIn(min = 52.dp)
                .toggleable(r.checked, role = Role.Checkbox, onValueChange = { onToggle() })
                .semantics { if (r.checked) contentDescription = "${r.title}, priority ${n + 1}" }
                .padding(start = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(r.checked, null, colors = CheckboxDefaults.colors(checkedColor = Ae.c.accent, uncheckedColor = Ae.c.lineStrong, checkmarkColor = Ae.c.ink))
            Spacer(Modifier.width(10.dp))
            if (r.checked) { Text("${n + 1}", style = AeType.monoSmall, color = Ae.c.accentBright, modifier = Modifier.width(20.dp)) }
            Text(r.title, style = AeType.name.copy(fontSize = 15.sp), color = fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (r.archived) Text("ARCHIVED", style = AeType.label, color = Ae.c.label, modifier = Modifier.padding(horizontal = 8.dp))
        }
        if (r.checked) {
            Arrow(AeIcons.ChevronDown, "Move ${r.title} up", !first, up = true, onUp)
            Arrow(AeIcons.ChevronDown, "Move ${r.title} down", !last, up = false, onDown)
        }
    }
}

@Composable
private fun Arrow(icon: ImageVector, description: String, enabled: Boolean, up: Boolean, onClick: () -> Unit) {
    // At the ends there's nowhere to move: an empty slot keeps the column aligned.
    if (!enabled) Spacer(Modifier.size(48.dp))
    else IconAction(icon, description, onClick, Modifier.rotate(if (up) 180f else 0f), tint = Ae.c.paper)
}

/** The first-run question at the top of the list. */
@Composable
fun PriorityNudge(onChoose: () -> Unit, onLater: () -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().border(1.dp, Ae.c.lineStrong).background(Ae.c.ink2).padding(start = 16.dp, end = 8.dp, top = 14.dp, bottom = 4.dp)) {
        Text("Which projects matter most?", style = AeType.bodyStrong, color = Ae.c.bone)
        Spacer(Modifier.height(4.dp))
        Text("Priority projects keep working when the weekly budget runs low.", style = AeType.small, color = Ae.c.paper, modifier = Modifier.padding(end = 8.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextAction("Not now", onLater, color = Ae.c.paper)
            TextAction("Choose", onChoose)
        }
    }
}
