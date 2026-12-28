// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.chat

import android.Manifest
import android.content.pm.PackageManager
import android.widget.Toast
import android.net.Uri
import androidx.activity.result.PickVisualMediaRequest
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import dev.nullsect0r.aetheris.core.Answers
import dev.nullsect0r.aetheris.core.Quotes
import dev.nullsect0r.aetheris.core.TextSearch
import dev.nullsect0r.aetheris.core.ThreadSearch
import dev.nullsect0r.aetheris.core.SystemEvents
import dev.nullsect0r.aetheris.voice.ReadAloud
import androidx.compose.runtime.mutableStateListOf
import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.Uploads
import dev.nullsect0r.aetheris.data.Images
import dev.nullsect0r.aetheris.ui.AppEvents
import kotlinx.coroutines.Job
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.ClipEntry
import android.content.ClipData
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import dev.nullsect0r.aetheris.core.Format
import dev.nullsect0r.aetheris.core.Item
import dev.nullsect0r.aetheris.core.MessageItem
import dev.nullsect0r.aetheris.core.Sender
import dev.nullsect0r.aetheris.core.Timeline
import dev.nullsect0r.aetheris.core.QuestionItem
import dev.nullsect0r.aetheris.core.SystemItem
import dev.nullsect0r.aetheris.core.StaleTurns
import dev.nullsect0r.aetheris.core.TurnItem
import dev.nullsect0r.aetheris.core.WorkerStatus
import dev.nullsect0r.aetheris.core.Receipts
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.data.ThreadUi
import dev.nullsect0r.aetheris.net.ApiError
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.ConfirmDialog
import dev.nullsect0r.aetheris.ui.theme.Hairline
import dev.nullsect0r.aetheris.ui.theme.IconAction
import dev.nullsect0r.aetheris.ui.theme.Mark
import dev.nullsect0r.aetheris.ui.theme.Notice
import dev.nullsect0r.aetheris.ui.theme.PlexMono
import dev.nullsect0r.aetheris.ui.theme.PrimaryButton
import dev.nullsect0r.aetheris.ui.theme.SecondaryButton
import dev.nullsect0r.aetheris.ui.theme.Square
import dev.nullsect0r.aetheris.ui.theme.TextAction
import dev.nullsect0r.aetheris.ui.theme.TurnSpinner
import dev.nullsect0r.aetheris.ui.threads.StatusTag
import dev.nullsect0r.aetheris.core.ProjectStatus
import dev.nullsect0r.aetheris.voice.Dictation
import dev.nullsect0r.aetheris.voice.VoicePlayer
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch

/** One drawn row of the chat (the timeline plus streaming replies). */
private sealed interface Row_ {
    val key: String
    /** [repeat]: a run of identical background inputs folded into this one (SystemEvents.group). */
    data class Of(val item: Item, val repeat: SystemEvents.Repeated? = null) : Row_ { override val key get() = item.key }
    data class Streaming(val turn: String, val text: String) : Row_ { override val key get() = "live:$turn" }
    /** The worker runs but no turn is open here: the working row anyway (docs/protocol.md). */
    data class LiveWork(val activity: String, val label: String?) : Row_ { override val key get() = "live-work" }
    /** The worker waits on background work: a quiet last line. */
    data class Background(val text: String) : Row_ { override val key get() = "bg-footer" }
}

/** Timeline items, with each running turn's streamed reply placed after that turn's last item. */
private fun rows(ui: ThreadUi, info: dev.nullsect0r.aetheris.net.ThreadInfo?): List<Row_> {
    val out = SystemEvents.group(
        ui.items,
        { (it as? MessageItem)?.takeIf { m -> m.role == "system" }?.text },
        { it.ts },
    ).map { (item, rep) -> Row_.Of(item, rep) as Row_ }.toMutableList()
    for ((turn, live) in ui.live) {
        val text = live.replyText
        if (text.isBlank()) continue
        val at = out.indexOfLast { r ->
            r is Row_.Of && ((r.item is TurnItem && (r.item as TurnItem).turn == turn) || (r.item is MessageItem && (r.item as MessageItem).turn == turn))
        }
        if (at >= 0) out.add(at + 1, Row_.Streaming(turn, text)) else out += Row_.Streaming(turn, text)
    }
    val w = info?.worker
    if (info != null && !info.isMain && ui.loaded) when (info.chipState) {
        "running" -> if (WorkerStatus.needsLiveRow(w, ui.items)) out += Row_.LiveWork(WorkerStatus.plain(w?.activity), listOfNotNull(w?.kind, w?.id.takeIf { !it.isNullOrBlank() }).joinToString(" ").ifBlank { null })
        "background" -> out += Row_.Background(WorkerStatus.footer(w, System.currentTimeMillis() / 1000.0))
    }
    return out
}

@Composable
fun ChatScreen(threadId: String, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val flow = remember(threadId) { Repo.thread(threadId) }
    val rawUi by flow.collectAsState()
    val threads by Repo.threads.collectAsState()
    val settings by Repo.settings.collectAsState()
    val info = threads.firstOrNull { it.id == threadId }
    val isMain = threadId == "main"
    // An agent's open turns the backend never closed read as interrupted (core/StaleTurns.kt): no spinner, no
    // "working". A turn goes stale by the clock alone, so look again every 30 s while the screen is open.
    var staleTick by remember { mutableIntStateOf(0) }
    if (!isMain) LaunchedEffect(threadId) { while (true) { kotlinx.coroutines.delay(StaleTurns.RECHECK_MS); staleTick++ } }
    val workerState = info?.worker?.state
    val ui = remember(rawUi, workerState, isMain, staleTick) {
        if (isMain) rawUi else StaleTurns.settle(rawUi.items, rawUi.live, workerState, System.currentTimeMillis() / 1000.0)
            .let { (items, live) -> if (items === rawUi.items && live === rawUi.live) rawUi else rawUi.copy(items = items, live = live) }
    }
    val title = if (isMain) Repo.prefs.instanceName else info?.title?.ifBlank { null } ?: info?.project ?: threadId.removePrefix("project:")
    val scope = rememberCoroutineScope()
    val snack = remember { SnackbarHostState() }
    val list = rememberLazyListState()
    val all = remember(ui, info) { rows(ui, info) }
    // Receipts under the owner's messages (core/Receipts.kt): recomputed from timestamps on every
    // change; [wake] only nudges a recompute when a state is due, or when the app comes back.
    var wake by remember { mutableIntStateOf(0) }
    val receipts = remember(ui, info, wake) { Receipts.of(ui.items, ui.live, !isMain, info?.worker?.state, System.currentTimeMillis() / 1000.0) }
    LaunchedEffect(receipts.nextAt) {
        val at = receipts.nextAt ?: return@LaunchedEffect
        kotlinx.coroutines.delay(((at * 1000).toLong() - System.currentTimeMillis()).coerceAtLeast(0) + 250)
        wake++
    }
    val owner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = androidx.lifecycle.LifecycleEventObserver { _, e -> if (e == androidx.lifecycle.Lifecycle.Event.ON_RESUME) wake++ }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    val reversed = remember(all) { all.asReversed() }
    val playing by VoicePlayer.playing.collectAsState()
    val reading by ReadAloud.speaking.collectAsState()
    // Search within the thread: the bar replaces the title; results list the loaded messages that
    // match. Opening one keeps its matches marked in the thread ([highlight]) until a new search.
    var searching by rememberSaveable(threadId) { mutableStateOf(false) }
    var query by rememberSaveable(threadId) { mutableStateOf("") }
    var highlight by rememberSaveable(threadId) { mutableStateOf<String?>(null) }
    // An older search hit to scroll to once its page has loaded (SearchResults → Repo.loadUntil).
    var pendingJump by remember(threadId) { mutableStateOf<String?>(null) }
    LaunchedEffect(pendingJump, reversed) {
        val key = pendingJump ?: return@LaunchedEffect
        val at = reversed.indexOfFirst { it.key == key }
        if (at >= 0) {
            pendingJump = null
            list.scrollToItem(at)
        }
    }
    var unread by remember(threadId) { mutableIntStateOf(0) }
    val atBottom by remember { derivedStateOf { list.firstVisibleItemIndex <= 1 } }

    // Stick to the newest: a lazy list keeps its first visible item in place, so rows added at
    // the bottom (index 0 of the reversed list) would land off screen. When the owner was at the
    // bottom before the change (read here, before the new layout), follow the new row.
    val newestKey = reversed.firstOrNull()?.key
    val seen = remember { arrayOfNulls<String>(1) }
    if (newestKey != seen[0]) {
        val follow = seen[0] == null || list.firstVisibleItemIndex <= 1
        seen[0] = newestKey
        if (follow && newestKey != null) LaunchedEffect(newestKey) { list.scrollToItem(0) }
    }
    // Reading further up while something new arrives: count it on the scroll-to-bottom button.
    LaunchedEffect(newestKey) {
        val r = reversed.firstOrNull() as? Row_.Of ?: return@LaunchedEffect
        if (list.firstVisibleItemIndex > 1 && r.item is MessageItem && !(r.item as MessageItem).mine) unread++
    }
    LaunchedEffect(atBottom) { if (atBottom) unread = 0 }

    // Older history when the top comes into view.
    LaunchedEffect(list, ui.more) {
        snapshotFlow { list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }
            .distinctUntilChanged()
            .filter { it >= reversed.size - 4 && ui.more && ui.loaded }
            .collect { Repo.loadOlder(threadId) }
    }
    // Voice replies: read out new replies in this thread while it's open.
    LaunchedEffect(threadId, settings.voiceReplies) {
        if (!settings.voiceReplies) return@LaunchedEffect
        Repo.arrivals.filter { it.thread == threadId }.collect { e -> e.str("text")?.let { VoicePlayer.speak(ctx, it) } }
    }
    DisposableEffect(threadId) {
        Repo.visibleThread.value = threadId
        onDispose {
            VoicePlayer.stop()
            ReadAloud.stop()
            if (Repo.visibleThread.value == threadId) Repo.visibleThread.value = null
        }
    }
    val voiceError by VoicePlayer.error.collectAsState()
    LaunchedEffect(voiceError) { voiceError?.let { snack.showSnackbar("Voice reply: $it"); VoicePlayer.error.value = null } }

    // Back closes the search first.
    androidx.activity.compose.BackHandler(enabled = searching) { searching = false; query = "" }

    fun control(action: String) {
        scope.launch {
            Repo.control(threadId, action)
                .onSuccess { snack.showSnackbar(it) }
                .onFailure { snack.showSnackbar(Repo.describe(it)) }
        }
    }

    var confirmArchive by remember { mutableStateOf(false) }
    if (confirmArchive) ConfirmDialog(
        "Archive $title?", "It moves to Archived at the bottom of the thread list and an idle worker is suspended. Restore it any time.",
        "Archive", { control("archive") }, { confirmArchive = false }, danger = false,
    )
    var confirmStop by remember { mutableStateOf(false) }
    if (confirmStop) ConfirmDialog(
        "Stop $title?", "This ends the agent now; whatever it was doing stops.",
        "Stop", { control("stop") }, { confirmStop = false },
    )
    // the owner's controls over Aetheris (ui/ControlViews.kt)
    val say: (String) -> Unit = { m -> scope.launch { snack.showSnackbar(m) } }
    val controlAvailable by Repo.controlAvailable.collectAsState()
    val controlState by Repo.control.collectAsState()
    var confirmHold by remember { mutableStateOf(false) }
    if (confirmHold) ConfirmDialog(
        "Stop Aetheris?", dev.nullsect0r.aetheris.ui.STOP_AETHERIS_TEXT,
        "Stop Aetheris", { scope.launch { Repo.hold("stop").onSuccess(say).onFailure { say(Repo.describe(it)) } } }, { confirmHold = false },
    )
    val canHold = isMain && controlAvailable && controlState?.hold?.active != true
    // the activity feed (core/Activity.kt): system notices, out of the chat
    var showActivity by rememberSaveable(threadId) { mutableStateOf(false) }
    var activitySeen by remember { mutableStateOf(ActivitySeen.at) }
    val activityUnread = if (showActivity) 0 else dev.nullsect0r.aetheris.core.Activity.unread(rawUi.activity, activitySeen)
    if (showActivity) {
        LaunchedEffect(rawUi.activity.size) { ActivitySeen.at = System.currentTimeMillis() / 1000.0; activitySeen = ActivitySeen.at }
        ActivitySheet(rawUi.activity) { showActivity = false }
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
            if (searching) SearchBar(query, { query = it }, onClose = { searching = false; query = ""; highlight = null })
            else TopBar(title, isMain, info, playing || reading, onBack, ::control, { confirmStop = true }, { confirmArchive = true }, onSearch = { searching = true; highlight = null },
                askHold = if (canHold) ({ confirmHold = true }) else null,
                onActivity = if (isMain) ({ showActivity = true }) else null, activityUnread = activityUnread)
            Hairline(color = Ae.c.lineStrong)
            if (isMain) dev.nullsect0r.aetheris.ui.HoldBanner(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), onResult = say)
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when {
                    searching -> SearchResults(ui, query, isMain, threadId, onOpenOlder = { eventId ->
                        // An older hit: page back until it's loaded, then jump to it (pendingJump below).
                        highlight = query.takeIf { it.isNotBlank() }
                        searching = false
                        scope.launch {
                            Repo.loadUntil(threadId, eventId)
                            pendingJump = "m$eventId"
                        }
                    }) { key ->
                        val at = reversed.indexOfFirst { it.key == key }
                        highlight = query.takeIf { it.isNotBlank() }
                        searching = false
                        if (at >= 0) scope.launch { list.scrollToItem(at) }
                    }
                    !ui.loaded && ui.loading && all.isEmpty() -> Centered { TurnSpinner(size = 20.dp) }
                    !ui.loaded && ui.error != null && all.isEmpty() -> Centered {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                            Text(ui.error!!, style = AeType.body, color = Ae.c.paper, textAlign = TextAlign.Center)
                            Spacer(Modifier.height(16.dp))
                            SecondaryButton("Try again", { Repo.reload(threadId) })
                        }
                    }
                    ui.loaded && all.isEmpty() -> Centered { EmptyThread(isMain, title) }
                    else -> LazyColumn(
                        state = list, reverseLayout = true, modifier = Modifier.fillMaxSize(),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        items(reversed, key = { it.key }, contentType = { r -> if (r is Row_.Of) r.item::class.simpleName else r::class.simpleName }) { r ->
                            when (r) {
                                is Row_.Streaming -> StreamingReply(r.text)
                                is Row_.LiveWork -> LiveWorkingRow(r.activity, r.label)
                                is Row_.Background -> BackgroundFooter(r.text)
                                is Row_.Of -> ItemView(r.item, ui, isMain, settings.showThinking, threadId, highlight, receipts.of(r.item.key), title, r.repeat)
                            }
                        }
                        item("top") {
                            Box(Modifier.fillMaxWidth().padding(vertical = 12.dp), contentAlignment = Alignment.Center) {
                                when {
                                    ui.loadingOlder -> TurnSpinner(size = 14.dp, color = Ae.c.label)
                                    !ui.more -> Text("Start of the conversation", style = AeType.label, color = Ae.c.label)
                                }
                            }
                        }
                    }
                }
                // Back to the newest, with how many new messages arrived while reading above.
                if (!searching && !atBottom && all.isNotEmpty()) ScrollDownButton(unread, Modifier.align(Alignment.BottomEnd).padding(16.dp)) {
                    scope.launch { list.animateScrollToItem(0) }
                }
            }
            // Jump to the newest when sending.
            if (info?.archived == true) {
                Notice("Archived. Restore it to bring it back to the thread list.", Modifier.padding(horizontal = 12.dp, vertical = 6.dp), action = "Restore", onAction = { control("unarchive") })
            }
            if (isMain) dev.nullsect0r.aetheris.ui.InboxBar(Modifier.padding(horizontal = 16.dp, vertical = 2.dp), onResult = say)
            Composer(threadId, isMain, settings.dictation) { text, to, images ->
                Repo.send(threadId, text, to, images)
                scope.launch { list.animateScrollToItem(0) }
            }
        }
        SnackbarHost(snack, Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp)) { d ->
            Snackbar(d, shape = Square, containerColor = Ae.c.ink3, contentColor = Ae.c.bone, modifier = Modifier.border(1.dp, Ae.c.lineStrong))
        }
    }
}

@Composable
private fun Centered(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { content() }
}

@Composable
private fun EmptyThread(isMain: Boolean, title: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(32.dp)) {
        Mark(40.dp)
        Spacer(Modifier.height(16.dp))
        Text(
            if (isMain) "Ask Aetheris anything, or tell it what to build." else "Nothing in $title yet. Write to its worker, or switch to Aetheris below.",
            style = AeType.body, color = Ae.c.paper, textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun TopBar(
    title: String,
    isMain: Boolean,
    info: dev.nullsect0r.aetheris.net.ThreadInfo?,
    playing: Boolean,
    onBack: () -> Unit,
    control: (String) -> Unit,
    askStop: () -> Unit,
    askArchive: () -> Unit,
    onSearch: () -> Unit,
    /** Stop Aetheris (the main conversation, when the instance has the control routes). */
    askHold: (() -> Unit)? = null,
    /** Opens the activity feed (the main conversation). */
    onActivity: (() -> Unit)? = null,
    activityUnread: Int = 0,
) {
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconAction(AeIcons.Back, "Back", onBack)
        Column(Modifier.weight(1f).padding(horizontal = 4.dp).semantics(mergeDescendants = true) { heading() }) {
            Text(title, style = AeType.name, color = Ae.c.bone, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!isMain) {
                // the project's one status tag (core/ProjectStatus); a tap shows why
                val status = info?.let { ProjectStatus.of(it) }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (status != null) StatusTag(status)
                    val sub = info?.worker?.kind ?: info?.cwd
                    if (sub != null) {
                        Spacer(Modifier.width(8.dp))
                        Text(sub, style = AeType.monoSmall, color = Ae.c.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            } else Text("Main conversation", style = AeType.monoSmall, color = Ae.c.label)
        }
        if (playing) IconAction(AeIcons.VolumeOff, "Stop reading aloud", { ReadAloud.stop() }, tint = Ae.c.accentBright)
        if (onActivity != null) Box {
            IconAction(AeIcons.Activity, if (activityUnread > 0) "Activity, $activityUnread new" else "Activity", onActivity, tint = Ae.c.paper)
            if (activityUnread > 0) Text(
                if (activityUnread > 99) "99+" else "$activityUnread", style = AeType.monoSmall, color = Ae.c.ink,
                modifier = Modifier.align(Alignment.TopEnd).padding(top = 6.dp, end = 4.dp).background(Ae.c.accent).padding(horizontal = 4.dp),
            )
        }
        IconAction(AeIcons.Search, "Search this conversation", onSearch, tint = Ae.c.paper)
        if (askHold != null) IconAction(AeIcons.StopOutline, "Stop Aetheris", askHold, tint = Ae.c.danger)
        if (!isMain && info?.archived != true && dev.nullsect0r.aetheris.core.Control.stoppable(info?.worker?.state)) IconAction(AeIcons.StopOutline, "Stop $title", askStop, tint = Ae.c.danger)
        if (isMain) {
            Box {
                IconAction(AeIcons.More, "More", { menu = true })
                DropdownMenu(menu, { menu = false }, shape = Square, containerColor = Ae.c.ink2, modifier = Modifier.border(1.dp, Ae.c.lineStrong)) {
                    MenuItem("Jump to thread…", AeIcons.Search) { menu = false; AppEvents.switcher.value = true }
                }
            }
        }
        if (!isMain) {
            if (info?.running == true) IconAction(AeIcons.Interrupt, "Interrupt the current turn", { control("interrupt") }, tint = Ae.c.accentBright)
            Box {
                IconAction(AeIcons.More, "Worker controls", { menu = true })
                DropdownMenu(menu, { menu = false }, shape = Square, containerColor = Ae.c.ink2, modifier = Modifier.border(1.dp, Ae.c.lineStrong)) {
                    MenuItem("Jump to thread…", AeIcons.Search) { menu = false; AppEvents.switcher.value = true }
                    if (info?.running == true) MenuItem("Interrupt turn", AeIcons.Interrupt) { menu = false; control("interrupt") }
                    if (info?.paused == true) MenuItem("Resume project", AeIcons.Play) { menu = false; control("resume") }
                    else MenuItem("Pause project", AeIcons.Pause) { menu = false; control("pause") }
                    MenuItem("Stop agent…", AeIcons.StopOutline, danger = true) { menu = false; askStop() }
                    if (info?.archived == true) MenuItem("Restore project", AeIcons.Restore) { menu = false; control("unarchive") }
                    else MenuItem("Archive project…", AeIcons.Archive) { menu = false; askArchive() }
                }
            }
        }
    }
}

@Composable
private fun MenuItem(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, danger: Boolean = false, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(text, style = AeType.small, color = if (danger) Ae.c.danger else Ae.c.bone) },
        leadingIcon = { Icon(icon, null, Modifier.size(18.dp), tint = if (danger) Ae.c.danger else Ae.c.paper) },
        onClick = onClick, modifier = Modifier.heightIn(min = 48.dp),
    )
}

@Composable
private fun ItemView(item: Item, ui: ThreadUi, isMain: Boolean, showThinking: Boolean, threadId: String, highlight: String?, receipt: Receipts.Receipt?, title: String, repeat: SystemEvents.Repeated? = null) {
    when (item) {
        is MessageItem -> when {
            // What Aetheris writes to a worker (a brief, a follow-up) is user/aetheris: not the owner.
            item.role == "user" && item.source == "aetheris" -> AetherisToWorker(item, threadId, highlight)
            // A guest (or a guest's AI) writing into this agent's thread: theirs, not the owner's bubble.
            item.role == "user" && Sender.fromOthers(item) -> GuestMessage(item, threadId, highlight)
            item.role == "user" -> OwnerBubble(item, threadId, highlight, receipt, title)
            item.role == "assistant" -> AssistantMessage(item, isMain, threadId, highlight)
            item.source == "events" -> EventsInput(item, repeat)
            else -> SystemLine(item.text, "info")
        }
        is TurnItem -> TurnView(item, ui.live[item.turn], showThinking)
        is QuestionItem -> QuestionCard(item)
        is SystemItem -> SystemLine(item.text, item.level)
    }
}

@Composable
private fun OwnerBubble(m: MessageItem, threadId: String, highlight: String?, receipt: Receipts.Receipt?, title: String) {
    BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
        Column(horizontalAlignment = Alignment.End, modifier = Modifier.widthIn(max = maxWidth * 0.86f)) {
            if (m.attachments.isNotEmpty()) {
                AttachmentImages(m.attachments, Modifier.padding(bottom = if (m.text.isBlank()) 0.dp else 6.dp).alpha(if (m.pending && !m.failed) 0.7f else 1f), alignEnd = true)
            }
            if (m.text.isNotBlank()) MessageActions(m.text, threadId, Modifier
                .border(1.dp, if (m.failed) Ae.c.danger else Ae.c.lineStrong)
                .background(Ae.c.ink3)
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .alpha(if (m.pending && !m.failed) 0.7f else 1f),
            ) {
                // A reply that quotes a message: the quote quiet, behind a bar, then the reply.
                val (quote, rest) = remember(m.text) { Quotes.split(m.text) }
                Column {
                    if (quote != null) Row(Modifier.height(androidx.compose.foundation.layout.IntrinsicSize.Min).padding(bottom = if (rest.isEmpty()) 0.dp else 8.dp)) {
                        Box(Modifier.width(2.dp).fillMaxHeight().background(Ae.c.lineStrong))
                        Spacer(Modifier.width(10.dp))
                        Text(highlighted(quote, highlight, Ae.c), style = AeType.small, color = Ae.c.paper, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    }
                    if (rest.isNotEmpty()) Text(highlighted(rest, highlight, Ae.c), style = AeType.body, color = Ae.c.bone)
                }
            }
            val meta = when {
                m.failed -> null
                m.pending -> "Sending…"
                else -> listOfNotNull(
                    when (m.source) { "discord" -> "via Discord"; "voice" -> "by voice"; else -> null },
                    Format.clock(m.ts),
                    receipt?.text,
                ).joinToString(" · ")
            }
            if (m.failed) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Not sent", style = AeType.monoSmall, color = Ae.c.danger)
                    TextAction("Retry", { Repo.retry(threadId, m.clientId ?: return@TextAction, Repo.prefs.composeTarget(threadId).takeIf { threadId != "main" }) })
                    TextAction("Discard", { Repo.discard(threadId, m.clientId ?: return@TextAction) }, color = Ae.c.paper)
                }
            } else if (!meta.isNullOrEmpty()) {
                Text(meta, style = AeType.monoSmall, color = Ae.c.label, modifier = Modifier.padding(top = 4.dp).semantics { liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite })
            }
            // No reply: calm actions in the secondary colour, no banner.
            if (receipt != null && (receipt.resend || receipt.ask)) Row(verticalAlignment = Alignment.CenterVertically) {
                if (receipt.resend) TextAction("Resend", { Repo.resend(threadId, m) }, color = Ae.c.paper)
                if (receipt.ask) TextAction("Ask Aetheris", { Repo.send("main", Receipts.askText(title, m.text), null) }, color = Ae.c.paper)
            }
        }
    }
}

@Composable
private fun AssistantMessage(m: MessageItem, isMain: Boolean, threadId: String, highlight: String?) {
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        val to = remember(m) { Sender.toTag(m) }
        if (!isMain || m.source == "worker" || to != null) {
            val who = Sender.who(m).uppercase()
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(bottom = 6.dp)) {
                Text(who, style = AeType.labelBold, color = Ae.c.label)
                if (to != null) ToTag(to)
            }
        }
        if (m.text.isNotBlank()) MessageActions(m.text, threadId, Modifier.fillMaxWidth()) { MarkdownText(m.text, highlight = highlight) }
        AttachmentImages(m.attachments, Modifier.padding(top = if (m.text.isBlank()) 0.dp else 10.dp))
        Text(Format.clock(m.ts), style = AeType.monoSmall, color = Ae.c.label, modifier = Modifier.padding(top = 6.dp))
    }
}

/** The small "to Sam" / "to Sam's Claude" / "to you" beside a sender. */
@Composable
private fun ToTag(text: String) {
    Spacer(Modifier.width(8.dp))
    Text(text, style = AeType.monoSmall, color = if (text == "to you") Ae.c.bone else Ae.c.paper)
}

/** A guest's (or a guest AI's) message in the owner's agent thread: left-aligned under its sender, like a reply. */
@Composable
private fun GuestMessage(m: MessageItem, threadId: String, highlight: String?) {
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(bottom = 6.dp)) {
            Text(Sender.label(m), style = AeType.labelBold, color = Ae.c.paper)
            Sender.toTag(m)?.let { ToTag(it) }
            Spacer(Modifier.width(8.dp))
            Text(Format.clock(m.ts), style = AeType.monoSmall, color = Ae.c.label)
        }
        Row(Modifier.fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
            Box(Modifier.width(2.dp).fillMaxHeight().background(Ae.c.line))
            Spacer(Modifier.width(12.dp))
            Column {
                if (m.text.isNotBlank()) MessageActions(m.text, threadId, Modifier.fillMaxWidth()) { MarkdownText(m.text, highlight = highlight) }
                AttachmentImages(m.attachments, Modifier.padding(top = if (m.text.isBlank()) 0.dp else 8.dp))
            }
        }
    }
}

@Composable
private fun StreamingReply(text: String) {
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
        MarkdownText(text + " ▍")
    }
}

@Composable
private fun SystemLine(text: String, level: String) {
    val color = when (level) { "error" -> Ae.c.danger; "warn" -> Ae.c.bone; else -> Ae.c.label }
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f).height(1.dp).background(Ae.c.line))
        Text(
            (if (level == "warn") "! " else if (level == "error") "× " else "") + text,
            style = AeType.monoSmall, color = color, textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(max = 300.dp).padding(horizontal = 10.dp),
        )
        Box(Modifier.weight(1f).height(1.dp).background(Ae.c.line))
    }
}

@Composable
private fun QuestionCard(q: QuestionItem) {
    val scope = rememberCoroutineScope()
    var sent by rememberSaveable(q.qid) { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var free by rememberSaveable(q.qid + "free") { mutableStateOf("") }
    val answered = q.answer ?: sent
    // `a` is sent exactly as given: an option's full text, the recommendation, or a checked typed answer (core/Answers).
    fun answer(a: String?) {
        if (busy || a == null) return
        busy = true; error = null
        scope.launch {
            Repo.answer(q.qid, a)
                .onSuccess { sent = a; free = "" }
                .onFailure { error = if (it is ApiError && it.code == 409) "Already answered" else Repo.describe(it); if (it is ApiError && it.code == 409) sent = sent ?: "" }
            busy = false
        }
    }
    Column(
        Modifier.fillMaxWidth().border(1.dp, if (answered == null) Ae.c.accentBright else Ae.c.line).background(Ae.c.ink2).padding(16.dp)
            .semantics(mergeDescendants = false) { },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(AeIcons.Question, null, Modifier.size(16.dp), tint = if (answered == null) Ae.c.accentBright else Ae.c.label)
            Spacer(Modifier.width(8.dp))
            Text(
                listOfNotNull("QUESTION", q.project?.uppercase(), if (q.urgency == "high" || q.urgency == "urgent") "URGENT" else null).joinToString(" · "),
                style = AeType.labelBold, color = if (answered == null) Ae.c.accentBright else Ae.c.label,
            )
        }
        SelectionContainer { MarkdownText(q.question) }
        if (answered != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(AeIcons.Check, null, Modifier.size(16.dp), tint = Ae.c.ok)
                Spacer(Modifier.width(8.dp))
                Text(
                    when {
                        answered.isEmpty() -> "Answered"
                        q.answeredBy == "aetheris" -> "Aetheris answered: $answered"
                        else -> "Answered: $answered"
                    },
                    style = AeType.small, color = Ae.c.paper,
                )
            }
        } else {
            if (q.options.isEmpty()) {
                PrimaryButton("Use the recommendation", { answer(Answers.RECOMMENDATION) }, Modifier.fillMaxWidth(), enabled = !busy)
            }
            q.options.forEachIndexed { i, o ->
                SecondaryButton(o, { answer(Answers.option(q.options, i)) }, Modifier.fillMaxWidth(), enabled = !busy)
            }
            Row(Modifier.fillMaxWidth().border(1.dp, Ae.c.lineStrong).background(Ae.c.ink), verticalAlignment = Alignment.CenterVertically) {
                BasicTextField(
                    free, { free = it; error = null }, Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 12.dp).semantics { contentDescription = "Your answer" },
                    textStyle = AeType.body.copy(color = Ae.c.bone), cursorBrush = SolidColor(Ae.c.accentBright), maxLines = 4,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    decorationBox = { inner -> Box { if (free.isEmpty()) Text(if (q.options.isEmpty()) "Or write your own answer" else "Or write an answer", style = AeType.body, color = Ae.c.label); inner() } },
                )
                IconAction(AeIcons.Send, "Send answer", { Answers.problem(free, q.options)?.let { error = it } ?: answer(free.trim()) }, enabled = free.isNotBlank() && !busy, tint = Ae.c.accentBright)
            }
            if (busy) Text("Sending…", style = AeType.monoSmall, color = Ae.c.label)
        }
        error?.let { Text(it, style = AeType.small, color = Ae.c.danger) }
    }
}

@Composable
private fun Composer(threadId: String, isMain: Boolean, dictationOn: Boolean, onSend: (String, String?, List<Attachment>) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    // Images for the next message: each uploads as soon as it's picked.
    val picks = remember(threadId) { mutableStateListOf<Pick>() }
    var n by remember { mutableIntStateOf(1) }
    fun upload(p: Pick) {
        p.error = null
        p.job = scope.launch {
            runCatching { Repo.upload(Images.prepare(ctx, p.uri, p.n)) }
                .onSuccess { p.attachment = it }
                .onFailure { if (it !is kotlinx.coroutines.CancellationException) p.error = Repo.describe(it) }
        }
    }
    fun add(uris: List<Uri>) {
        val room = Uploads.MAX_PER_MESSAGE - picks.size
        if (uris.size > room) Toast.makeText(ctx, "At most ${Uploads.MAX_PER_MESSAGE} images a message", Toast.LENGTH_SHORT).show()
        uris.take(room.coerceAtLeast(0)).forEach { u -> Pick(u, n++).also { picks += it; upload(it) } }
    }
    val pickImages = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(Uploads.MAX_PER_MESSAGE)) { add(it) }
    // Images shared into the app for this thread.
    LaunchedEffect(threadId) {
        AppEvents.compose.collect { c -> if (c != null && c.first == threadId) { AppEvents.compose.value = null; add(c.second) } }
    }
    // The unsent text survives leaving the thread and restarting the app (Prefs drafts).
    var field by rememberSaveable(threadId, stateSaver = TextFieldValue.Saver) {
        val d = Repo.prefs.draft(threadId)
        mutableStateOf(TextFieldValue(d, TextRange(d.length)))
    }
    val text = field.text
    fun setText(t: String) { field = TextFieldValue(t, TextRange(t.length)) }
    LaunchedEffect(threadId, field.text) { kotlinx.coroutines.delay(400); Repo.prefs.setDraft(threadId, field.text) }
    val latest by rememberUpdatedState(field.text)
    DisposableEffect(threadId) { onDispose { Repo.prefs.setDraft(threadId, latest) } }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    // "Reply with quote" from a message's menu: the quote goes first, the cursor after it.
    LaunchedEffect(threadId) {
        AppEvents.quote.collect { q ->
            if (q != null && q.first == threadId) {
                AppEvents.quote.value = null
                setText(Quotes.prefix(q.second) + field.text.trimStart())
                runCatching { focus.requestFocus() }
                keyboard?.show()
            }
        }
    }
    val view = LocalView.current
    var to by rememberSaveable(threadId) { mutableStateOf(Repo.prefs.composeTarget(threadId)) }
    var listening by remember { mutableStateOf(false) }
    var base by remember { mutableStateOf("") }
    var dictError by remember { mutableStateOf<String?>(null) }
    val dictation = remember {
        Dictation(ctx, onText = { t, _ -> setText((base + " " + t).trim()) }, onEnd = { err -> listening = false; dictError = err })
    }
    DisposableEffect(Unit) { onDispose { dictation.stop() } }
    val askMic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) { base = text; listening = true; dictation.start() } else dictError = "Dictation needs the microphone permission"
    }
    fun mic() {
        if (listening) { dictation.stop(); listening = false; return }
        if (!dictation.available) { dictError = "No speech recogniser on this phone"; return }
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            base = text; listening = true; dictation.start()
        } else askMic.launch(Manifest.permission.RECORD_AUDIO)
    }
    val ready by remember { derivedStateOf { picks.all { it.attachment != null } } }
    val canSend by remember { derivedStateOf { (field.text.isNotBlank() || picks.isNotEmpty()) && ready } }
    fun send() {
        val t = text.trim()
        if (!canSend) return
        if (listening) { dictation.stop(); listening = false }
        onSend(t, if (isMain) null else to, picks.mapNotNull { it.attachment })
        // A short confirming buzz, as on the watch.
        view.performHapticFeedback(if (android.os.Build.VERSION.SDK_INT >= 30) android.view.HapticFeedbackConstants.CONFIRM else android.view.HapticFeedbackConstants.KEYBOARD_TAP)
        setText("")
        Repo.prefs.setDraft(threadId, "")
        picks.clear()
    }

    Column(Modifier.fillMaxWidth().background(Ae.c.ink)) {
        Hairline(color = Ae.c.lineStrong)
        if (!isMain) {
            Row(Modifier.padding(start = 16.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("TO", style = AeType.label, color = Ae.c.label)
                Spacer(Modifier.width(10.dp))
                Segment("Worker", to == "worker") { to = "worker"; Repo.prefs.setComposeTarget(threadId, "worker") }
                Segment("Aetheris", to == "aetheris") { to = "aetheris"; Repo.prefs.setComposeTarget(threadId, "aetheris") }
            }
        }
        dictError?.let {
            Text(it, style = AeType.small, color = Ae.c.danger, modifier = Modifier.padding(start = 16.dp, top = 6.dp))
            LaunchedEffect(it) { kotlinx.coroutines.delay(4000); dictError = null }
        }
        if (picks.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, top = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                picks.forEach { p -> PickThumb(p, onRemove = { p.job?.cancel(); picks.remove(p) }, onRetry = { upload(p) }) }
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 8.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.Bottom) {
            IconAction(AeIcons.Attach, "Attach images", {
                if (picks.size >= Uploads.MAX_PER_MESSAGE) Toast.makeText(ctx, "At most ${Uploads.MAX_PER_MESSAGE} images a message", Toast.LENGTH_SHORT).show()
                else pickImages.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            }, tint = Ae.c.paper)
            Box(
                Modifier.weight(1f).heightIn(min = 48.dp).border(1.dp, Ae.c.lineStrong).background(Ae.c.ink2).padding(horizontal = 12.dp, vertical = 12.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                val placeholder = when {
                    listening -> "Listening…"
                    picks.isNotEmpty() -> "Add a message (optional)"
                    isMain -> "Message Aetheris"
                    to == "aetheris" -> "Ask Aetheris about this project"
                    else -> "Message the worker"
                }
                BasicTextField(
                    field, { field = it },
                    Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = placeholder },
                    textStyle = AeType.body.copy(color = Ae.c.bone),
                    cursorBrush = SolidColor(Ae.c.accentBright),
                    maxLines = 7,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    keyboardActions = KeyboardActions.Default,
                    decorationBox = { inner -> Box { if (text.isEmpty()) Text(placeholder, style = AeType.body, color = Ae.c.label); inner() } },
                )
            }
            if (dictationOn) {
                Spacer(Modifier.width(4.dp))
                IconAction(AeIcons.Mic, if (listening) "Stop dictation" else "Dictate", ::mic, tint = if (listening) Ae.c.accentBright else Ae.c.paper)
            }
            Spacer(Modifier.width(4.dp))
            Box(
                Modifier.size(48.dp).background(if (canSend) Ae.c.accent else Ae.c.ink3)
                    .clickable(enabled = canSend, role = Role.Button, onClickLabel = "Send") { send() }
                    .semantics { contentDescription = "Send" },
                contentAlignment = Alignment.Center,
            ) {
                Icon(AeIcons.Send, null, Modifier.size(22.dp), tint = if (canSend) Ae.c.ink else Ae.c.label)
            }
        }
    }
}

@Composable
private fun Segment(text: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.heightIn(min = 48.dp)
            .border(1.dp, if (on) Ae.c.accentBright else Ae.c.line)
            .background(if (on) Ae.c.ink3 else Ae.c.ink)
            .clickable(role = Role.RadioButton, onClickLabel = "Send to $text") { onClick() }
            .semantics { selected = on }
            .padding(horizontal = 12.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text.uppercase(), style = AeType.labelBold.copy(fontFamily = PlexMono), color = if (on) Ae.c.accentBright else Ae.c.paper)
    }
}

/** user/aetheris in a project thread: Aetheris briefing or following up with the worker. */
@Composable
private fun AetherisToWorker(m: MessageItem, threadId: String, highlight: String?) {
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(bottom = 6.dp)) {
            Mark(14.dp)
            Spacer(Modifier.width(8.dp))
            Text("AETHERIS → WORKER", style = AeType.labelBold, color = Ae.c.label)
            Spacer(Modifier.width(8.dp))
            Text(Format.clock(m.ts), style = AeType.monoSmall, color = Ae.c.label)
        }
        Row(Modifier.fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
            Box(Modifier.width(2.dp).fillMaxHeight().background(Ae.c.lineStrong))
            Spacer(Modifier.width(12.dp))
            Column {
                if (m.text.isNotBlank()) MessageActions(m.text, threadId, Modifier.fillMaxWidth()) { MarkdownText(m.text, color = Ae.c.paper, style = AeType.small, highlight = highlight) }
                AttachmentImages(m.attachments, Modifier.padding(top = 8.dp), small = true)
            }
        }
    }
}

/** system/events: the input of a background turn (worker events, the audit). Collapsed to one line. */
@Composable
private fun EventsInput(m: MessageItem, repeat: SystemEvents.Repeated? = null) {
    var open by rememberSaveable(m.key) { mutableStateOf(false) }
    val preview = remember(m.text) { SystemEvents.preview(m.text) }
    Column(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = if (open) "Hide the full input" else "Show the full input") { open = !open },
    ) {
        Row(Modifier.fillMaxWidth().heightIn(min = 32.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).height(1.dp).background(Ae.c.line))
            Text(
                "Worker events · " + SystemEvents.stamp(m.ts, repeat) { Format.clock(it) } + if (open) " ▴" else " ▾",
                style = AeType.monoSmall, color = Ae.c.label, modifier = Modifier.padding(horizontal = 10.dp),
            )
            Box(Modifier.weight(1f).height(1.dp).background(Ae.c.line))
        }
        // What happened, in one or two lines; the brain's full prompt only on demand.
        if (!open && preview.isNotBlank()) {
            Text(
                preview, style = AeType.small, color = Ae.c.paper, maxLines = 2,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth().padding(top = 2.dp, bottom = 6.dp),
            )
        }
        if (open) SelectionContainer {
            Text(m.text, style = AeType.monoSmall, color = Ae.c.paper, modifier = Modifier.fillMaxWidth().border(1.dp, Ae.c.line).background(Ae.c.ink2).padding(12.dp))
        }
    }
}

/** An image picked for the next message: uploading, uploaded ([attachment]) or failed ([error]). */
private class Pick(val uri: Uri, val n: Int) {
    var attachment by mutableStateOf<Attachment?>(null)
    var error by mutableStateOf<String?>(null)
    var job: Job? = null
}

/** A composer thumbnail with its remove button; a spinner while uploading, tap to retry a failed one. */
@Composable
private fun PickThumb(p: Pick, onRemove: () -> Unit, onRetry: () -> Unit) {
    Box(Modifier.size(88.dp)) {
        Box(
            Modifier.align(Alignment.BottomStart).size(72.dp)
                .border(1.dp, if (p.error != null) Ae.c.danger else Ae.c.lineStrong)
                .clickable(enabled = p.error != null, role = Role.Button, onClickLabel = "Retry the upload") { onRetry() }
                .semantics { contentDescription = when { p.error != null -> "Image, upload failed: ${p.error}"; p.attachment == null -> "Image, uploading"; else -> "Image, ready" } },
        ) {
            LocalThumb(p.uri, 72.dp)
            if (p.attachment == null) Box(Modifier.matchParentSize().background(Ae.c.scrim), contentAlignment = Alignment.Center) {
                if (p.error != null) Icon(AeIcons.Refresh, null, Modifier.size(20.dp), tint = Ae.c.danger) else TurnSpinner(size = 14.dp)
            }
        }
        // The remove button: a 48 dp target over the thumbnail's corner.
        Box(
            Modifier.align(Alignment.TopEnd).size(48.dp).clickable(role = Role.Button, onClickLabel = "Remove") { onRemove() }
                .semantics { contentDescription = "Remove image" },
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(24.dp).background(Ae.c.ink3).border(1.dp, Ae.c.lineStrong), contentAlignment = Alignment.Center) {
                Icon(AeIcons.Close, null, Modifier.size(14.dp), tint = Ae.c.bone)
            }
        }
    }
}

// ------------------------------------------------------------------ a message's long-press menu

/**
 * Long-press a message: Copy text, Share, Read aloud (the instance's voice when voice replies are
 * on, else the phone's), Reply with quote (its first line, into the composer), Select text (turns
 * on selection for this message; a tap turns it off). Code blocks keep their own copy button.
 */
@Composable
private fun MessageActions(text: String, threadId: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val ctx = LocalContext.current
    val clip = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    var menu by remember { mutableStateOf(false) }
    var selecting by remember(text) { mutableStateOf(false) }
    Box(
        modifier.combinedClickable(
            interactionSource = remember { MutableInteractionSource() }, indication = null,
            onClickLabel = if (selecting) "Stop selecting" else null,
            onClick = { if (selecting) selecting = false },
            onLongClickLabel = "Message actions",
            onLongClick = { haptic.performHapticFeedback(HapticFeedbackType.LongPress); menu = true },
        ),
    ) {
        if (selecting) SelectionContainer { content() } else content()
        DropdownMenu(menu, { menu = false }, shape = Square, containerColor = Ae.c.ink2, modifier = Modifier.border(1.dp, Ae.c.lineStrong)) {
            MenuItem("Copy text", AeIcons.Copy) {
                menu = false
                scope.launch { clip.setClipEntry(ClipEntry(ClipData.newPlainText("text", text))) }
                Toast.makeText(ctx, "Copied", Toast.LENGTH_SHORT).show()
            }
            MenuItem("Share", AeIcons.Share) {
                menu = false
                val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, text)
                ctx.startActivity(android.content.Intent.createChooser(send, null).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            MenuItem("Read aloud", AeIcons.Volume) { menu = false; ReadAloud.read(ctx, text) }
            MenuItem("Reply with quote", AeIcons.Quote) { menu = false; AppEvents.quote.value = threadId to text }
            MenuItem("Select text", AeIcons.TextSelect) { menu = false; selecting = true }
        }
    }
}

// ------------------------------------------------------------------ search within the thread

@Composable
private fun SearchBar(query: String, onChange: (String) -> Unit, onClose: () -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconAction(AeIcons.Back, "Close search", onClose)
        Box(Modifier.weight(1f).padding(horizontal = 4.dp), contentAlignment = Alignment.CenterStart) {
            BasicTextField(
                query, onChange,
                Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = "Search this conversation" },
                singleLine = true,
                textStyle = AeType.body.copy(color = Ae.c.bone),
                cursorBrush = SolidColor(Ae.c.accentBright),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                decorationBox = { inner -> Box { if (query.isEmpty()) Text("Search this conversation", style = AeType.body, color = Ae.c.label); inner() } },
            )
        }
        if (query.isNotEmpty()) IconAction(AeIcons.Close, "Clear", { onChange("") }, tint = Ae.c.paper)
    }
}

/** The loaded messages that match, newest first, each an excerpt with the matches marked; tap opens it in the thread.
 *  Below them, older matches the server found across all history (tap loads back to it). */
@Composable
private fun SearchResults(ui: ThreadUi, query: String, isMain: Boolean, threadId: String, onOpenOlder: (Long) -> Unit, onOpen: (String) -> Unit) {
    val matches = remember(ui.items, query) { ThreadSearch.filter(ui.items, query).asReversed() }
    val count = remember(matches, query) { ThreadSearch.count(matches, query) }
    var older by remember(threadId) { mutableStateOf<Pair<String, List<dev.nullsect0r.aetheris.core.Event>>>("" to emptyList()) }
    var searchingOlder by remember { mutableStateOf(false) }
    LaunchedEffect(query, threadId) {
        val q = query.trim()
        if (q.length < 3) { older = "" to emptyList(); return@LaunchedEffect }
        kotlinx.coroutines.delay(300)
        searchingOlder = true
        val hits = Repo.searchOlder(threadId, q)
        older = q to hits
        searchingOlder = false
    }
    val olderHits = if (older.first == query.trim()) older.second else emptyList()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = 8.dp)) {
        item("summary") {
            val line = when {
                query.isBlank() -> "Type to search this conversation."
                matches.isEmpty() -> "Nothing matches \u201c${query.trim()}\u201d in the loaded messages."
                else -> "$count ${if (count == 1) "match" else "matches"} in ${matches.size} ${if (matches.size == 1) "message" else "messages"}"
            }
            Text(line, style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite })
        }
        items(matches, key = { it.key }) { m ->
            val who = Sender.who(m).uppercase()
            val snippet = remember(m.text, query) { TextSearch.snippet(TextSearch.plain(m.text), query, 70) }
            Column(
                Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Show in the conversation") { onOpen(m.key) }
                    .padding(horizontal = 20.dp, vertical = 12.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(who, style = AeType.labelBold, color = Ae.c.label)
                    Spacer(Modifier.width(8.dp))
                    Text(Format.relative(m.ts), style = AeType.monoSmall, color = Ae.c.label)
                }
                Spacer(Modifier.height(4.dp))
                Text(highlighted(snippet, query, Ae.c), style = AeType.small, color = Ae.c.paper, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
            Hairline()
        }
        if (olderHits.isNotEmpty()) {
            item("older-head") {
                Text("OLDER MESSAGES", style = AeType.labelBold, color = Ae.c.label, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 4.dp))
            }
            items(olderHits, key = { "o${it.id}" }) { e ->
                val who = remember(e) { Sender.who(Timeline.message(e)).uppercase() }
                val text = e.str("text").orEmpty()
                val snippet = remember(text, query) { TextSearch.snippet(TextSearch.plain(text), query, 70) }
                Column(
                    Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Load and show in the conversation") { e.id?.let(onOpenOlder) }
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(who, style = AeType.labelBold, color = Ae.c.label)
                        Spacer(Modifier.width(8.dp))
                        Text(Format.relative(e.ts), style = AeType.monoSmall, color = Ae.c.label)
                    }
                    Spacer(Modifier.height(4.dp))
                    Text(highlighted(snippet, query, Ae.c), style = AeType.small, color = Ae.c.paper, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
                Hairline()
            }
        } else if (query.trim().length >= 3 && searchingOlder) item("older-wait") {
            Text("Searching older messages…", style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(20.dp))
        } else if (ui.more && query.isNotBlank() && query.trim().length < 3) item("older") {
            Text("Type 3 or more characters to search older messages too.", style = AeType.small, color = Ae.c.label, modifier = Modifier.padding(20.dp))
        }
    }
}

/** The round-the-corner "to the newest" button, with a count of messages that arrived meanwhile. */
@Composable
private fun ScrollDownButton(unread: Int, modifier: Modifier, onClick: () -> Unit) {
    Box(modifier) {
        Box(
            Modifier.size(48.dp).border(1.dp, Ae.c.lineStrong).background(Ae.c.ink3)
                .clickable(role = Role.Button, onClickLabel = "Scroll to the newest") { onClick() }
                .semantics { contentDescription = if (unread > 0) "$unread new, scroll to the newest" else "Scroll to the newest" },
            contentAlignment = Alignment.Center,
        ) {
            Icon(AeIcons.ArrowDown, null, Modifier.size(20.dp), tint = Ae.c.bone)
        }
        if (unread > 0) Box(Modifier.align(Alignment.TopEnd).offset(x = 6.dp, y = (-6).dp).background(Ae.c.accent).padding(horizontal = 6.dp, vertical = 1.dp)) {
            Text(if (unread > 99) "99+" else unread.toString(), style = AeType.labelBold, color = Ae.c.ink)
        }
    }
}
