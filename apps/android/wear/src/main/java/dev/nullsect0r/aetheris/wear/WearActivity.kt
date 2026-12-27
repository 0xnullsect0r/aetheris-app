// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.Manifest
import android.app.RemoteInput
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.speech.RecognizerIntent
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.derivedStateOf
import kotlinx.coroutines.flow.distinctUntilChanged
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.AlertDialog
import androidx.wear.compose.material3.AlertDialogDefaults
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.EdgeButton
import androidx.wear.compose.material3.FilledTonalButton
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.OutlinedButton
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.SwitchButton
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TimeText
import androidx.wear.compose.navigation.SwipeDismissableNavHost
import androidx.wear.compose.navigation.composable
import androidx.wear.compose.navigation.rememberSwipeDismissableNavController
import androidx.wear.input.RemoteInputIntentHelper
import androidx.wear.remote.interactions.RemoteActivityHelper
import dev.nullsect0r.aetheris.core.Answers
import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.Freshness
import dev.nullsect0r.aetheris.core.QuestionItem
import dev.nullsect0r.aetheris.core.Quotes
import dev.nullsect0r.aetheris.core.StaleTurns
import dev.nullsect0r.aetheris.core.TurnItem
import dev.nullsect0r.aetheris.net.ThreadInfo
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.guava.await
import kotlinx.coroutines.launch

/** Aetheris blue on black (the shared design system's accent pair), used sparingly. */
private object C {
    val accent = Color(0xFF4AA8F5)
    val bright = Color(0xFF8DCBFA)
    val bone = Color(0xFFE2DAC2)
    val paper = Color(0xFFB2AC94)
    val label = Color(0xFF8C8972)
    val ink2 = Color(0xFF0D100D)
    val ink3 = Color(0xFF151914)
    val line = Color(0xFF262A22)
    val ok = Color(0xFF6FBF73)
    val danger = Color(0xFFE5705C)
    val warn = Color(0xFFE0A85A)
}

/** Rounded on the watch: square corners get clipped by a round screen (the phone keeps square ones). */
private val Card = RoundedCornerShape(20.dp)

private fun icon(name: String, vararg d: String): ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
    d.forEach { addPath(PathParser().parsePathString(it).toNodes(), stroke = SolidColor(Color.Black), strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) }
}.build()

private val Mic = icon("mic", "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v3")
private val Send = icon("send", "m5 12 7-7 7 7", "M12 19V5")

/** A short confirming buzz (send, answer). */
private fun View.confirm() { performHapticFeedback(HapticFeedbackConstants.CONFIRM) }

class WearActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WearRepo.init(this)
        Ambient.attach(this)
        handle(intent)
        setContent { WearRoot() }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    /** The tile (or the complication, a notification, the Ask tile's dictation) can open a thread, a question or a draft. */
    private fun handle(i: Intent?) {
        val t = i?.getStringExtra(EXTRA_THREAD) ?: return
        i.getStringExtra(EXTRA_DRAFT)?.let { WearRepo.draft.value = it; open.value = t to DRAFT; return }
        open.value = t to i.getStringExtra(EXTRA_QID)
    }

    companion object {
        const val EXTRA_THREAD = "thread"
        const val EXTRA_QID = "qid"
        const val EXTRA_DRAFT = "draft"
        /** In [open]: go to the dictation confirm screen rather than a question. */
        const val DRAFT = "\u0000draft"
        val open = MutableStateFlow<Pair<String, String?>?>(null)
    }
}

@Composable
private fun WearTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ColorScheme(
            primary = C.accent, onPrimary = Color.Black, primaryContainer = C.ink3, onPrimaryContainer = C.bone,
            surfaceContainer = C.ink3, surfaceContainerLow = C.ink2, surfaceContainerHigh = C.ink3,
            onSurface = C.bone, onSurfaceVariant = C.paper, background = Color.Black, onBackground = C.bone,
            outline = C.line, outlineVariant = C.line,
        ),
        content = content,
    )
}

private object Routes {
    const val HOME = "home"
    const val SETUP = "setup"
    const val PAIR = "pair"
    const val SETTINGS = "settings"
    fun thread(id: String) = "thread/" + Uri.encode(id)
    fun question(t: String, q: String) = "question/" + Uri.encode(t) + "/" + Uri.encode(q)
    fun dictate(t: String) = "dictate/" + Uri.encode(t)
    fun message(t: String, key: String) = "message/" + Uri.encode(t) + "/" + Uri.encode(key)
    fun turn(t: String, key: String) = "turn/" + Uri.encode(t) + "/" + Uri.encode(key)
    fun project(t: String) = "project/" + Uri.encode(t)
}

@Composable
private fun WearRoot() {
    val paired by WearRepo.paired.collectAsState()
    val ambient by Ambient.state.collectAsState()
    WearTheme {
        val nav = rememberSwipeDismissableNavController()
        Box(Modifier.fillMaxSize()) {
            AppScaffold(timeText = { TimeText() }) {
                LaunchedEffect(paired) {
                    nav.navigate(if (paired) Routes.HOME else Routes.SETUP) { popUpTo(0) { inclusive = true } }
                }
                val open by WearActivity.open.collectAsState()
                LaunchedEffect(open, paired) {
                    val o = open ?: return@LaunchedEffect
                    if (!paired) return@LaunchedEffect
                    nav.navigate(when (o.second) {
                        null -> Routes.thread(o.first)
                        WearActivity.DRAFT -> Routes.dictate(o.first)
                        else -> Routes.question(o.first, o.second!!)
                    })
                    WearActivity.open.value = null
                }
                SwipeDismissableNavHost(nav, startDestination = if (paired) Routes.HOME else Routes.SETUP) {
                    composable(Routes.SETUP) { SetupScreen { nav.navigate(Routes.PAIR) } }
                    composable(Routes.PAIR) { PairScreen() }
                    composable(Routes.HOME) {
                        HomeScreen(
                            onThread = { nav.navigate(Routes.thread(it)) },
                            onQuestion = { t, q -> nav.navigate(Routes.question(t, q)) },
                            onProject = { nav.navigate(Routes.project(it)) },
                            onSettings = { nav.navigate(Routes.SETTINGS) },
                        )
                    }
                    composable("thread/{id}") { e ->
                        val id = e.arguments?.getString("id") ?: "main"
                        ThreadScreen(
                            id, onQuestion = { q -> nav.navigate(Routes.question(id, q)) }, onDictated = { nav.navigate(Routes.dictate(id)) },
                            onImage = { nav.navigate("image") }, onMessage = { k -> nav.navigate(Routes.message(id, k)) }, onTurn = { k -> nav.navigate(Routes.turn(id, k)) },
                        )
                    }
                    composable("question/{thread}/{qid}") { e ->
                        QuestionScreen(e.arguments?.getString("thread") ?: "main", e.arguments?.getString("qid") ?: "", onDone = { nav.popBackStack() })
                    }
                    composable("dictate/{thread}") { e -> DictateScreen(e.arguments?.getString("thread") ?: "main", onDone = { nav.popBackStack() }) }
                    composable("message/{thread}/{key}") { e ->
                        val t = e.arguments?.getString("thread") ?: "main"
                        MessageScreen(t, e.arguments?.getString("key") ?: "", onDictated = { nav.popBackStack(); nav.navigate(Routes.dictate(t)) }, onDone = { nav.popBackStack() })
                    }
                    composable("turn/{thread}/{key}") { e -> TurnScreen(e.arguments?.getString("thread") ?: "main", e.arguments?.getString("key") ?: "") }
                    composable("project/{id}") { e ->
                        val id = e.arguments?.getString("id") ?: ""
                        ProjectScreen(id, onOpen = { nav.popBackStack(); nav.navigate(Routes.thread(id)) }, onDone = { nav.popBackStack() })
                    }
                    composable("image") { ImageScreen() }
                    composable(Routes.SETTINGS) { SettingsScreen() }
                }
            }
            // Always-on: a calm, low-power layer over the app (which stays composed underneath,
            // so leaving ambient returns to exactly where it was).
            ambient?.let { mode ->
                val entry by nav.currentBackStackEntryFlow.collectAsState(null)
                val route = entry?.destination?.route.orEmpty()
                val thread = if (route.startsWith("thread/") || route.startsWith("question/") || route.startsWith("dictate/") || route.startsWith("message/") || route.startsWith("turn/"))
                    entry?.arguments?.getString("id") ?: entry?.arguments?.getString("thread") else null
                AmbientScreen(mode, if (paired) thread else null, paired)
            }
        }
    }
}

// ------------------------------------------------------------------ input

/**
 * One tap → the system's speech input; when the watch has none, Wear's input picker (voice or
 * keyboard). [voiceFirst] false goes straight to the picker (addresses and codes).
 */
@Composable
private fun rememberInput(label: String, voiceFirst: Boolean = true, onText: (String) -> Unit): () -> Unit {
    val speech = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        r.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }?.let(onText)
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        r.data?.let { RemoteInput.getResultsFromIntent(it) }?.getCharSequence(KEY)?.toString()?.trim()?.takeIf { it.isNotEmpty() }?.let(onText)
    }
    fun launchPicker() {
        val i = RemoteInputIntentHelper.createActionRemoteInputIntent()
        RemoteInputIntentHelper.putRemoteInputsExtra(i, listOf(RemoteInput.Builder(KEY).setLabel(label).build()))
        picker.launch(i)
    }
    return {
        if (!voiceFirst) launchPicker() else try {
            speech.launch(
                Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_PROMPT, label),
            )
        } catch (_: ActivityNotFoundException) {
            launchPicker()
        }
    }
}

private const val KEY = "text"

@Composable
private fun Header(text: String, color: Color = C.bone) {
    ListHeader(Modifier.semantics { heading() }) { Text(text, fontWeight = FontWeight.Bold, color = color, maxLines = 2, textAlign = TextAlign.Center) }
}

@Composable
private fun Note(text: String, color: Color = C.paper, size: Int = 14) {
    Text(text, color = color, fontSize = size.sp, lineHeight = (size + 5).sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp))
}

// ------------------------------------------------------------------ setup

@Composable
private fun SetupScreen(onCode: () -> Unit) {
    val state = rememberScalingLazyListState()
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item { Header("Connect Aetheris") }
            item { Note("Both apps from Google Play: on the phone, open Aetheris → Settings → Set up watch.", C.bone, 15) }
            item { Note("Otherwise (an app from GitHub, or no phone app): pair with a code.", C.paper) }
            item { Button(onClick = onCode, modifier = Modifier.fillMaxWidth(), label = { Text("Pair with a code") }) }
            item { Note("Codes: your instance's website → Settings → Phones → Pair a phone, or the phone app → Settings → Pairing code for another device.", C.label, 12) }
        }
    }
}

/**
 * Pair on the watch: the instance address, then an 8-character code; the watch becomes device
 * "Watch". In-app fields (the watch keyboard, or its mic key), so what was typed stays visible.
 */
@Composable
private fun PairScreen() {
    val scope = rememberCoroutineScope()
    val view = LocalView.current
    var address by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var url by rememberSaveable { mutableStateOf<String?>(null) }
    var name by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    fun check() {
        val u = WearModel.spokenUrl(address)
        if (u == null) { error = "That isn't an address. Try aetheris.example.com."; return }
        busy = true; error = null
        scope.launch {
            WearRepo.checkInstance(u)
                .onSuccess { url = u; name = it }
                .onFailure { error = "Couldn't reach ${u.removePrefix("https://")}: ${WearRepo.describe(it)}" }
            busy = false
        }
    }
    fun pair() {
        val c = WearModel.spokenCode(code)
        val u = url
        if (c == null || u == null) { error = "A code has 8 letters and digits."; return }
        busy = true; error = null
        scope.launch {
            WearRepo.pairWithCode(u, c, name)
                .onSuccess { view.confirm() } // paired: the app moves on to home by itself
                .onFailure { error = if ((it as? dev.nullsect0r.aetheris.net.ApiError)?.code in listOf(400, 404, 410, 422)) "That code didn't work. Codes are single use and last 10 minutes." else WearRepo.describe(it) }
            busy = false
        }
    }
    val state = rememberScalingLazyListState()
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item { Header(if (url == null) "1 · Your instance" else "2 · The code") }
            if (url == null) {
                item { Note("The address you open in the browser.", C.paper, 14) }
                item {
                    Field(address, { address = it; error = null }, "aetheris.example.com",
                        KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false, imeAction = ImeAction.Go), KeyboardActions(onGo = { check() }))
                }
                item { Button(onClick = { check() }, enabled = !busy && address.isNotBlank(), modifier = Modifier.fillMaxWidth(), label = { Text(if (busy) "Checking…" else "Continue") }) }
            } else {
                item { Note("$name · ${url!!.removePrefix("https://")}", C.bright, 14) }
                item { Note("The 8-character code from Settings → Phones → Pair a phone.", C.paper, 14) }
                item {
                    Field(code, { code = dev.nullsect0r.aetheris.core.PairCode.clean(it); error = null }, "ABCD2345",
                        KeyboardOptions(capitalization = KeyboardCapitalization.Characters, keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                        KeyboardActions(onDone = { pair() }), mono = true)
                }
                item { Button(onClick = { pair() }, enabled = !busy && code.length == 8, modifier = Modifier.fillMaxWidth(), label = { Text(if (busy) "Pairing…" else "Pair") }) }
                item { OutlinedButton(onClick = { url = null; error = null }, modifier = Modifier.fillMaxWidth(), label = { Text("Other address") }) }
            }
            error?.let { e -> item { Note(e, C.danger, 13) } }
        }
    }
}

/** A text field for the watch: one line, big, in a rounded box; tap opens the keyboard. */
@Composable
private fun Field(value: String, onChange: (String) -> Unit, placeholder: String, options: KeyboardOptions, actions: KeyboardActions, mono: Boolean = false) {
    Box(Modifier.fillMaxWidth().border(1.dp, C.line, Card).background(C.ink2, Card).padding(horizontal = 14.dp, vertical = 12.dp)) {
        BasicTextField(
            value, onChange, singleLine = true,
            textStyle = TextStyle(color = C.bone, fontSize = if (mono) 20.sp else 16.sp, letterSpacing = if (mono) 2.sp else 0.sp, fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default),
            cursorBrush = SolidColor(C.bright), keyboardOptions = options, keyboardActions = actions,
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = placeholder },
            decorationBox = { inner -> Box { if (value.isEmpty()) Text(placeholder, color = C.label, fontSize = 16.sp); inner() } },
        )
    }
}

// ------------------------------------------------------------------ home

@Composable
private fun Dot(color: Color) {
    Canvas(Modifier.size(8.dp)) { drawCircle(color) }
}

private fun stateColor(s: String?): Color = when (s) {
    "running" -> C.bright
    "background" -> C.accent
    "idle" -> C.ok
    "exited", "stopped" -> C.danger
    else -> C.paper
}

private fun runColor(tone: dev.nullsect0r.aetheris.core.RunStates.Tone): Color = when (tone) {
    dev.nullsect0r.aetheris.core.RunStates.Tone.OK -> C.ok
    dev.nullsect0r.aetheris.core.RunStates.Tone.INFO -> C.accent
    dev.nullsect0r.aetheris.core.RunStates.Tone.WARN -> C.warn
    dev.nullsect0r.aetheris.core.RunStates.Tone.IDLE -> C.paper
    dev.nullsect0r.aetheris.core.RunStates.Tone.MUTED -> C.label
    dev.nullsect0r.aetheris.core.RunStates.Tone.DANGER -> C.danger
}

/** A project's run state (WearModel.runChip): a dot and a short label, centred; the reason under it when [reason]. */
@Composable
private fun RunChip(c: WearModel.RunChip, reason: Boolean = true) {
    val color = runColor(c.tone)
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = WearModel.runWords(c) }) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.background(C.ink3, RoundedCornerShape(10.dp)).padding(horizontal = 8.dp, vertical = 2.dp)) {
            Dot(color)
            Spacer(Modifier.width(5.dp))
            Text(c.label, color = color, fontSize = 12.sp, maxLines = 1)
        }
        if (reason && c.reason.isNotEmpty()) Text(c.reason, color = C.label, fontSize = 11.sp, lineHeight = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 12.dp))
    }
}

/** The age of cached data under a header, when offline or stale ("Offline · Updated 2 min ago"). */
@Composable
private fun freshnessNote(savedAt: Long, online: Boolean): String? {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(savedAt) { while (true) { now = System.currentTimeMillis(); delay(30_000) } }
    return Freshness.note(savedAt, now, online)
}

@Composable
private fun HomeScreen(onThread: (String) -> Unit, onQuestion: (String, String) -> Unit, onProject: (String) -> Unit, onSettings: () -> Unit) {
    val threads by WearRepo.threads.collectAsState()
    val error by WearRepo.error.collectAsState()
    val online by WearRepo.online.collectAsState()
    val savedAt by WearRepo.homeSavedAt.collectAsState()
    val settingsV by WearRepo.settingsVersion.collectAsState()
    val state = rememberScalingLazyListState()
    LaunchedEffect(Unit) { WearRepo.refresh() }
    // The watch's own notifications (Settings, on by default) need the permission on Wear OS 4+.
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    val ctx = LocalContext.current
    LaunchedEffect(settingsV) {
        if (WearRepo.notifyOwn && !WearNotify.canPost(ctx)) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
    val main = threads.firstOrNull { it.isMain }
    val projects = WearModel.projects(threads)
    val asking = threads.filter { it.pendingQuestions > 0 && !it.archived }
    val summary = WearModel.summary(threads)
    val note = freshnessNote(savedAt, online)
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item {
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { heading() }) {
                    Text(WearRepo.name, fontWeight = FontWeight.Bold, color = C.bone, fontSize = 16.sp)
                    Text(if (threads.isEmpty() && error == null) "Loading…" else summary, color = if (asking.isNotEmpty()) C.bright else C.paper, fontSize = 13.sp, textAlign = TextAlign.Center)
                    if (note != null) Text(note, color = C.label, fontSize = 12.sp, textAlign = TextAlign.Center)
                }
            }
            // With a cached list on screen a network failure is just the note above; without one, say why.
            error?.let { e -> if (threads.isEmpty() || online) item { Note(e, C.danger, 13) } }
            items(asking, key = { "q:" + it.id }) { t -> QuestionPreview(t, onQuestion) }
            item {
                FilledTonalButton(
                    onClick = { onThread("main") }, modifier = Modifier.fillMaxWidth(),
                    label = { Text("Aetheris", fontWeight = FontWeight.Bold, color = C.bright) },
                    secondaryLabel = { Text(dev.nullsect0r.aetheris.core.SystemEvents.listPreview(main?.last?.preview) ?: "Your conversation", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                )
            }
            if (projects.isNotEmpty()) item { ListHeader { Text("Projects", color = C.label) } }
            items(projects, key = { it.id }) { t -> ProjectButton(t, onLong = { onProject(t.id) }) { onThread(t.id) } }
            item {
                OutlinedButton(onClick = onSettings, modifier = Modifier.fillMaxWidth(), label = { Text("Settings", color = C.paper) })
            }
        }
    }
}

@Composable
private fun ProjectButton(t: ThreadInfo, onLong: () -> Unit, onClick: () -> Unit) {
    val state = WearModel.state(t)
    val step = WearModel.projectStep(t)
    val questions = if (t.pendingQuestions > 0) "${t.pendingQuestions} question${if (t.pendingQuestions == 1) "" else "s"}" else null
    // Running: what it's doing now ("pnpm test…") rather than the bare state.
    val extra = listOfNotNull(step ?: state, questions).joinToString(" · ")
    val run = WearModel.runChip(t)
    FilledTonalButton(
        onClick = onClick, onLongClick = onLong, onLongClickLabel = "Pause, resume or interrupt",
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = listOfNotNull(t.title.ifBlank { t.project ?: t.id }, state, step?.let { "now: $it" }, questions, run?.let { WearModel.runWords(it) }).joinToString(", ") },
        icon = { Dot(stateColor(t.chipState)) },
        label = { Text(t.title.ifBlank { t.project ?: t.id }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        secondaryLabel = if (extra.isEmpty() && run == null) null else ({
            // The run-state chip leads (a coloured dot and its short label), then what the worker is doing.
            val base = when (t.chipState) { "running" -> C.bright; "background" -> C.label; else -> C.paper }
            val text = buildAnnotatedString {
                if (run != null) {
                    withStyle(SpanStyle(color = runColor(run.tone))) { append("\u25CF "); append(run.label) }
                    if (extra.isNotEmpty()) append(" · ")
                }
                withStyle(SpanStyle(color = base)) { append(extra) }
            }
            Text(text, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }),
    )
}

@Composable
private fun QuestionPreview(t: ThreadInfo, onQuestion: (String, String) -> Unit) {
    val th by remember(t.id) { WearRepo.thread(t.id) }.collectAsState()
    val q = WearModel.openQuestions(th.items).firstOrNull() ?: return
    Box(Modifier.fillMaxWidth().border(1.dp, C.bright, Card).background(C.ink2, Card).clip(Card).clickable(role = Role.Button) { onQuestion(t.id, q.qid) }.padding(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("QUESTION · ${(q.project ?: t.title).uppercase()}", color = C.bright, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            Text(WearModel.plain(q.question), color = C.bone, fontSize = 15.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
            Text("Tap to answer", color = C.label, fontSize = 12.sp)
        }
    }
}

// ------------------------------------------------------------------ a conversation

/** The images being viewed full screen (set by a thumbnail tap). */
private val viewing = MutableStateFlow<Attachment?>(null)

@Composable
private fun ThreadScreen(id: String, onQuestion: (String) -> Unit, onDictated: () -> Unit, onImage: () -> Unit, onMessage: (String) -> Unit, onTurn: (String) -> Unit) {
    val view = LocalView.current
    val th by remember(id) { WearRepo.thread(id) }.collectAsState()
    val threads by WearRepo.threads.collectAsState()
    val settingsV by WearRepo.settingsVersion.collectAsState()
    val ambient by Ambient.state.collectAsState()
    val info = threads.firstOrNull { it.id == id }
    val isMain = id == "main"
    val title = if (isMain) "Aetheris" else info?.title?.ifBlank { null } ?: id.removePrefix("project:")
    val to = if (isMain) null else "worker"
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    // The running line ticks every second, but not in ambient (the ambient layer has its own minute clock).
    LaunchedEffect(ambient == null) { while (ambient == null) { delay(1000); now = System.currentTimeMillis() } }
    // Open turns the backend never closed read as interrupted (core/StaleTurns.kt), looked at again every 30 s.
    val items = remember(th.items, info?.worker?.state, now / StaleTurns.RECHECK_MS) { WearModel.settled(th.items, isMain, info?.worker?.state, now / 1000.0) }
    val rows = remember(items) { WearModel.rows(items) }
    val question = remember(items) { WearModel.openQuestions(items).firstOrNull() }
    val quick = remember(question, settingsV) { WearModel.quickReplies(question, WearRepo.quickReplies) }
    val status = WearModel.status(items, now / 1000.0, info?.worker?.takeIf { info.chipState == "running" })
    val step = WearModel.runningStep(items, info?.worker?.takeIf { info.chipState == "running" })
    val stalled = WearModel.stalled(items, now / 1000.0)
    val receipts = remember(items, info, now / 5000) { WearModel.receipts(items, isMain, info?.worker?.state, now / 1000.0) }
    val waiting = WearModel.backgroundNote(info?.worker?.takeIf { info.chipState == "background" }, now / 1000.0)
    val note = freshnessNote(th.savedAt, th.error == null)
    val state = rememberScalingLazyListState()
    val scope = rememberCoroutineScope()
    fun send(text: String) { WearRepo.send(id, text, to); view.confirm() }
    val speak = rememberInput(if (isMain) "Message Aetheris" else "Message the worker") { said ->
        if (WearRepo.sendImmediately) send(said) else { WearRepo.draft.value = said; onDictated() }
    }
    // Item indices: header, the older-history row, the open question, the rows, the status line.
    val first = 2 + (if (question != null) 1 else 0)
    val newest = first + rows.size - 1 + (if (status != null) 1 else 0) + (if (waiting != null) 1 else 0)
    val newestKey = rows.lastOrNull()?.key + (if (status != null) "+status" else "") + (if (waiting != null) "+waiting" else "")
    // Follow the newest row while the owner is at the bottom (or on the first load); scrolling up to
    // read, or loading older history, leaves the view where it is.
    val seen = remember(id) { arrayOfNulls<String>(1) }
    var settled by remember(id) { mutableStateOf(false) }
    LaunchedEffect(newestKey) {
        val before = seen[0]
        seen[0] = newestKey
        if (rows.isEmpty() && status == null && waiting == null) return@LaunchedEffect
        val last = state.layoutInfo.visibleItemsInfo.maxOfOrNull { it.index } ?: -1
        if (before == null || !settled) state.showNewest(newest, animate = false)
        else if (last >= newest - 2) state.showNewest(newest, animate = true)
        settled = true
    }
    // Older history when the top comes into view (the crown or a swipe up). The row that was first
    // stays in view after the page lands, so reading carries on upwards from where it was.
    val anchor = remember(id) { arrayOfNulls<String>(1) }
    LaunchedEffect(rows.size) {
        val k = anchor[0] ?: return@LaunchedEffect
        anchor[0] = null
        val at = rows.indexOfFirst { it.key == k }
        if (at > 0) state.scrollToItem(first + at - 1)
    }
    LaunchedEffect(id, th.more, th.loaded, settled, rows.size) {
        if (!th.loaded || !th.more || !settled) return@LaunchedEffect
        snapshotFlow { state.layoutInfo.visibleItemsInfo.minOfOrNull { it.index } ?: Int.MAX_VALUE }
            .distinctUntilChanged()
            .collect { top -> if (top <= 1 && !th.loadingOlder) { anchor[0] = rows.firstOrNull()?.key; WearRepo.loadOlder(id) } }
    }
    val away by remember(newest) { derivedStateOf { (state.layoutInfo.visibleItemsInfo.maxOfOrNull { it.index } ?: newest) < newest - 1 } }

    ScreenScaffold(
        scrollState = state,
        edgeButton = { EdgeButton(onClick = speak, modifier = Modifier.semantics { contentDescription = "Speak a message" }) { Icon(Mic, null, Modifier.size(26.dp)) } },
    ) { padding ->
        Box(Modifier.fillMaxSize()) {
            ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                item(key = "header") {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                        Header(title)
                        WearModel.runChip(info)?.let { RunChip(it) }
                        if (note != null) Text(note, color = C.label, fontSize = 12.sp, textAlign = TextAlign.Center)
                    }
                }
                item(key = "older") {
                    when {
                        th.loadingOlder -> Note("Loading earlier messages…", C.label, 12)
                        th.loaded && !th.more && rows.isNotEmpty() -> Note("Start of the conversation", C.label, 12)
                        else -> Spacer(Modifier.size(1.dp))
                    }
                }
                if (question != null) item(key = "question") { QuestionCard(question) { onQuestion(question.qid) } }
                when {
                    !th.loaded && th.error != null -> item(key = "state") { Note(th.error!!) }
                    !th.loaded -> item(key = "state") { Note("Loading…", C.label) }
                    rows.isEmpty() -> item(key = "state") { Note("Nothing here yet. Tap the mic to start.", C.label) }
                }
                items(rows, key = { it.key }) { r ->
                    when (r) {
                        is WearModel.Msg -> Column {
                            MessageRow(r.b, now / 1000.0, onLong = { onMessage(r.b.key) }) { a -> viewing.value = a; onImage() }
                            receipts.of(r.b.key)?.let { rc ->
                                val m = th.items.firstOrNull { it.key == r.b.key } as? dev.nullsect0r.aetheris.core.MessageItem
                                ReceiptChip(rc, onAction = {
                                    when {
                                        rc.retry && m?.clientId != null -> WearRepo.retry(id, m.clientId!!, to)
                                        rc.resend && m != null -> send(m.text)
                                    }
                                })
                            }
                        }
                        is WearModel.Turn -> TurnLine(r.line) { onTurn(r.key) }
                    }
                }
                if (status != null) item(key = "status") {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                    ) {
                        Text(status, color = if (stalled) C.label else C.bright, fontSize = if (stalled) 13.sp else 15.sp, textAlign = TextAlign.Center)
                        if (step != null) Text(step, color = C.paper, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                    }
                }
                // Waiting on background work: a quiet line, not the spinner.
                if (waiting != null) item(key = "waiting") {
                    Text(
                        waiting, color = C.label, fontSize = 12.sp, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
                items(quick, key = { "quick:$it" }) { q ->
                    val isOption = question != null && q in question.options
                    FilledTonalButton(
                        onClick = {
                            if (isOption) scope.launch { WearRepo.answer(question!!.qid, q).onSuccess { view.confirm() } } else send(q)
                        },
                        modifier = Modifier.fillMaxWidth().semantics { contentDescription = if (isOption) "Answer: $q" else "Send: $q" },
                        colors = ButtonDefaults.filledTonalButtonColors(containerColor = if (isOption) C.ink2 else C.ink3),
                        label = { Text(q, textAlign = TextAlign.Center, color = if (isOption) C.bright else C.bone, maxLines = 2, modifier = Modifier.fillMaxWidth()) },
                    )
                }
            }
            // Jump to latest: shown while reading further up.
            if (away && rows.isNotEmpty()) {
                Box(
                    Modifier.align(Alignment.TopCenter).padding(top = 30.dp).heightIn(min = 48.dp)
                        .clip(CircleShape).clickable(role = Role.Button, onClickLabel = "Jump to latest") { scope.launch { state.showNewest(newest, animate = true) } }
                        .semantics { contentDescription = "Jump to latest" },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        "↓ Latest", color = Color.Black, fontSize = 13.sp, fontWeight = FontWeight.Bold,
                        modifier = Modifier.background(C.bright, CircleShape).padding(horizontal = 14.dp, vertical = 6.dp),
                    )
                }
            }
        }
    }
}

/**
 * Scrolls to the newest row. A row taller than the screen (a long reply) shows from its start, not
 * its middle (where centring it would land), so it reads top to bottom.
 */
private suspend fun androidx.wear.compose.foundation.lazy.ScalingLazyListState.showNewest(index: Int, animate: Boolean) {
    if (animate) animateScrollToItem(index) else scrollToItem(index)
    androidx.compose.runtime.withFrameNanos { } // the layout after the scroll
    val info = layoutInfo.visibleItemsInfo.firstOrNull { it.index == index } ?: return
    val viewport = layoutInfo.viewportSize.height
    if (info.size > viewport * 0.8f) {
        val delta = -(info.size / 2f - viewport * 0.32f)
        if (animate) animateScrollBy(delta) else scrollBy(delta)
    }
}

/** Under the owner's last message: a quiet "Sent" / "Seen", or "No reply yet" with a Resend chip. */
@Composable
private fun ReceiptChip(r: dev.nullsect0r.aetheris.core.Receipts.Receipt, onAction: () -> Unit) {
    Column(horizontalAlignment = Alignment.End, modifier = Modifier.fillMaxWidth().padding(horizontal = 22.dp, vertical = 2.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
        Text(r.text, color = C.label, fontSize = 11.sp)
        val action = when { r.retry -> "Retry"; r.resend -> "Resend"; else -> null }
        if (action != null) OutlinedButton(
            onClick = onAction,
            modifier = Modifier.heightIn(min = 40.dp).padding(top = 2.dp).semantics { contentDescription = "$action: ${r.text}" },
            label = { Text(action, color = C.paper, fontSize = 13.sp) },
        )
    }
}

/** A finished turn's line ("Worked 2 min · 5 steps"); tap for its steps. */
@Composable
private fun TurnLine(line: String, onOpen: () -> Unit) {
    Box(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp).heightIn(min = 48.dp).clip(Card)
            .clickable(role = Role.Button, onClickLabel = "Show the steps") { onOpen() },
        contentAlignment = Alignment.Center,
    ) {
        Text("$line  ›", color = C.label, fontSize = 12.sp, textAlign = TextAlign.Center)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MessageRow(b: WearModel.Bubble, nowS: Double, onLong: () -> Unit, onImage: (Attachment) -> Unit) {
    var open by rememberSaveable(b.key) { mutableStateOf(false) }
    val long = b.text.length > WearModel.FOLD
    val ago = WearModel.ago(b.ts, nowS)
    Column(
        // Wide side margins: lines near the top and bottom of a round screen are shorter.
        Modifier.fillMaxWidth().padding(horizontal = 22.dp)
            .combinedClickable(
                onClickLabel = if (!long) null else if (open) "Show less" else "Read all",
                onClick = { if (long) open = !open },
                onLongClickLabel = "Read aloud or reply",
                onLongClick = onLong,
            )
            .semantics(mergeDescendants = true) { contentDescription = "${b.who}, $ago: ${WearModel.folded(b.text, open)}" },
        horizontalAlignment = if (b.mine) Alignment.End else Alignment.Start,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(b.who.uppercase(), color = if (b.mine) C.label else C.paper, fontSize = 10.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.width(6.dp))
            Text(ago, color = C.label, fontSize = 10.sp)
        }
        Box(
            Modifier.then(if (b.mine) Modifier.border(1.dp, C.line, Card).background(C.ink3, Card).padding(horizontal = 12.dp, vertical = 7.dp) else Modifier.padding(vertical = 3.dp)),
        ) {
            if (b.text.isNotEmpty()) Text(WearModel.folded(b.text, open), color = C.bone, fontSize = 16.sp, lineHeight = 21.sp)
        }
        if (long) Text(if (open) "Show less" else "Read all", color = C.bright, fontSize = 12.sp)
        val pics = b.attachments.filter { it.isImage }
        if (pics.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 4.dp)) {
            pics.take(3).forEach { a -> Thumb(a, onImage) }
            if (pics.size > 3) Text("+${pics.size - 3}", color = C.label, fontSize = 12.sp, modifier = Modifier.align(Alignment.CenterVertically))
        }
        // Documents (PDF, text) can't be read on a watch: just their names.
        b.attachments.filter { !it.isImage }.forEach { a ->
            Text("${a.docKind} · ${a.name}", color = C.label, fontSize = 12.sp, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

@Composable
private fun Thumb(a: Attachment, onImage: (Attachment) -> Unit) {
    var bmp by remember(a.id) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(a.id) { bmp = runCatching { WearRepo.image(a, 160) }.getOrNull() }
    Box(
        Modifier.size(56.dp).clip(RoundedCornerShape(10.dp)).background(C.ink3).border(1.dp, C.line, RoundedCornerShape(10.dp))
            .clickable(role = Role.Image, onClickLabel = "Open image") { onImage(a) }.semantics { contentDescription = "Image ${a.name}" },
        contentAlignment = Alignment.Center,
    ) {
        bmp?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } ?: Text("IMG", color = C.label, fontSize = 10.sp)
    }
}

@Composable
private fun ImageScreen() {
    val a by viewing.collectAsState()
    var bmp by remember(a?.id) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(a?.id) { a?.let { bmp = runCatching { WearRepo.image(it, 454) }.getOrNull() } }
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        bmp?.let { Image(it, a?.name, Modifier.fillMaxSize().padding(18.dp), contentScale = ContentScale.Fit) } ?: Text("Loading…", color = C.label)
    }
}

@Composable
private fun QuestionCard(q: QuestionItem, onOpen: () -> Unit) {
    Box(Modifier.fillMaxWidth().border(1.dp, C.bright, Card).background(C.ink2, Card).clip(Card).clickable(role = Role.Button) { onOpen() }.padding(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("QUESTION", color = C.bright, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            Text(WearModel.plain(q.question), color = C.bone, fontSize = 15.sp, maxLines = 4, overflow = TextOverflow.Ellipsis)
            Text("Tap to answer", color = C.label, fontSize = 12.sp)
        }
    }
}

// ------------------------------------------------------------------ dictation

@Composable
private fun DictateScreen(thread: String, onDone: () -> Unit) {
    val view = LocalView.current
    val draft by WearRepo.draft.collectAsState()
    val again = rememberInput("Say it again") { said ->
        // Keep the quote of a reply; replace only what was said.
        val d = WearRepo.draft.value.orEmpty()
        WearRepo.draft.value = if (d.startsWith("> ")) d.substringBefore("\n\n") + "\n\n" + said else said
    }
    val state = rememberScalingLazyListState()
    val to = if (thread == "main") null else "worker"
    ScreenScaffold(
        scrollState = state,
        edgeButton = {
            EdgeButton(onClick = {
                draft?.let { WearRepo.send(thread, it, to); view.confirm() }
                WearRepo.draft.value = null
                onDone()
            }, enabled = !draft.isNullOrBlank(), modifier = Modifier.semantics { contentDescription = "Send" }) { Icon(Send, null, Modifier.size(26.dp)) }
        },
    ) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item { Header("Send this?", C.paper) }
            // A reply that quotes a message: the quote small and quiet, then what was said.
            val (quote, said) = (draft ?: "").let { d -> if (d.startsWith("> ")) d.substringBefore("\n\n").removePrefix("> ") to d.substringAfter("\n\n", "") else null to d }
            if (quote != null) item { Note("\u201c$quote\u201d", C.label, 13) }
            item { Text(said, color = C.bone, fontSize = 18.sp, lineHeight = 23.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp)) }
            item { FilledTonalButton(onClick = again, modifier = Modifier.fillMaxWidth(), icon = { Icon(Mic, null, Modifier.size(18.dp)) }, label = { Text("Say it again") }) }
            item { OutlinedButton(onClick = { WearRepo.draft.value = null; onDone() }, modifier = Modifier.fillMaxWidth(), label = { Text("Cancel") }) }
        }
    }
}

// ------------------------------------------------------------------ a question, full screen

@Composable
private fun QuestionScreen(thread: String, qid: String, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val view = LocalView.current
    val th by remember(thread) { WearRepo.thread(thread) }.collectAsState()
    val q = th.items.filterIsInstance<QuestionItem>().firstOrNull { it.qid == qid }
    val scope = rememberCoroutineScope()
    var sending by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<String?>(null) }
    fun answer(a: String) {
        if (sending) return
        sending = true
        scope.launch {
            WearRepo.answer(qid, a)
                .onSuccess { view.confirm(); result = "Sent"; delay(900); onDone() }
                .onFailure { result = if ((it as? dev.nullsect0r.aetheris.net.ApiError)?.code == 409) "Already answered" else WearRepo.describe(it); sending = false }
        }
    }
    val speak = rememberInput("Your answer") { said -> Answers.problem(said, q?.options ?: emptyList())?.let { result = it } ?: answer(said.trim()) }
    val state = rememberScalingLazyListState()
    ScreenScaffold(
        scrollState = state,
        edgeButton = {
            EdgeButton(onClick = speak, enabled = q != null && !q.answered && !sending, modifier = Modifier.semantics { contentDescription = "Answer by voice" }) {
                Icon(Mic, null, Modifier.size(26.dp))
            }
        },
    ) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item { Header("QUESTION" + (q?.project?.let { " · ${it.uppercase()}" } ?: ""), C.bright) }
            if (q == null) {
                item { Note(if (th.loaded) "This question is gone." else "Loading…", C.label) }
            } else {
                item { Text(WearModel.plain(q.question), color = C.bone, fontSize = 18.sp, lineHeight = 24.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp)) }
                if (q.answered) item { Note("Answered: ${q.answer}", C.ok, 15) } else {
                    if (q.options.isEmpty()) item(key = "rec") {
                        Button(onClick = { answer(Answers.RECOMMENDATION) }, enabled = !sending, modifier = Modifier.fillMaxWidth(), label = { Text("Use the recommendation", maxLines = 2, fontSize = 16.sp) })
                    }
                    items(q.options, key = { "o:$it" }) { o ->
                        Button(onClick = { answer(o) }, enabled = !sending, modifier = Modifier.fillMaxWidth(), label = { Text(o, maxLines = 3, fontSize = 16.sp) })
                    }
                }
                item {
                    OutlinedButton(onClick = {
                        // The phone app opens this thread (aetheris://open?thread=…).
                        scope.launch {
                            val i = Intent(Intent.ACTION_VIEW, Uri.parse("aetheris://open?thread=" + Uri.encode(thread))).addCategory(Intent.CATEGORY_BROWSABLE)
                            result = runCatching { RemoteActivityHelper(ctx).startRemoteActivity(i).await(); "Opened on your phone" }.getOrElse { "No phone connected" }
                        }
                    }, modifier = Modifier.fillMaxWidth(), label = { Text("Open on phone") })
                }
                result?.let { r -> item { Note(r, if (r == "Sent") C.ok else C.paper) } }
            }
        }
    }
}

// ------------------------------------------------------------------ settings (on the watch)

@Composable
private fun SettingsScreen() {
    val v by WearRepo.settingsVersion.collectAsState()
    val view = LocalView.current
    var confirmUnpair by remember { mutableStateOf(false) }
    val replies = remember(v) { WearRepo.quickReplies }
    val add = rememberInput("New quick reply", voiceFirst = false) { WearRepo.quickReplies = replies + it }
    val ctx = LocalContext.current
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    val notifyOn = remember(v) { WearRepo.notifyOwn }
    val dist = remember(v) { WearPush.distributors(ctx) }
    val endpoint = remember(v) { WearRepo.pushEndpoint }
    val pushErr = remember(v) { WearRepo.pushError }
    val state = rememberScalingLazyListState()
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item { Header("Settings") }
            item {
                SwitchButton(
                    checked = remember(v) { WearRepo.sendImmediately }, onCheckedChange = { WearRepo.sendImmediately = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Send dictation immediately") },
                    secondaryLabel = { Text("No confirm screen") },
                )
            }
            item {
                SwitchButton(
                    checked = remember(v) { WearRepo.notifyOwn },
                    onCheckedChange = {
                        WearRepo.notifyOwn = it
                        if (it) { if (!WearNotify.canPost(ctx)) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS); WearPush.autoEnable(ctx) }
                        else if (WearRepo.pushEndpoint.isNotEmpty()) WearPush.disable(ctx)
                    },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Notifications") },
                    secondaryLabel = { Text("When the phone isn't nearby", maxLines = 2) },
                )
            }
            if (notifyOn) {
                when {
                    endpoint.isNotEmpty() -> item { Note("Instant, through ${WearPush.label(ctx, dist.firstOrNull() ?: "push")}.", C.paper, 12) }
                    dist.isNotEmpty() -> item {
                        FilledTonalButton(onClick = { WearPush.enable(ctx, dist.first()) }, modifier = Modifier.fillMaxWidth(),
                            label = { Text("Use ${WearPush.label(ctx, dist.first())}") }, secondaryLabel = { Text("Instant push on the watch", color = C.label) })
                    }
                    else -> item { Note("New questions are checked every 15 minutes. With a push app (ntfy) on the watch they arrive at once.", C.label, 12) }
                }
                if (pushErr.isNotEmpty()) item { Note(pushErr, C.danger, 12) }
            }
            item { ListHeader { Text("Quick replies", color = C.label) } }
            items(replies, key = { "r:$it" }) { r ->
                FilledTonalButton(onClick = { WearRepo.quickReplies = replies - r; view.confirm() }, modifier = Modifier.fillMaxWidth().semantics { contentDescription = "$r. Tap to remove" },
                    label = { Text(r) }, secondaryLabel = { Text("Tap to remove", color = C.label) })
            }
            item { Button(onClick = add, modifier = Modifier.fillMaxWidth(), label = { Text("Add a reply") }) }
            item { OutlinedButton(onClick = { WearRepo.quickReplies = WearModel.QUICK }, modifier = Modifier.fillMaxWidth(), label = { Text("Reset replies") }) }
            item { ListHeader { Text(WearRepo.name, color = C.label) } }
            item {
                OutlinedButton(
                    onClick = { if (confirmUnpair) WearRepo.unpair() else confirmUnpair = true },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text(if (confirmUnpair) "Tap again to unpair" else "Unpair this watch", color = C.danger) },
                )
            }
            item { Note("Version ${BuildConfig.VERSION_NAME}", C.label, 12) }
        }
    }
}

// ------------------------------------------------------------------ a message's actions (long-press)

@Composable
private fun MessageScreen(thread: String, key: String, onDictated: () -> Unit, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val view = LocalView.current
    val th by remember(thread) { WearRepo.thread(thread) }.collectAsState()
    val speaking by WearSpeech.speaking.collectAsState()
    val speechError by WearSpeech.error.collectAsState()
    val b = remember(th.items, key) { WearModel.rows(th.items).filterIsInstance<WearModel.Msg>().firstOrNull { it.b.key == key }?.b }
    val to = if (thread == "main") null else "worker"
    val reply = rememberInput(b?.let { Quotes.prompt(it.text) } ?: "Your reply") { said ->
        val text = Quotes.build(b?.text.orEmpty(), said)
        if (WearRepo.sendImmediately) { WearRepo.send(thread, text, to); view.confirm(); onDone() }
        else { WearRepo.draft.value = text; onDictated() }
    }
    val state = rememberScalingLazyListState()
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item { Header(b?.who ?: "Message", C.paper) }
            if (b == null) item { Note("This message is gone.", C.label) } else {
                item { Text(WearModel.folded(b.text, false), color = C.bone, fontSize = 14.sp, lineHeight = 19.sp, maxLines = 4, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp)) }
                item {
                    Button(
                        onClick = { if (speaking) WearSpeech.stop() else WearSpeech.speak(ctx, b.text) },
                        modifier = Modifier.fillMaxWidth(),
                        icon = { Icon(if (speaking) StopIcon else Speaker, null, Modifier.size(20.dp)) },
                        label = { Text(if (speaking) "Stop reading" else "Read aloud") },
                    )
                }
                item {
                    FilledTonalButton(
                        onClick = reply, modifier = Modifier.fillMaxWidth(),
                        icon = { Icon(Mic, null, Modifier.size(20.dp)) },
                        label = { Text("Reply to this") },
                        secondaryLabel = { Text("Quotes its first line", color = C.label, maxLines = 2) },
                    )
                }
                speechError?.let { e -> item { Note(e, C.danger, 12) } }
            }
        }
    }
}

private val Speaker = icon("speaker", "M11 5 6 9H2v6h4l5 4z", "M15.5 8.5a5 5 0 0 1 0 7", "M19 5a10 10 0 0 1 0 14")
private val StopIcon = icon("stop", "M6 6h12v12H6z")

// ------------------------------------------------------------------ a finished turn's steps

@Composable
private fun TurnScreen(thread: String, key: String) {
    val th by remember(thread) { WearRepo.thread(thread) }.collectAsState()
    val t = remember(th.items, key) { th.items.filterIsInstance<TurnItem>().firstOrNull { it.key == key } }
    val steps = remember(t) { t?.let { WearModel.steps(it) }.orEmpty() }
    val state = rememberScalingLazyListState()
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            item { Header(t?.let { WearModel.turnLine(it) } ?: "Turn", C.paper) }
            if (t == null) item { Note("This turn is gone.", C.label) }
            else if (steps.isEmpty()) item { Note("No steps: it only answered.", C.label) }
            items(steps.size, key = { "s$it" }) { i ->
                val s = steps[i]
                Column(
                    Modifier.fillMaxWidth().padding(start = (24 + 10 * s.depth).dp, end = 24.dp, top = 2.dp, bottom = 2.dp)
                        .semantics(mergeDescendants = true) { contentDescription = "${s.kind}: ${s.text}" + if (s.failed) ", failed" else "" },
                ) {
                    Text(s.kind.uppercase() + if (s.failed) " · FAILED" else "", color = if (s.failed) C.danger else C.label, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                    Text(s.text, color = C.bone, fontSize = 14.sp, lineHeight = 18.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

// ------------------------------------------------------------------ a project's controls (long-press on home)

@Composable
private fun ProjectScreen(id: String, onOpen: () -> Unit, onDone: () -> Unit) {
    val view = LocalView.current
    val threads by WearRepo.threads.collectAsState()
    val t = threads.firstOrNull { it.id == id }
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<String?>(null) }
    val title = t?.title?.ifBlank { null } ?: t?.project ?: id.removePrefix("project:")
    val state = rememberScalingLazyListState()
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item { Header(title) }
            if (t != null) {
                WearModel.runChip(t)?.let { c -> item(key = "run") { RunChip(c) } }
                item {
                    Note(listOfNotNull(WearModel.state(t), WearModel.projectStep(t)).joinToString(" · ").ifEmpty { "No worker" }, if (t.running) C.bright else C.paper, 13)
                }
                items(WearModel.controls(t), key = { it }) { action ->
                    FilledTonalButton(
                        onClick = { asking = action }, enabled = !busy, modifier = Modifier.fillMaxWidth(),
                        label = { Text(WearModel.controlLabel(action), color = if (action == "interrupt") C.danger else C.bone) },
                    )
                }
            }
            item { OutlinedButton(onClick = onOpen, modifier = Modifier.fillMaxWidth(), label = { Text("Open conversation") }) }
            result?.let { r -> item { Note(r, C.paper, 13) } }
        }
    }
    AlertDialog(
        visible = asking != null,
        onDismissRequest = { asking = null },
        title = { Text(asking?.let { WearModel.controlTitle(it, title) } ?: "", textAlign = TextAlign.Center) },
        text = { Text(asking?.let { WearModel.controlConfirm(it) } ?: "", textAlign = TextAlign.Center) },
        confirmButton = {
            AlertDialogDefaults.ConfirmButton(onClick = {
                val action = asking ?: return@ConfirmButton
                asking = null
                busy = true
                scope.launch {
                    WearRepo.control(id, action)
                        .onSuccess { view.confirm(); result = it; delay(1200); onDone() }
                        .onFailure { result = if ((it as? dev.nullsect0r.aetheris.net.ApiError)?.code == 409) "Not possible right now" else WearRepo.describe(it) }
                    busy = false
                }
            })
        },
        dismissButton = { AlertDialogDefaults.DismissButton(onClick = { asking = null }) },
    )
}

// ------------------------------------------------------------------ always-on (ambient)

/**
 * The low-power layer: black, text and outlines only, nothing moves; refreshed once a minute.
 * In a conversation: its title, the newest message, and the working line or the open question.
 * Elsewhere: the instance's summary. Low-bit screens get pure white; burn-in protection shifts
 * everything a few pixels each minute.
 */
@Composable
private fun AmbientScreen(mode: Ambient.Mode, thread: String?, paired: Boolean) {
    val threads by WearRepo.threads.collectAsState()
    val th by remember(thread) { thread?.let { WearRepo.thread(it) } ?: MutableStateFlow(WearThread()) }.collectAsState()
    val now = remember(mode.tick) { System.currentTimeMillis() }
    val dim = if (mode.lowBit) Color.White else Color(0xFF9A9A9A)
    val bright = Color.White
    val shift = if (mode.burnIn) ((mode.tick % 5) - 2).toInt() * 3 else 0
    Box(Modifier.fillMaxSize().background(Color.Black).semantics { contentDescription = "Always on" }) {
        Column(
            Modifier.fillMaxSize().offset(shift.dp, shift.dp).padding(horizontal = 30.dp, vertical = 26.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
        ) {
            val ctx = LocalContext.current
            val clock = remember(ctx) { java.text.SimpleDateFormat(if (android.text.format.DateFormat.is24HourFormat(ctx)) "HH:mm" else "h:mm", java.util.Locale.getDefault()) }
            Text(clock.format(java.util.Date(now)), color = dim, fontSize = 14.sp)
            Spacer(Modifier.size(10.dp))
            if (!paired) {
                Text("Aetheris", color = bright, fontSize = 16.sp)
            } else if (thread == null) {
                Text(WearRepo.name, color = bright, fontSize = 16.sp)
                Spacer(Modifier.size(4.dp))
                Text(WearModel.summary(threads), color = dim, fontSize = 14.sp, textAlign = TextAlign.Center)
            } else {
                val info = threads.firstOrNull { it.id == thread }
                val title = if (thread == "main") "Aetheris" else info?.title?.ifBlank { null } ?: thread.removePrefix("project:")
                Text(title, color = bright, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.size(8.dp))
                val last = remember(th.items) { WearModel.rows(th.items).filterIsInstance<WearModel.Msg>().lastOrNull()?.b }
                if (last != null) {
                    Text(last.who.uppercase(), color = dim, fontSize = 10.sp)
                    Text(last.text, color = dim, fontSize = 14.sp, lineHeight = 18.sp, maxLines = 4, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                }
                val question = remember(th.items) { WearModel.openQuestions(th.items).firstOrNull() }
                val running = remember(th.items, info?.worker?.state, now / StaleTurns.RECHECK_MS) {
                    WearModel.settled(th.items, thread == "main", info?.worker?.state, now / 1000.0).filterIsInstance<TurnItem>().lastOrNull { it.running }
                }
                val workerState = info?.chipState
                Spacer(Modifier.size(10.dp))
                when {
                    question != null -> Box(Modifier.border(1.dp, bright, Card).padding(horizontal = 12.dp, vertical = 6.dp)) {
                        Text("Question waiting", color = bright, fontSize = 13.sp)
                    }
                    running != null -> {
                        // Minutes only: the screen updates once a minute.
                        val mins = ((now / 1000.0 - running.ts) / 60).toLong().coerceAtLeast(0)
                        Text(if (mins < 1) "Working" else "Working · $mins min", color = bright, fontSize = 14.sp)
                        WearModel.runningStep(th.items)?.let { Text(it, color = dim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    }
                    // Running with no open turn here, or waiting on background work: say so, as the home list does.
                    workerState == "running" -> {
                        Text("Working", color = bright, fontSize = 14.sp)
                        WearModel.runningStep(th.items, info?.worker)?.let { Text(it, color = dim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    }
                    workerState == "background" -> WearModel.projectStep(info!!, now / 1000.0)?.let {
                        Text(it, color = dim, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                    }
                }
            }
        }
    }
}
