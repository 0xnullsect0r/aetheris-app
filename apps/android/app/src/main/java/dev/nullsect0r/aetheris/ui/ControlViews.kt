// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.nullsect0r.aetheris.core.Control
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.ConfirmDialog
import dev.nullsect0r.aetheris.ui.theme.SecondaryButton
import dev.nullsect0r.aetheris.ui.theme.TextAction
import kotlinx.coroutines.launch

/*
 * The owner's controls over Aetheris (docs/protocol.md, "Owner controls"; the web's components/chat/Controls.tsx):
 * the hold banner with Resume, Stop Aetheris, Stop all agents (with who it will end) and "N messages waiting · Read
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
        TextAction("Resume", { scope.launch { Repo.hold("resume").onFailure { onResult(Repo.describe(it)) } } })
    }
}

/** Stop Aetheris and Stop all agents, each behind a confirmation. [onResult]: a line for a snackbar. */
@Composable
fun OwnerControls(threads: List<ThreadInfo>, modifier: Modifier = Modifier, onResult: (String) -> Unit = {}) {
    val available by Repo.controlAvailable.collectAsState()
    val state by Repo.control.collectAsState()
    val scope = rememberCoroutineScope()
    var askHold by remember { mutableStateOf(false) }
    var wouldStop by remember { mutableStateOf<List<String>?>(null) }
    if (!available) return
    val held = state?.hold?.active == true
    val live = state?.live ?: 0
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!held) SecondaryButton("Stop Aetheris", { askHold = true }, Modifier.weight(1f), danger = true, icon = AeIcons.StopOutline)
        SecondaryButton(if (live > 0) "Stop all agents ($live)" else "Stop all agents", {
            scope.launch { Repo.previewStopAgents().onSuccess { wouldStop = it }.onFailure { onResult(Repo.describe(it)) } }
        }, Modifier.weight(1f), danger = true, icon = AeIcons.StopOutline)
    }
    if (askHold) ConfirmDialog(
        "Stop Aetheris?", "Aetheris stops what it is doing now and takes no new work until you press Resume. To end running agents too, use Stop all agents.",
        "Stop Aetheris", { scope.launch { Repo.hold("stop").onFailure { onResult(Repo.describe(it)) } } }, { askHold = false },
    )
    wouldStop?.let { ids ->
        val text = Control.stopAllText(ids) { id -> agentTitle(threads, id) }
        if (ids.isEmpty()) ConfirmDialog("Stop all agents", text, "OK", {}, { wouldStop = null }, danger = false)
        else ConfirmDialog(
            if (ids.size == 1) "Stop 1 agent?" else "Stop ${ids.size} agents?", text, "Stop them",
            { scope.launch { Repo.stopAgents().onSuccess(onResult).onFailure { onResult(Repo.describe(it)) } } }, { wouldStop = null },
        )
    }
}

/** "3 messages waiting · Read now" (the main conversation), and the newest live acknowledgement. */
@Composable
fun InboxBar(modifier: Modifier = Modifier, onResult: (String) -> Unit = {}) {
    val available by Repo.controlAvailable.collectAsState()
    val state by Repo.control.collectAsState()
    val ack by Repo.controlAck.collectAsState()
    val scope = rememberCoroutineScope()
    if (!available) return
    val waiting = Control.waitingText(state)
    if (waiting == null && ack == null) return
    Column(modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
        if (waiting != null) Row(verticalAlignment = Alignment.CenterVertically) {
            Text(waiting + if (state?.busy == true) " · Aetheris is busy" else "", style = AeType.labelBold, color = Ae.c.bone, modifier = Modifier.weight(1f))
            TextAction("Read now", { scope.launch { Repo.readNow().onSuccess(onResult).onFailure { onResult(Repo.describe(it)) } } })
        }
        ack?.let { Text(it, style = AeType.label, color = Ae.c.label) }
    }
}

/** would_stop entries may be worker ids or project names: the title of their thread. */
fun agentTitle(threads: List<ThreadInfo>, id: String): String? {
    val t = threads.firstOrNull { !it.isMain && (it.worker?.id == id || it.project == id) } ?: return null
    val name = t.title.ifBlank { t.project ?: t.id }
    return if (t.worker?.id == id) "$name ($id)" else name
}
