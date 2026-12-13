// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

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
import androidx.compose.ui.text.TextStyle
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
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
import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.QuestionItem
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
        handle(intent)
        setContent { WearRoot() }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    /** The tile (or the complication) can open a question directly. */
    private fun handle(i: Intent?) {
        val t = i?.getStringExtra(EXTRA_THREAD) ?: return
        open.value = t to i.getStringExtra(EXTRA_QID)
    }

    companion object {
        const val EXTRA_THREAD = "thread"
        const val EXTRA_QID = "qid"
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
}

@Composable
private fun WearRoot() {
    val paired by WearRepo.paired.collectAsState()
    WearTheme {
        AppScaffold(timeText = { TimeText() }) {
            val nav = rememberSwipeDismissableNavController()
            LaunchedEffect(paired) {
                nav.navigate(if (paired) Routes.HOME else Routes.SETUP) { popUpTo(0) { inclusive = true } }
            }
            val open by WearActivity.open.collectAsState()
            LaunchedEffect(open, paired) {
                val o = open ?: return@LaunchedEffect
                if (!paired) return@LaunchedEffect
                nav.navigate(if (o.second != null) Routes.question(o.first, o.second!!) else Routes.thread(o.first))
                WearActivity.open.value = null
            }
            SwipeDismissableNavHost(nav, startDestination = if (paired) Routes.HOME else Routes.SETUP) {
                composable(Routes.SETUP) { SetupScreen { nav.navigate(Routes.PAIR) } }
                composable(Routes.PAIR) { PairScreen() }
                composable(Routes.HOME) {
                    HomeScreen(
                        onThread = { nav.navigate(Routes.thread(it)) },
                        onQuestion = { t, q -> nav.navigate(Routes.question(t, q)) },
                        onSettings = { nav.navigate(Routes.SETTINGS) },
                    )
                }
                composable("thread/{id}") { e ->
                    val id = e.arguments?.getString("id") ?: "main"
                    ThreadScreen(id, onQuestion = { q -> nav.navigate(Routes.question(id, q)) }, onDictated = { nav.navigate(Routes.dictate(id)) }, onImage = { nav.navigate("image") })
                }
                composable("question/{thread}/{qid}") { e ->
                    QuestionScreen(e.arguments?.getString("thread") ?: "main", e.arguments?.getString("qid") ?: "", onDone = { nav.popBackStack() })
                }
                composable("dictate/{thread}") { e -> DictateScreen(e.arguments?.getString("thread") ?: "main", onDone = { nav.popBackStack() }) }
                composable("image") { ImageScreen() }
                composable(Routes.SETTINGS) { SettingsScreen() }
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
    "idle" -> C.ok
    "exited", "stopped" -> C.danger
    else -> C.paper
}

@Composable
private fun HomeScreen(onThread: (String) -> Unit, onQuestion: (String, String) -> Unit, onSettings: () -> Unit) {
    val threads by WearRepo.threads.collectAsState()
    val error by WearRepo.error.collectAsState()
    val state = rememberScalingLazyListState()
    LaunchedEffect(Unit) { WearRepo.refresh() }
    val main = threads.firstOrNull { it.isMain }
    val projects = WearModel.projects(threads)
    val asking = threads.filter { it.pendingQuestions > 0 && !it.archived }
    val summary = WearModel.summary(threads)
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item {
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { heading() }) {
                    Text(WearRepo.name, fontWeight = FontWeight.Bold, color = C.bone, fontSize = 16.sp)
                    Text(if (threads.isEmpty() && error == null) "Loading…" else summary, color = if (asking.isNotEmpty()) C.bright else C.paper, fontSize = 13.sp, textAlign = TextAlign.Center)
                }
            }
            error?.let { e -> item { Note(e, C.danger, 13) } }
            items(asking, key = { "q:" + it.id }) { t -> QuestionPreview(t, onQuestion) }
            item {
                FilledTonalButton(
                    onClick = { onThread("main") }, modifier = Modifier.fillMaxWidth(),
                    label = { Text("Aetheris", fontWeight = FontWeight.Bold, color = C.bright) },
                    secondaryLabel = { Text(main?.last?.preview ?: "Your conversation", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                )
            }
            if (projects.isNotEmpty()) item { ListHeader { Text("Projects", color = C.label) } }
            items(projects, key = { it.id }) { t -> ProjectButton(t) { onThread(t.id) } }
            item {
                OutlinedButton(onClick = onSettings, modifier = Modifier.fillMaxWidth(), label = { Text("Settings", color = C.paper) })
            }
        }
    }
}

@Composable
private fun ProjectButton(t: ThreadInfo, onClick: () -> Unit) {
    val state = WearModel.state(t)
    val extra = listOfNotNull(state, if (t.pendingQuestions > 0) "${t.pendingQuestions} question${if (t.pendingQuestions == 1) "" else "s"}" else null).joinToString(" · ")
    FilledTonalButton(
        onClick = onClick, modifier = Modifier.fillMaxWidth().semantics { contentDescription = "${t.title}, $extra" },
        icon = { Dot(stateColor(t.chipState)) },
        label = { Text(t.title.ifBlank { t.project ?: t.id }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        secondaryLabel = if (extra.isEmpty()) null else ({ Text(extra, color = if (t.chipState == "running") C.bright else C.paper) }),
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
private fun ThreadScreen(id: String, onQuestion: (String) -> Unit, onDictated: () -> Unit, onImage: () -> Unit) {
    val view = LocalView.current
    val th by remember(id) { WearRepo.thread(id) }.collectAsState()
    val threads by WearRepo.threads.collectAsState()
    val settingsV by WearRepo.settingsVersion.collectAsState()
    val info = threads.firstOrNull { it.id == id }
    val isMain = id == "main"
    val title = if (isMain) "Aetheris" else info?.title?.ifBlank { null } ?: id.removePrefix("project:")
    val to = if (isMain) null else "worker"
    val rows = remember(th.items) { WearModel.rows(th.items) }
    val question = remember(th.items) { WearModel.openQuestions(th.items).firstOrNull() }
    val quick = remember(question, settingsV) { WearModel.quickReplies(question, WearRepo.quickReplies) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val status = WearModel.status(th.items, now / 1000.0)
    val step = WearModel.runningStep(th.items)
    val state = rememberScalingLazyListState()
    val scope = rememberCoroutineScope()
    fun send(text: String) { WearRepo.send(id, text, to); view.confirm() }
    val speak = rememberInput(if (isMain) "Message Aetheris" else "Message the worker") { said ->
        if (WearRepo.sendImmediately) send(said) else { WearRepo.draft.value = said; onDictated() }
    }
    // Rows: header, open question, messages, status. Keep the newest in view.
    val newest = (if (question != null) 1 else 0) + rows.size + (if (status != null) 1 else 0)
    LaunchedEffect(rows.size, status != null) { if (newest > 0) state.animateScrollToItem(newest) }

    ScreenScaffold(
        scrollState = state,
        edgeButton = { EdgeButton(onClick = speak, modifier = Modifier.semantics { contentDescription = "Speak a message" }) { Icon(Mic, null, Modifier.size(26.dp)) } },
    ) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item { Header(title) }
            if (question != null) item { QuestionCard(question) { onQuestion(question.qid) } }
            when {
                !th.loaded && th.error != null -> item { Note(th.error!!) }
                !th.loaded -> item { Note("Loading…", C.label) }
                rows.isEmpty() -> item { Note("Nothing here yet. Tap the mic to start.", C.label) }
            }
            items(rows, key = { it.key }) { r ->
                when (r) {
                    is WearModel.Msg -> MessageRow(r.b, now / 1000.0) { a -> viewing.value = a; onImage() }
                    is WearModel.Turn -> Text(r.line, color = C.label, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                }
            }
            if (status != null) item {
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                    Text(status, color = C.bright, fontSize = 15.sp, textAlign = TextAlign.Center)
                    if (step != null) Text(step, color = C.paper, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                }
            }
            items(quick, key = { "quick:$it" }) { q ->
                val isOption = question != null && q in question.options
                FilledTonalButton(
                    onClick = {
                        if (isOption) scope.launch { WearRepo.answer(question!!.qid, q).onSuccess { view.confirm() } } else send(q)
                    },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.filledTonalButtonColors(containerColor = if (isOption) C.ink2 else C.ink3),
                    label = { Text(q, textAlign = TextAlign.Center, color = if (isOption) C.bright else C.bone, maxLines = 2, modifier = Modifier.fillMaxWidth()) },
                )
            }
        }
    }
}

@Composable
private fun MessageRow(b: WearModel.Bubble, nowS: Double, onImage: (Attachment) -> Unit) {
    var open by rememberSaveable(b.key) { mutableStateOf(false) }
    val long = b.text.length > WearModel.FOLD
    Column(
        // Wide side margins: lines near the top and bottom of a round screen are shorter.
        Modifier.fillMaxWidth().padding(horizontal = 22.dp)
            .then(if (long) Modifier.clickable(role = Role.Button, onClickLabel = if (open) "Show less" else "Read all") { open = !open } else Modifier),
        horizontalAlignment = if (b.mine) Alignment.End else Alignment.Start,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(b.who.uppercase(), color = if (b.mine) C.label else C.paper, fontSize = 10.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.width(6.dp))
            Text(WearModel.ago(b.ts, nowS), color = C.label, fontSize = 10.sp)
        }
        Box(
            Modifier.then(if (b.mine) Modifier.border(1.dp, C.line, Card).background(C.ink3, Card).padding(horizontal = 12.dp, vertical = 7.dp) else Modifier.padding(vertical = 3.dp)),
        ) {
            if (b.text.isNotEmpty()) Text(WearModel.folded(b.text, open), color = C.bone, fontSize = 16.sp, lineHeight = 21.sp)
        }
        if (long) Text(if (open) "Show less" else "Read all", color = C.bright, fontSize = 12.sp)
        if (b.attachments.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 4.dp)) {
            b.attachments.take(3).forEach { a -> Thumb(a, onImage) }
            if (b.images > 3) Text("+${b.images - 3}", color = C.label, fontSize = 12.sp, modifier = Modifier.align(Alignment.CenterVertically))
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
    val again = rememberInput("Say it again") { WearRepo.draft.value = it }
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
            item { Text(draft ?: "", color = C.bone, fontSize = 18.sp, lineHeight = 23.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp)) }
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
    val speak = rememberInput("Your answer") { answer(it) }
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
            item { ListHeader { Text("Quick replies", color = C.label) } }
            items(replies, key = { "r:$it" }) { r ->
                FilledTonalButton(onClick = { WearRepo.quickReplies = replies - r; view.confirm() }, modifier = Modifier.fillMaxWidth(),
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
