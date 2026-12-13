// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)

package dev.nullsect0r.aetheris.wear

import android.app.RemoteInput
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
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
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TimeText
import androidx.wear.compose.navigation.SwipeDismissableNavHost
import androidx.wear.compose.navigation.composable
import androidx.wear.compose.navigation.rememberSwipeDismissableNavController
import androidx.wear.input.RemoteInputIntentHelper
import dev.nullsect0r.aetheris.core.QuestionItem
import dev.nullsect0r.aetheris.net.ThreadInfo
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Aetheris blue on black (the shared design system's accent pair). */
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
}

/** Rounded on the watch: square corners get clipped by a round screen (the phone keeps square ones). */
private val Bubble = RoundedCornerShape(20.dp)

private val Mic: ImageVector = ImageVector.Builder("mic", 24.dp, 24.dp, 24f, 24f).apply {
    listOf("M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v3").forEach {
        addPath(PathParser().parsePathString(it).toNodes(), stroke = SolidColor(Color.Black), strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
    }
}.build()

class WearActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WearRepo.init(this)
        setContent { WearRoot() }
    }
}

@Composable
private fun WearTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ColorScheme(
            primary = C.accent, onPrimary = Color.Black, primaryContainer = C.ink3, onPrimaryContainer = C.bone,
            surfaceContainer = C.ink3, surfaceContainerLow = C.ink2, surfaceContainerHigh = C.ink3,
            onSurface = C.bone, onSurfaceVariant = C.paper, background = Color.Black, onBackground = C.bone,
            outline = C.line,
        ),
        content = content,
    )
}

@Composable
private fun WearRoot() {
    val paired by WearRepo.paired.collectAsState()
    WearTheme {
        AppScaffold(timeText = { TimeText() }) {
            if (!paired) SetupScreen() else Nav()
        }
    }
}

@Composable
private fun SetupScreen() {
    val state = rememberScalingLazyListState()
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding) {
            item { ListHeader { Text("Aetheris") } }
            item {
                Text(
                    "Set up on your phone: open Aetheris → Settings → Set up watch.",
                    textAlign = TextAlign.Center, color = C.bone, fontSize = 16.sp,
                    modifier = Modifier.padding(horizontal = 8.dp),
                )
            }
            item {
                Text("The watch gets its own device, which you can remove on the website.", textAlign = TextAlign.Center, color = C.label, fontSize = 13.sp)
            }
        }
    }
}

@Composable
private fun Nav() {
    val nav = rememberSwipeDismissableNavController()
    SwipeDismissableNavHost(nav, startDestination = "home") {
        composable("home") {
            HomeScreen(
                onThread = { nav.navigate("thread/" + Uri.encode(it)) },
                onQuestion = { t, q -> nav.navigate("question/" + Uri.encode(t) + "/" + Uri.encode(q)) },
            )
        }
        composable("thread/{id}") { e ->
            val id = e.arguments?.getString("id") ?: "main"
            ThreadScreen(id, onQuestion = { q -> nav.navigate("question/" + Uri.encode(id) + "/" + Uri.encode(q)) })
        }
        composable("question/{thread}/{qid}") { e ->
            QuestionScreen(e.arguments?.getString("thread") ?: "main", e.arguments?.getString("qid") ?: "", onDone = { nav.popBackStack() })
        }
    }
}

// ------------------------------------------------------------------ home

@Composable
private fun HomeScreen(onThread: (String) -> Unit, onQuestion: (String, String) -> Unit) {
    val threads by WearRepo.threads.collectAsState()
    val error by WearRepo.error.collectAsState()
    val state = rememberScalingLazyListState()
    LaunchedEffect(Unit) { WearRepo.refresh() }
    val main = threads.firstOrNull { it.isMain }
    val projects = WearModel.projects(threads)
    val asking = threads.filter { it.pendingQuestions > 0 && !it.archived }
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding) {
            item { ListHeader { Text(WearRepo.name, fontWeight = FontWeight.Bold) } }
            error?.let { e -> item { Text(e, color = C.paper, fontSize = 13.sp, textAlign = TextAlign.Center) } }
            // Waiting on the owner: the first open question of each such project, up front.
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
            if (threads.isEmpty() && error == null) item { Text("Loading…", color = C.label) }
        }
    }
}

@Composable
private fun ProjectButton(t: ThreadInfo, onClick: () -> Unit) {
    val state = WearModel.state(t)
    val extra = listOfNotNull(state, if (t.pendingQuestions > 0) "${t.pendingQuestions} question${if (t.pendingQuestions == 1) "" else "s"}" else null).joinToString(" · ")
    FilledTonalButton(
        onClick = onClick, modifier = Modifier.fillMaxWidth(),
        label = { Text(t.title.ifBlank { t.project ?: t.id }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        secondaryLabel = if (extra.isEmpty()) null else ({ Text(extra, color = if (t.chipState == "running") C.bright else C.paper) }),
    )
}

@Composable
private fun QuestionPreview(t: ThreadInfo, onQuestion: (String, String) -> Unit) {
    val th by remember(t.id) { WearRepo.thread(t.id) }.collectAsState()
    val q = WearModel.openQuestions(th.items).firstOrNull() ?: return
    Box(
        Modifier.fillMaxWidth().border(1.dp, C.bright, Bubble).background(C.ink2, Bubble)
            .padding(12.dp).semantics(mergeDescendants = true) { },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("QUESTION · ${(q.project ?: t.title).uppercase()}", color = C.bright, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            Text(WearModel.plain(q.question), color = C.bone, fontSize = 15.sp, maxLines = 4, overflow = TextOverflow.Ellipsis)
            Button(onClick = { onQuestion(t.id, q.qid) }, modifier = Modifier.fillMaxWidth(), label = { Text("Answer") })
        }
    }
}

// ------------------------------------------------------------------ voice

/** Wear's input screen (voice first, keyboard as the fallback) → the text, or nothing. */
@Composable
private fun rememberVoice(label: String, onText: (String) -> Unit): () -> Unit {
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val text = r.data?.let { RemoteInput.getResultsFromIntent(it) }?.getCharSequence(KEY)?.toString()?.trim()
        if (!text.isNullOrEmpty()) onText(text)
    }
    return {
        val intent = RemoteInputIntentHelper.createActionRemoteInputIntent()
        RemoteInputIntentHelper.putRemoteInputsExtra(intent, listOf(RemoteInput.Builder(KEY).setLabel(label).build()))
        launcher.launch(intent)
    }
}

private const val KEY = "text"

// ------------------------------------------------------------------ a conversation

@Composable
private fun ThreadScreen(id: String, onQuestion: (String) -> Unit) {
    val th by remember(id) { WearRepo.thread(id) }.collectAsState()
    val threads by WearRepo.threads.collectAsState()
    val info = threads.firstOrNull { it.id == id }
    val isMain = id == "main"
    val title = if (isMain) "Aetheris" else info?.title?.ifBlank { null } ?: id.removePrefix("project:")
    val to = if (isMain) null else "worker"
    val bubbles = remember(th.items) { WearModel.bubbles(th.items) }
    val question = remember(th.items) { WearModel.openQuestions(th.items).firstOrNull() }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val status = WearModel.status(th.items, now / 1000.0)
    val state = rememberScalingLazyListState()
    val speak = rememberVoice(if (isMain) "Message Aetheris" else "Message the worker") { WearRepo.send(id, it, to) }
    // Rows: header, open question, bubbles, status, quick replies. Keep the newest message in view.
    val newest = (if (question != null) 1 else 0) + bubbles.size + (if (status != null) 1 else 0)
    LaunchedEffect(bubbles.size, status != null) { if (newest > 0) state.animateScrollToItem(newest) }

    ScreenScaffold(
        scrollState = state,
        edgeButton = {
            EdgeButton(onClick = speak, modifier = Modifier.semantics { contentDescription = "Speak a message" }) {
                Icon(Mic, null, Modifier.size(24.dp))
            }
        },
    ) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item {
                ListHeader(Modifier.semantics { heading() }) {
                    Text(title, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            when {
                !th.loaded && th.error != null -> item { Text(th.error!!, color = C.paper, textAlign = TextAlign.Center) }
                !th.loaded -> item { Text("Loading…", color = C.label) }
                bubbles.isEmpty() -> item { Text("Nothing here yet. Tap the mic to start.", color = C.label, textAlign = TextAlign.Center) }
            }
            if (question != null) item { QuestionCard(question) { onQuestion(question.qid) } }
            items(bubbles, key = { it.key }) { b -> BubbleView(b) }
            if (status != null) item {
                Text(status, color = C.bright, fontSize = 14.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
            }
            items(WearModel.QUICK, key = { "quick:$it" }) { q ->
                FilledTonalButton(
                    onClick = { WearRepo.send(id, q, to) }, modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.filledTonalButtonColors(containerColor = C.ink3),
                    label = { Text(q, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth()) },
                )
            }
        }
    }
}

@Composable
private fun BubbleView(b: WearModel.Bubble) {
    // Side margins: a round screen cuts the corners of anything edge to edge.
    Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp), horizontalAlignment = if (b.mine) Alignment.End else Alignment.Start) {
        if (b.who != null) Text(b.who.uppercase(), color = C.label, fontSize = 10.sp, fontWeight = FontWeight.Bold)
        Box(
            Modifier
                .then(if (b.mine) Modifier.border(1.dp, C.line, Bubble).background(C.ink3, Bubble) else Modifier)
                .padding(horizontal = if (b.mine) 10.dp else 2.dp, vertical = 6.dp),
        ) {
            Column {
                if (b.text.isNotEmpty()) Text(b.text, color = C.bone, fontSize = 16.sp, lineHeight = 21.sp)
                if (b.images > 0) Text(if (b.images == 1) "IMAGE" else "${b.images} IMAGES", color = C.label, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun QuestionCard(q: QuestionItem, onOpen: () -> Unit) {
    Box(Modifier.fillMaxWidth().border(1.dp, C.bright, Bubble).background(C.ink2, Bubble).padding(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("QUESTION", color = C.bright, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            Text(WearModel.plain(q.question), color = C.bone, fontSize = 15.sp)
            Button(onClick = onOpen, modifier = Modifier.fillMaxWidth(), label = { Text("Answer") })
        }
    }
}

// ------------------------------------------------------------------ answering a question

@Composable
private fun QuestionScreen(thread: String, qid: String, onDone: () -> Unit) {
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
                .onSuccess { result = "Sent"; delay(900); onDone() }
                .onFailure { result = if ((it as? dev.nullsect0r.aetheris.net.ApiError)?.code == 409) "Already answered" else WearRepo.describe(it); sending = false }
        }
    }
    val speak = rememberVoice("Your answer") { answer(it) }
    val state = rememberScalingLazyListState()
    ScreenScaffold(
        scrollState = state,
        edgeButton = {
            EdgeButton(onClick = speak, enabled = q != null && !q.answered && !sending, modifier = Modifier.semantics { contentDescription = "Answer by voice" }) {
                Icon(Mic, null, Modifier.size(24.dp))
            }
        },
    ) { padding ->
        ScalingLazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item { ListHeader { Text("Question", color = C.bright, fontWeight = FontWeight.Bold) } }
            if (q == null) {
                item { Text(if (th.loaded) "This question is gone." else "Loading…", color = C.label) }
            } else {
                item { Text(WearModel.plain(q.question), color = C.bone, fontSize = 17.sp, lineHeight = 22.sp, textAlign = TextAlign.Center) }
                if (q.answered) item {
                    Text("Answered: ${q.answer}", color = C.ok, textAlign = TextAlign.Center)
                } else {
                    items(q.options, key = { "o:$it" }) { o ->
                        Button(onClick = { answer(o) }, enabled = !sending, modifier = Modifier.fillMaxWidth(), label = { Text(o, maxLines = 3) })
                    }
                }
                result?.let { r -> item { Text(r, color = if (r == "Sent") C.ok else C.paper, textAlign = TextAlign.Center) } }
            }
        }
    }
}
