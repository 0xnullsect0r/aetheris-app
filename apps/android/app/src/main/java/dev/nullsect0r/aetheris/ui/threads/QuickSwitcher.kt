// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.threads

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.nullsect0r.aetheris.core.QuickSwitch
import dev.nullsect0r.aetheris.core.RunStates
import dev.nullsect0r.aetheris.core.WorkerWords
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.Hairline
import dev.nullsect0r.aetheris.ui.theme.IconAction

/**
 * Jump to thread: type a few letters of a project, Enter (or tap) opens it. Empty: main, the
 * threads waiting on you, then the rest. Archived projects come last but can be found.
 */
@Composable
fun QuickSwitcher(threads: List<ThreadInfo>, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    val all = remember(threads) { if (threads.none { it.isMain }) listOf(ThreadInfo("main", "main", "Aetheris")) + threads else threads }
    val shown = remember(all, query) { QuickSwitch.filter(all, query) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Dialog(onDismiss, DialogProperties(usePlatformDefaultWidth = false)) {
        Column(
            Modifier.fillMaxWidth().statusBarsPadding().imePadding().padding(horizontal = 12.dp, vertical = 12.dp)
                .border(1.dp, Ae.c.lineStrong).background(Ae.c.ink2),
        ) {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(AeIcons.Search, null, Modifier.size(18.dp), tint = Ae.c.label)
                Spacer(Modifier.width(12.dp))
                BasicTextField(
                    query, { query = it },
                    Modifier.weight(1f).focusRequester(focus).semantics { contentDescription = "Jump to thread" },
                    singleLine = true,
                    textStyle = AeType.body.copy(color = Ae.c.bone),
                    cursorBrush = SolidColor(Ae.c.accentBright),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { shown.firstOrNull()?.let { onPick(it.id) } }),
                    decorationBox = { inner -> Box { if (query.isEmpty()) Text("Jump to thread", style = AeType.body, color = Ae.c.label); inner() } },
                )
                IconAction(AeIcons.Close, "Close", onDismiss, tint = Ae.c.paper)
            }
            Hairline(color = Ae.c.lineStrong)
            if (shown.isEmpty()) {
                Text("No thread matches “${query.trim()}”.", style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(20.dp))
            } else LazyColumn(Modifier.fillMaxWidth().heightIn(max = 460.dp)) {
                items(shown, key = { it.id }) { t -> SwitchRow(t) { onPick(t.id) } }
            }
        }
    }
}

@Composable
private fun SwitchRow(t: ThreadInfo, onClick: () -> Unit) {
    val title = QuickSwitch.title(t)
    val state = t.chipState?.takeIf { !t.isMain }
    val run = if (t.kind == "project") RunStates.valid(t.run) else null
    val spoken = listOfNotNull(title, state?.let { WorkerWords.state(it) }, run?.let { "run state ${RunStates.word(it.state)}" + if (it.reason.isNotEmpty()) ": ${it.reason}" else "" }, if (t.pendingQuestions > 0) "${t.pendingQuestions} waiting" else null).joinToString(", ")
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.Button, onClickLabel = "Open") { onClick() }
            .clearAndSetSemantics { contentDescription = spoken }.padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, style = AeType.name.copy(fontSize = AeType.body.fontSize), color = if (t.archived) Ae.c.paper else Ae.c.bone, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        if (state != null) { Spacer(Modifier.width(8.dp)); StateChip(state, pulse = false) }
        if (run != null) { Spacer(Modifier.width(6.dp)); RunChip(run) }
        Spacer(Modifier.weight(1f))
        if (t.pendingQuestions > 0) Box(Modifier.background(Ae.c.accent).padding(horizontal = 7.dp, vertical = 2.dp)) {
            Text("${t.pendingQuestions}?", style = AeType.labelBold, color = Ae.c.ink)
        }
    }
}
