// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.threads

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.rotate
import dev.nullsect0r.aetheris.net.ThreadLists
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.nullsect0r.aetheris.core.Folders
import dev.nullsect0r.aetheris.core.Format
import dev.nullsect0r.aetheris.core.RunStates
import dev.nullsect0r.aetheris.core.SystemEvents
import dev.nullsect0r.aetheris.core.WorkerStatus
import dev.nullsect0r.aetheris.core.WorkerWords
import dev.nullsect0r.aetheris.data.Conn
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.RunInfo
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.Chip
import dev.nullsect0r.aetheris.ui.theme.Hairline
import dev.nullsect0r.aetheris.ui.theme.IconAction
import dev.nullsect0r.aetheris.ui.theme.LabelRule
import dev.nullsect0r.aetheris.ui.theme.Mark
import dev.nullsect0r.aetheris.ui.theme.Notice
import dev.nullsect0r.aetheris.ui.theme.PulseDot
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThreadsScreen(onOpen: (String) -> Unit, onSettings: () -> Unit) {
    val threads by Repo.threads.collectAsState()
    val list by Repo.listState.collectAsState()
    val conn by Repo.conn.collectAsState()
    val authLost by Repo.authLost.collectAsState()
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    // Relative times tick once a minute.
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(30_000); now = System.currentTimeMillis() } }
    LaunchedEffect(Unit) { Repo.requestThreads() }

    // Notifications (Android 13+): ask once, after pairing.
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(Unit) { if (Build.VERSION.SDK_INT >= 33) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS) }

    val split = remember(threads) { ThreadLists.split(threads) }
    // Sidebar folders: which are shut is kept on the phone; the folders holding the thread last open are opened.
    var collapsed by remember { mutableStateOf(Repo.prefs.collapsedFolders) }
    val current by dev.nullsect0r.aetheris.ui.AppEvents.currentThread.collectAsState()
    val currentFolder = threads.firstOrNull { it.id == current }?.folder
    LaunchedEffect(current, currentFolder) {
        val next = Folders.opened(collapsed, currentFolder)
        if (next !== collapsed) { collapsed = next; Repo.prefs.collapsedFolders = next }
    }
    val folderTree = remember(split.projects) { Folders.group(split.projects) { it.folder } }
    val folderRows = remember(folderTree, collapsed) { Folders.rows(folderTree, collapsed) { it.id } }
    var showArchived by rememberSaveable { mutableStateOf(false) }
    val usage = remember(threads) { dev.nullsect0r.aetheris.core.Usage.of(threads) }
    var usageOpen by rememberSaveable { mutableStateOf(false) }
    var prioritiesOpen by rememberSaveable { mutableStateOf(false) }
    var nudgeHidden by remember { mutableStateOf(Repo.prefs.priorityNudgeHiddenUntil > System.currentTimeMillis()) }
    // the owner's controls (ui/ControlViews.kt): results as a snackbar; a row's Stop asks first
    val snack = remember { androidx.compose.material3.SnackbarHostState() }
    val say: (String) -> Unit = { m -> scope.launch { snack.showSnackbar(m) } }
    var askStop by remember { mutableStateOf<ThreadInfo?>(null) }
    askStop?.let { t ->
        dev.nullsect0r.aetheris.ui.theme.ConfirmDialog(
            "Stop ${t.title.ifBlank { t.project ?: t.id }}?", "This ends the agent now; whatever it was doing stops.",
            "Stop", { scope.launch { Repo.control(t.id, "stop").onSuccess(say).onFailure { say(Repo.describe(it)) } } }, { askStop = null },
        )
    }

    Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(start = 20.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Mark(26.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(Repo.prefs.instanceName, style = AeType.name, color = Ae.c.bone, maxLines = 1, overflow = TextOverflow.Ellipsis)
                ConnLine(conn)
            }
            if (usage != null) UsageChip(usage) { usageOpen = true }
            IconAction(AeIcons.Search, "Jump to thread", { dev.nullsect0r.aetheris.ui.AppEvents.switcher.value = true })
            IconAction(AeIcons.Settings, "Settings", onSettings)
        }
        Hairline(color = Ae.c.lineStrong)
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; Repo.refreshThreads(); refreshing = false } },
            modifier = Modifier.fillMaxSize(),
        ) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 24.dp)) {
                if (authLost) item("auth") {
                    Notice(
                        "This phone was removed from your instance's devices. Unpair and pair again.",
                        Modifier.padding(16.dp), error = true, action = "Settings", onAction = onSettings,
                    )
                }
                list.error?.let { err ->
                    if (!authLost) item("err") {
                        Notice(err, Modifier.padding(16.dp), error = true, action = "Retry", onAction = { scope.launch { Repo.refreshThreads() } })
                    }
                }
                item("controls") {
                    Column(Modifier.padding(horizontal = 16.dp).padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        dev.nullsect0r.aetheris.ui.HoldBanner(onResult = say)
                        dev.nullsect0r.aetheris.ui.OwnerControls(threads, onResult = say)
                    }
                }
                if (usage != null && !usage.priorityChosen && !nudgeHidden) item("priority-nudge") {
                    PriorityNudge(
                        onChoose = { prioritiesOpen = true },
                        onLater = {
                            Repo.prefs.priorityNudgeHiddenUntil = System.currentTimeMillis() + 7L * 24 * 3600 * 1000
                            nudgeHidden = true
                        },
                        modifier = Modifier.padding(16.dp),
                    )
                }
                val main = split.main
                if (main != null) {
                    item(main.id) { ThreadRow(main, now) { onOpen(main.id) } }
                }
                val projects = split.projects
                if (projects.isNotEmpty()) {
                    item("projects") { LabelRule("Projects", Modifier.padding(start = 20.dp, end = 20.dp, top = 24.dp, bottom = 8.dp)) }
                    // the owner's sidebar folders (docs/guests.md, "Sidebar folders"), then the agents in none
                    items(folderRows, key = { it.key }, contentType = { if (it is Folders.Row.Header) "folder" else "thread" }) { r ->
                        when (r) {
                            is Folders.Row.Header -> FolderRow(r.branch.name, r.branch.count, r.depth, r.open) {
                                val next = if (r.open) collapsed + r.branch.id else collapsed - r.branch.id
                                collapsed = next
                                Repo.prefs.collapsedFolders = next
                            }
                            is Folders.Row.Item -> {
                                val t = r.item
                                ThreadRow(t, now, indent = FOLDER_INDENT * r.depth, onStop = if (!t.archived && dev.nullsect0r.aetheris.core.Control.stoppable(t.worker?.state)) ({ askStop = t }) else null) { onOpen(t.id) }
                            }
                        }
                    }
                } else if (list.loadedOnce) {
                    item("empty") {
                        Text(
                            "No project threads yet. When Aetheris starts a worker for a project, it shows up here.",
                            style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(20.dp),
                        )
                    }
                }
                // Archived projects (done): one row at the bottom that opens the list.
                if (split.archived.isNotEmpty()) {
                    item("archived") {
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 56.dp)
                                .clickable(role = Role.Button, onClickLabel = if (showArchived) "Hide archived" else "Show archived") { showArchived = !showArchived }
                                .padding(horizontal = 20.dp).padding(top = 16.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(AeIcons.Archive, null, Modifier.size(18.dp), tint = Ae.c.label)
                            Spacer(Modifier.width(12.dp))
                            Text("Archived (${split.archived.size})", style = AeType.name.copy(fontSize = AeType.small.fontSize), color = Ae.c.paper, modifier = Modifier.weight(1f))
                            Icon(AeIcons.ChevronDown, null, Modifier.size(18.dp).rotate(if (showArchived) 180f else 0f), tint = Ae.c.label)
                        }
                    }
                    if (showArchived) items(split.archived, key = { it.id }) { t ->
                        Box(Modifier.alpha(0.72f)) { ThreadRow(t, now) { onOpen(t.id) } }
                    }
                }
                if (!list.loadedOnce && list.loading) item("loading") {
                    Text("Loading threads…", style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(20.dp))
                }
            }
        }
    }
    androidx.compose.material3.SnackbarHost(snack, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 16.dp))
    }
    if (usage == null) return
    if (usageOpen) UsageSheet(usage, threads, onDismiss = { usageOpen = false }, onPriorities = { usageOpen = false; prioritiesOpen = true })
    if (prioritiesOpen) PrioritySheet(usage, threads, onDismiss = { prioritiesOpen = false })
}

@Composable
private fun ConnLine(conn: Conn) {
    val (text, color) = when (conn) {
        Conn.LIVE -> "Live" to Ae.c.ok
        Conn.CONNECTING -> "Connecting…" to Ae.c.label
        Conn.RETRYING -> "Reconnecting…" to Ae.c.paper
        Conn.OFF -> "Offline" to Ae.c.label
    }
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.semantics(mergeDescendants = true) { contentDescription = "Connection: $text" }) {
        PulseDot(color, pulse = false, size = 6.dp)
        Spacer(Modifier.width(6.dp))
        Text(text.uppercase(), style = AeType.label, color = Ae.c.label)
    }
}

@Composable
fun stateColor(state: String?): Color = when (state) {
    "running" -> Ae.c.accentBright
    "background" -> Ae.c.paper
    "idle" -> Ae.c.ok
    "paused", "suspended" -> Ae.c.paper
    "exited", "stopped" -> Ae.c.danger
    else -> Ae.c.label
}

/** A state's chip: running pulses in the bright accent; background is calm (paper text, a slow accent dot). */
@Composable
fun StateChip(state: String, pulse: Boolean = true) {
    val dot = if (state == "background") Ae.c.accent else stateColor(state)
    Chip(WorkerWords.state(state), color = stateColor(state), dot = dot, pulse = pulse && (state == "running" || state == "background"), slow = state == "background")
}

@Composable
fun runColor(state: String): Color = when (RunStates.tone(state)) {
    RunStates.Tone.OK -> Ae.c.ok
    RunStates.Tone.INFO -> Ae.c.accentBright
    RunStates.Tone.WARN -> Ae.c.warn
    RunStates.Tone.IDLE -> Ae.c.paper
    RunStates.Tone.MUTED -> Ae.c.muted
    RunStates.Tone.DANGER -> Ae.c.danger
}

/** A project's run state (core/RunStates): a small chip; its reason is the spoken description. Nothing when absent. */
@Composable
fun RunChip(run: RunInfo?, modifier: Modifier = Modifier) {
    val r = RunStates.valid(run) ?: return
    val c = runColor(r.state)
    Chip(RunStates.word(r.state), modifier.semantics { contentDescription = "Run state ${RunStates.word(r.state)}${if (r.reason.isNotEmpty()) ": ${r.reason}" else ""}" }, color = c, dot = c)
}

@Composable
private fun ThreadRow(t: ThreadInfo, now: Long, indent: Dp = 0.dp, onStop: (() -> Unit)? = null, onClick: () -> Unit) {
    val title = if (t.isMain) "Aetheris" else t.title.ifBlank { t.project ?: t.id }
    val state = t.chipState
    val run = if (t.kind == "project") RunStates.valid(t.run) else null
    val time = t.last?.ts?.let { Format.relative(it, now) }.orEmpty()
    // Running or in the background: what it's doing, in place of the last message.
    val status = if (t.isMain || t.archived || t.paused) null else WorkerStatus.rowLine(t.worker, now / 1000.0)
    val preview = status
        ?: SystemEvents.listPreview(t.last?.preview)?.takeIf { it.isNotBlank() }
        ?: t.worker?.activity?.takeIf { it.isNotBlank() }
        ?: if (t.isMain) "Your conversation with Aetheris" else "No messages yet"
    val spoken = buildString {
        append(title)
        if (!t.isMain && state != null) append(", ${WorkerWords.state(state)}")
        run?.let { append(", run state ${RunStates.word(it.state)}"); if (it.reason.isNotEmpty()) append(": ${it.reason}") }
        if (t.sharedWith.isNotEmpty()) append(", shared with ${t.sharedWith.joinToString()}")
        if (t.pendingQuestions > 0) append(", ${t.pendingQuestions} question${if (t.pendingQuestions == 1) "" else "s"} waiting")
        if (time.isNotEmpty()) append(", $time")
        append(". $preview")
    }
    Column(Modifier.fillMaxWidth().then(if (t.isMain) Modifier.background(Ae.c.ink2) else Modifier)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f)
                .clickable(role = Role.Button, onClickLabel = "Open") { onClick() }
                .clearAndSetSemantics { contentDescription = spoken }
                .padding(start = 20.dp + indent, end = if (onStop != null) 4.dp else 20.dp, top = 14.dp, bottom = 14.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Avatar(t)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                        Text(title, style = AeType.name, color = Ae.c.bone, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                        if (!t.isMain && state != null) {
                            Spacer(Modifier.width(8.dp))
                            StateChip(state)
                        }
                        if (run != null) {
                            Spacer(Modifier.width(6.dp))
                            RunChip(run)
                        }
                    }
                    if (time.isNotEmpty()) { Spacer(Modifier.width(8.dp)); Text(time, style = AeType.monoSmall, color = Ae.c.label) }
                }
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        preview.lineSequence().firstOrNull().orEmpty(), style = AeType.small,
                        color = when (state) { "running" -> if (status != null) Ae.c.accentBright else Ae.c.paper; "background" -> if (status != null) Ae.c.label else Ae.c.paper; else -> Ae.c.paper },
                        maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
                    )
                    if (t.pendingQuestions > 0) {
                        Spacer(Modifier.width(10.dp))
                        Box(Modifier.background(Ae.c.accent).padding(horizontal = 7.dp, vertical = 2.dp)) {
                            Text("${t.pendingQuestions}?", style = AeType.labelBold, color = Ae.c.ink)
                        }
                    }
                }
                // why it isn't running (compute, budget, paused, held, a violation): the run state's reason, under the preview
                if (run != null && run.reason.isNotEmpty() && run.state != "running" && run.state != "archived") {
                    Spacer(Modifier.height(2.dp))
                    Text(run.reason, style = AeType.monoSmall, color = runColor(run.state), maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        // a running agent: its own Stop on the row
        if (onStop != null) IconAction(AeIcons.StopOutline, "Stop $title", onStop, Modifier.padding(end = 8.dp), tint = Ae.c.danger)
      }
        Hairline()
    }
}

/** How far each folder level steps in. */
private val FOLDER_INDENT = 16.dp

/** A sidebar folder's header: chevron, name and how many agents it holds (its subfolders' too); tap to open or shut. */
@Composable
private fun FolderRow(name: String, count: Int, depth: Int, open: Boolean, onToggle: () -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp)
                .clickable(role = Role.Button, onClickLabel = if (open) "Collapse" else "Expand") { onToggle() }
                .clearAndSetSemantics { contentDescription = "Folder $name, $count agent${if (count == 1) "" else "s"}, ${if (open) "expanded" else "collapsed"}" }
                .padding(start = 20.dp + FOLDER_INDENT * depth, end = 20.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(AeIcons.ChevronRight, null, Modifier.size(16.dp).rotate(if (open) 90f else 0f), tint = Ae.c.label)
            Spacer(Modifier.width(8.dp))
            Icon(AeIcons.Folder, null, Modifier.size(16.dp), tint = if (open) Ae.c.paper else Ae.c.label)
            Spacer(Modifier.width(10.dp))
            Text(name, style = AeType.name.copy(fontSize = AeType.small.fontSize), color = Ae.c.bone, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            Spacer(Modifier.width(8.dp))
            Text(count.toString(), style = AeType.monoSmall, color = Ae.c.label)
        }
        Hairline()
    }
}

@Composable
private fun Avatar(t: ThreadInfo) {
    if (t.isMain) {
        Box(Modifier.size(40.dp).border(1.dp, Ae.c.lineStrong).background(Ae.c.ink), contentAlignment = Alignment.Center) { Mark(26.dp) }
    } else {
        val letter = (t.project ?: t.title).firstOrNull()?.uppercaseChar() ?: '#'
        Box(Modifier.size(40.dp).border(1.dp, Ae.c.line).background(Ae.c.ink3), contentAlignment = Alignment.Center) {
            Text(letter.toString(), style = AeType.name, color = Ae.c.paper)
        }
    }
}

