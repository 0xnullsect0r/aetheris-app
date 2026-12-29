// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.nullsect0r.aetheris.core.Control
import dev.nullsect0r.aetheris.core.PendingStop
import dev.nullsect0r.aetheris.core.StopOutcome
import dev.nullsect0r.aetheris.core.joinStop
import dev.nullsect0r.aetheris.core.stopErrorText
import dev.nullsect0r.aetheris.core.stopGaveUpText
import dev.nullsect0r.aetheris.core.stopWithRetry
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.Api
import dev.nullsect0r.aetheris.net.ApiError
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.ConfirmDialog
import dev.nullsect0r.aetheris.ui.theme.IconAction
import dev.nullsect0r.aetheris.ui.theme.Square
import dev.nullsect0r.aetheris.ui.theme.TextAction
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * The owner's controls over Aetheris (docs/protocol.md, "Owner controls"; the web's components/chat/Controls.tsx):
 * the hold banner with Resume, Stop Aetheris and Stop all agents (with who it will end; the thread list's menu) and "N messages waiting · Read
 * now". Plain requests through Repo, polled every 10 s: they work while Aetheris's own turn is hung. Hidden while the
 * instance has no control routes (404) and in the demo.
 */

/** "Aetheris is on hold — <reason>" with Resume, while the hold is on. */
@Composable
fun HoldBanner(modifier: Modifier = Modifier, onResult: (String) -> Unit = {}) {
    val available by Repo.controlAvailable.collectAsState()
    val state by Repo.control.collectAsState()
    val scope = rememberCoroutineScope()
    val hold = state?.hold
    if (!available || hold?.active != true) return
    Row(
        modifier.fillMaxWidth().border(1.dp, Ae.c.danger).background(Ae.c.ink2).padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(AeIcons.Stop, null, Modifier.size(14.dp), tint = Ae.c.danger)
        Spacer(Modifier.width(10.dp))
        Text(Control.holdText(hold), style = AeType.smallStrong, color = Ae.c.bone, modifier = Modifier.weight(1f).padding(vertical = 8.dp))
        TextAction("Resume", { scope.launch { Repo.hold("resume").onSuccess(onResult).onFailure { onResult(Repo.describe(it)) } } })
    }
}

/** The confirmation before Stop Aetheris (a hard kill of its running turn), shared by the list and the main thread. */
const val STOP_AETHERIS_TEXT = "Kills Aetheris's current turn now, its tool calls too. Agents keep running; your next message starts it fresh."

/** The HTTP status a failed control call stands for: an ApiError its code, a network failure or timeout 0. */
fun stopStatus(e: Throwable): Int = when (e) { is ApiError -> e.code; is java.io.IOException -> 0; else -> -1 }

/** The plain words for a stop the server refused: its own message when it sent one (not Api's generic fallback). */
fun stopErrorFor(e: Throwable): String {
    val msg = (e as? ApiError)?.message?.takeIf { it.isNotBlank() && it != Api.error(e.code, "").message }
    return stopErrorText(stopStatus(e), buildJsonObject { if (msg != null) put("error", msg) })
}

private val pendingStops = mutableMapOf<String, PendingStop<String>>()

/**
 * Stop Aetheris ([what] "stop") or Stop all agents ("stop-agents"), confirmed already: retried every 5 s while it
 * can't get through (each retry note goes to [say]), at most one per target (a second tap joins the pending one), and
 * cancelled with [scope] (the screen went away). Stop Aetheris also ends once the hold shows it took effect.
 */
fun stopNow(what: String, scope: CoroutineScope, say: (String) -> Unit) {
    val h0 = Repo.control.value?.hold
    val done: (() -> Boolean)? = if (what != "stop") null else {
        { Repo.control.value?.hold.let { h -> h?.active == true && (h0?.active != true || (h.since ?: 0.0) > (h0.since ?: 0.0)) } }
    }
    val result = joinStop(pendingStops, what, say, scope) { notify ->
        when (val o = stopWithRetry(what, { if (what == "stop") Repo.hold("stop") else Repo.stopAgents() }, ::stopStatus, notify, done)) {
            is StopOutcome.Answer -> o.result.fold({ it }, ::stopErrorFor)
            is StopOutcome.GaveUp -> stopGaveUpText(what)
            StopOutcome.Confirmed -> "Stopped: Aetheris is on hold (an earlier try got through)."
        }
    }
    scope.launch { runCatching { result.await() }.onSuccess(say) }
}

/** The agents Stop all agents would end, from the thread list: live project workers, not archived. */
fun runningAgents(threads: List<ThreadInfo>): List<ThreadInfo> = threads.filter { !it.isMain && it.kind == "project" && !it.archived && Control.stoppable(it.worker?.state) }

/**
 * The thread list's three-dot menu: Stop Aetheris and Stop all agents (while the instance has the control routes),
 * then Settings. Stop all agents asks first, listing the running agents from the thread list, then sends confirm: true
 * (asking the server without confirm would stop up to two agents unasked). [onResult]: a line for a snackbar.
 */
@Composable
fun OwnerMenu(threads: List<ThreadInfo>, onSettings: () -> Unit, onResult: (String) -> Unit = {}) {
    val available by Repo.controlAvailable.collectAsState()
    val state by Repo.control.collectAsState()
    val scope = rememberCoroutineScope()
    var menu by remember { mutableStateOf(false) }
    var askHold by remember { mutableStateOf(false) }
    var askAll by remember { mutableStateOf(false) }
    val agents = runningAgents(threads)
    val live = maxOf(agents.size, state?.live ?: 0)
    Box {
        IconAction(AeIcons.More, "More", { menu = true })
        DropdownMenu(menu, { menu = false }, shape = Square, containerColor = Ae.c.ink2, modifier = Modifier.border(1.dp, Ae.c.lineStrong)) {
            if (available) {
                OverflowItem("Stop Aetheris…", AeIcons.StopOutline, danger = true) { menu = false; askHold = true }
                OverflowItem(if (live > 0) "Stop all agents ($live)…" else "Stop all agents…", AeIcons.StopOutline, danger = true) { menu = false; askAll = true }
            }
            OverflowItem("Settings", AeIcons.Settings) { menu = false; onSettings() }
        }
    }
    if (askHold) ConfirmDialog(
        "Stop Aetheris?", STOP_AETHERIS_TEXT,
        "Stop Aetheris", { stopNow("stop", scope, onResult) }, { askHold = false },
    )
    if (askAll) {
        val text = if (agents.isEmpty()) "No agent shows as running here; the server stops any it still has."
        else Control.stopAllText(agents.map { it.id }) { id -> agents.firstOrNull { it.id == id }?.let { it.title.ifBlank { it.project ?: it.id } } }
        ConfirmDialog(
            when (agents.size) { 0 -> "Stop all agents?"; 1 -> "Stop 1 agent?"; else -> "Stop ${agents.size} agents?" }, text, "Stop them",
            { stopNow("stop-agents", scope, onResult) }, { askAll = false },
        )
    }
}

/** One item of a three-dot menu (a danger item in red). */
@Composable
fun OverflowItem(text: String, icon: ImageVector, danger: Boolean = false, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(text, style = AeType.small, color = if (danger) Ae.c.danger else Ae.c.bone) },
        leadingIcon = { Icon(icon, null, Modifier.size(18.dp), tint = if (danger) Ae.c.danger else Ae.c.paper) },
        onClick = onClick, modifier = Modifier.heightIn(min = 48.dp),
    )
}

/** "3 messages waiting · Read now" (the main conversation), the newest live acknowledgement, and the brain's
 * "Still working on: …" line (control.status; background lanes quieter). */
@Composable
fun InboxBar(modifier: Modifier = Modifier, onResult: (String) -> Unit = {}) {
    val available by Repo.controlAvailable.collectAsState()
    val state by Repo.control.collectAsState()
    val ack by Repo.controlAck.collectAsState()
    val scope = rememberCoroutineScope()
    if (!available) return
    val waiting = Control.waitingText(state)
    val working = Control.statusText(state)
    val background = Control.backgroundStatus(state)
    if (waiting == null && ack == null && working == null && background.isEmpty()) return
    Column(modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
        if (waiting != null) Row(verticalAlignment = Alignment.CenterVertically) {
            Text(waiting + if (state?.busy == true) " · Aetheris is busy" else "", style = AeType.labelBold, color = Ae.c.bone, modifier = Modifier.weight(1f))
            TextAction("Read now", { scope.launch { Repo.readNow().onSuccess(onResult).onFailure { onResult(Repo.describe(it)) } } })
        }
        ack?.let { Text(it, style = AeType.label, color = Ae.c.label) }
        working?.let { Text(it, style = AeType.label, color = Ae.c.bone) }
        background.forEach { Text(it, style = AeType.label, color = Ae.c.label) }
    }
}
