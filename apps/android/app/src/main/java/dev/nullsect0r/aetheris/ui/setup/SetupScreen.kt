// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.setup

import android.os.Build
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.aetheris.core.InstanceUrl
import dev.nullsect0r.aetheris.core.PairCode
import dev.nullsect0r.aetheris.core.PairLink
import dev.nullsect0r.aetheris.core.PairLinks
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.Api
import dev.nullsect0r.aetheris.net.ApiError
import dev.nullsect0r.aetheris.net.InstanceInfo
import dev.nullsect0r.aetheris.ui.AppEvents
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeTextField
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.LabelRule
import dev.nullsect0r.aetheris.ui.theme.Mark
import dev.nullsect0r.aetheris.ui.theme.Notice
import dev.nullsect0r.aetheris.ui.theme.PrimaryButton
import dev.nullsect0r.aetheris.ui.theme.SecondaryButton
import dev.nullsect0r.aetheris.ui.theme.TextAction
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** "ABCD2345" shown as "ABCD 2345". */
object GroupedCode : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val raw = text.text
        val out = if (raw.length > 4) raw.substring(0, 4) + " " + raw.substring(4) else raw
        return TransformedText(AnnotatedString(out), object : OffsetMapping {
            override fun originalToTransformed(offset: Int) = if (offset > 4) offset + 1 else offset
            override fun transformedToOriginal(offset: Int) = if (offset > 4) (offset - 1).coerceAtMost(raw.length) else offset.coerceAtMost(raw.length)
        })
    }
}

/**
 * Setup (single-user instance, no default server):
 *   1. Your Aetheris: the instance URL, checked with GET /api/instance.
 *   2. Pair: the 8-character code from Settings → Phones, its QR, or an aetheris://pair link
 *      (which fills both steps) → POST /api/device/pair.
 */
@Composable
fun SetupScreen() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val link by AppEvents.pairLink.collectAsState()

    var urlInput by rememberSaveable { mutableStateOf("") }
    var server by rememberSaveable { mutableStateOf<String?>(null) }
    var instance by remember { mutableStateOf<InstanceInfo?>(null) }
    var code by rememberSaveable { mutableStateOf("") }
    val defaultName = remember {
        runCatching { Settings.Global.getString(ctx.contentResolver, Settings.Global.DEVICE_NAME) }.getOrNull()?.takeIf { it.isNotBlank() }
            ?: "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}"
    }
    var deviceName by rememberSaveable { mutableStateOf(defaultName) }
    var urlError by remember { mutableStateOf<String?>(null) }
    var pairError by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var scanning by remember { mutableStateOf(false) }

    fun pair(target: String, c: String) {
        if (busy) return
        busy = true
        pairError = null
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { Api(target).pair(c, deviceName.trim().ifEmpty { defaultName }) } }
                .onSuccess {
                    AppEvents.pairLink.value = null
                    busy = false
                    Repo.savePairing(target, it)
                }
                .onFailure {
                    busy = false
                    pairError = when {
                        it is ApiError && it.code in listOf(400, 401, 403, 404, 410, 422) ->
                            "That code didn't work. Codes are single use and last 10 minutes: make a new one in Settings → Phones."
                        it is ApiError -> "The instance said: ${it.message}"
                        else -> Repo.describe(it)
                    }
                }
        }
    }

    /** Check the instance; on success go to step 2 (and pair at once when [thenCode] is given). */
    fun verify(input: String, thenCode: String? = null) {
        val norm = InstanceUrl.normalize(input)
        if (norm == null) { urlError = "Enter your instance's address, like aetheris.example.com."; return }
        busy = true
        urlError = null
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { Api(norm).instance() } }
                .onSuccess {
                    busy = false
                    instance = it
                    server = norm
                    urlInput = norm
                    if (thenCode != null) { code = thenCode; pair(norm, thenCode) }
                }
                .onFailure {
                    busy = false
                    urlError = when {
                        it is ApiError && it.code == 404 -> "${InstanceUrl.host(norm)} answered, but it isn't an Aetheris instance (no /api/instance)."
                        it is kotlinx.serialization.SerializationException -> "${InstanceUrl.host(norm)} answered with something that isn't Aetheris."
                        else -> "Couldn't reach ${InstanceUrl.host(norm)}: ${Repo.describe(it)}"
                    }
                }
        }
    }

    fun useLink(l: PairLink) {
        val server = l.server
        val c = l.code
        when {
            server != null -> { urlInput = server; verify(server, c) }
            c != null -> code = c
        }
        if (l.server == null || l.code == null) AppEvents.pairLink.value = null
    }

    LaunchedEffect(link) { link?.let { if (!busy) useLink(it) } }

    BackHandler(enabled = server != null && !busy) { server = null; instance = null; pairError = null }

    if (scanning) {
        BackHandler { scanning = false }
        QrScanner(
            onResult = { text ->
                scanning = false
                val l = PairLinks.parse(text)
                if (l == null) {
                    val c = PairCode.clean(text)
                    if (c.length == PairCode.LENGTH && text.trim().length <= 9) code = c
                    else pairError = "That QR isn't an Aetheris pairing code."
                } else useLink(l)
            },
            onClose = { scanning = false },
        )
        return
    }

    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = 520.dp).fillMaxWidth().padding(horizontal = 24.dp, vertical = 28.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Mark(30.dp)
                Spacer(Modifier.width(10.dp))
                Text("AETHERIS", style = AeType.labelBold.copy(fontSize = 15.sp), color = Ae.c.bone)
            }
            Spacer(Modifier.height(40.dp))
            StepHeader(1, "Your Aetheris", done = server != null)
            Spacer(Modifier.height(16.dp))
            val inst = instance
            if (server == null || inst == null) {
                Text(
                    "Aetheris runs on your own server. Enter the address of your instance: the same one you open in the browser.",
                    style = AeType.body, color = Ae.c.paper,
                )
                Spacer(Modifier.height(20.dp))
                AeTextField(
                    "Instance address", urlInput, { urlInput = it; urlError = null },
                    error = urlError,
                    hint = "https:// is added if you leave it out.",
                    placeholder = "aetheris.example.com",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false, imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { verify(urlInput) }),
                    enabled = !busy,
                )
                Spacer(Modifier.height(20.dp))
                PrimaryButton(if (busy) "Checking…" else "Continue", { verify(urlInput) }, Modifier.fillMaxWidth(), enabled = !busy && urlInput.isNotBlank())
                Spacer(Modifier.height(12.dp))
                SecondaryButton("Scan the pairing QR instead", { scanning = true }, Modifier.fillMaxWidth(), icon = AeIcons.Qr, enabled = !busy)
            } else {
                InstanceCard(inst, server!!) { server = null; instance = null; pairError = null }
                Spacer(Modifier.height(36.dp))
                StepHeader(2, "Pair this phone", done = false)
                Spacer(Modifier.height(16.dp))
                Text(
                    "On ${InstanceUrl.host(server!!)}, open Settings → Phones and add a device. Enter the 8-character code it shows, or scan its QR.",
                    style = AeType.body, color = Ae.c.paper,
                )
                Spacer(Modifier.height(20.dp))
                AeTextField(
                    "Pairing code", code, { code = PairCode.clean(it); pairError = null },
                    error = pairError,
                    hint = "Single use; it lasts 10 minutes.",
                    placeholder = "ABCD 2345",
                    textStyle = AeType.title(26.sp).copy(letterSpacing = 4.sp),
                    visualTransformation = GroupedCode,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { if (code.length == PairCode.LENGTH) pair(server!!, code) }),
                    enabled = !busy,
                )
                Spacer(Modifier.height(16.dp))
                AeTextField(
                    "Device name", deviceName, { deviceName = it.take(60) },
                    hint = "Shown in your instance's device list.",
                    enabled = !busy,
                )
                Spacer(Modifier.height(20.dp))
                PrimaryButton(if (busy) "Pairing…" else "Pair", { pair(server!!, code) }, Modifier.fillMaxWidth(), enabled = !busy && code.length == PairCode.LENGTH)
                Spacer(Modifier.height(12.dp))
                SecondaryButton("Scan QR", { scanning = true }, Modifier.fillMaxWidth(), icon = AeIcons.Qr, enabled = !busy)
            }
            Spacer(Modifier.height(36.dp))
            LabelRule("No instance yet?")
            Spacer(Modifier.height(12.dp))
            Text(
                "Look around first: the demo runs entirely on this phone with made-up threads and scripted replies. Nothing is sent anywhere.",
                style = AeType.small, color = Ae.c.paper,
            )
            Spacer(Modifier.height(12.dp))
            SecondaryButton("Try the demo", { AppEvents.pairLink.value = null; Repo.startDemo() }, Modifier.fillMaxWidth(), enabled = !busy)
            Spacer(Modifier.height(32.dp))
            Text(
                "Aetheris is free software under the GNU Affero General Public License v3 (AGPL-3.0-or-later). The app only talks to the instance you enter here.",
                style = AeType.small, color = Ae.c.label,
            )
        }
    }
}

@Composable
private fun StepHeader(n: Int, title: String, done: Boolean) {
    Column(Modifier.semantics(mergeDescendants = true) { heading() }) {
        LabelRule("Step $n of 2" + if (done) " · done" else "")
        Spacer(Modifier.height(12.dp))
        Text(title, style = AeType.title(28.sp), color = Ae.c.bone)
    }
}

@Composable
private fun InstanceCard(inst: InstanceInfo, server: String, onChange: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().border(1.dp, Ae.c.line).background(Ae.c.ink2).padding(start = 16.dp, top = 14.dp, bottom = 4.dp, end = 4.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                Column {
                    Text(inst.name.ifBlank { "Aetheris" }, style = AeType.name, color = Ae.c.bone)
                    Text(
                        InstanceUrl.host(server) + (inst.version?.let { " · v" + it.removePrefix("v") } ?: ""),
                        style = AeType.mono, color = Ae.c.paper,
                    )
                }
            }
            TextAction("Change", onChange)
        }
        Spacer(Modifier.height(8.dp))
        Column(Modifier.padding(end = 12.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (InstanceUrl.insecure(server)) Notice("Plain HTTP: the device token travels unencrypted. Use this only on your own network or VPN.", error = true)
            if (inst.setup) Notice("This instance hasn't finished its first setup. Finish it in the browser, then pair.")
        }
    }
}
