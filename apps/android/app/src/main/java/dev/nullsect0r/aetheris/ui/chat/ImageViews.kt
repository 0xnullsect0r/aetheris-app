// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.chat

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.unit.sp
import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.data.Images
import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.ui.AppEvents
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.IconAction
import dev.nullsect0r.aetheris.ui.theme.Square
import dev.nullsect0r.aetheris.ui.theme.TextAction
import dev.nullsect0r.aetheris.ui.theme.TurnSpinner
import kotlinx.coroutines.launch

/** Loads an attachment's image (fitted to [maxPx]); null while loading, and [failed] when it can't. */
@Composable
private fun rememberAttachment(a: Attachment, maxPx: Int): Pair<ImageBitmap?, Boolean> {
    var bmp by remember(a.id, maxPx) { mutableStateOf<ImageBitmap?>(null) }
    var failed by remember(a.id, maxPx) { mutableStateOf(false) }
    LaunchedEffect(a.id, maxPx) {
        runCatching { Images.bitmap(a, maxPx) }.onSuccess { bmp = it }.onFailure { failed = true }
    }
    return bmp to failed
}

/** One inline image: aspect kept, square corners, a hairline border; a box while it loads. */
@Composable
fun AttachmentImage(a: Attachment, width: Dp, maxHeight: Dp, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val px = with(LocalDensity.current) { maxOf(width, maxHeight).roundToPx() }.coerceIn(256, 1600)
    val (bmp, failed) = rememberAttachment(a, px)
    val aspect = bmp?.let { it.width.toFloat() / it.height } ?: a.aspect ?: 1.333f
    // Fit within width × maxHeight, keeping the aspect.
    var w = width
    var h = width / aspect
    if (h > maxHeight) { h = maxHeight; w = maxHeight * aspect }
    Box(
        modifier.size(w, h).border(1.dp, Ae.c.line).background(Ae.c.ink2)
            .clickable(role = Role.Image, onClickLabel = "Open image") { onClick() }
            .semantics { contentDescription = "Image ${a.name}" },
        contentAlignment = Alignment.Center,
    ) {
        when {
            bmp != null -> Image(bmp, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
            failed -> Text("Image unavailable", style = AeType.monoSmall, color = Ae.c.label, modifier = Modifier.padding(8.dp))
            else -> TurnSpinner(size = 14.dp, color = Ae.c.label)
        }
    }
}

/** A message's (or tool result's) images, under its text. Tap → the viewer. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AttachmentImages(all: List<Attachment>, modifier: Modifier = Modifier, alignEnd: Boolean = false, small: Boolean = false) {
    if (all.isEmpty()) return
    // Documents (PDF, text) are listed by name and open in another app; images show as thumbnails.
    val docs = all.filter { !it.isImage }
    val list = all.filter { it.isImage }
    if (docs.isNotEmpty()) DocumentRows(docs, if (list.isEmpty()) modifier else Modifier, alignEnd)
    if (list.isEmpty()) return
    // The width comes from onSizeChanged, not BoxWithConstraints: these sit inside rows measured
    // with IntrinsicSize (the turn timeline's rule), which subcomposition can't answer.
    var widthPx by remember { mutableIntStateOf(0) }
    val density = LocalDensity.current
    Box(modifier.fillMaxWidth().onSizeChanged { widthPx = it.width }, contentAlignment = if (alignEnd) Alignment.CenterEnd else Alignment.CenterStart) {
        val maxWidth = if (widthPx > 0) with(density) { widthPx.toDp() } else 280.dp
        val gap = 6.dp
        val single = list.size == 1 && !small
        val cellW = if (single) min(maxWidth, 320.dp) else min((maxWidth - gap) / 2, if (small) 140.dp else 200.dp)
        val cellH = if (single) 360.dp else if (small) 120.dp else 220.dp
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(gap, if (alignEnd) Alignment.End else Alignment.Start),
            verticalArrangement = Arrangement.spacedBy(gap),
        ) {
            list.forEachIndexed { i, a -> AttachmentImage(a, cellW, cellH, { AppEvents.viewer.value = list to i }) }
        }
    }
}

/** Document attachments: a row each (kind, name, size); tap opens it in another app. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DocumentRows(docs: List<Attachment>, modifier: Modifier, alignEnd: Boolean) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    FlowRow(
        modifier.fillMaxWidth().padding(bottom = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp, if (alignEnd) Alignment.End else Alignment.Start),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        docs.forEach { a ->
            Row(
                Modifier.heightIn(min = 40.dp).border(1.dp, Ae.c.lineStrong).background(Ae.c.ink2)
                    .clickable(role = Role.Button, onClickLabel = "Open ${a.name}") {
                        scope.launch { Images.open(ctx, a).onFailure { android.widget.Toast.makeText(ctx, "No app here opens ${a.name}", android.widget.Toast.LENGTH_SHORT).show() } }
                    }
                    .padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(a.docKind, style = AeType.monoSmall, color = Ae.c.label, modifier = Modifier.background(Ae.c.ink3).padding(horizontal = 5.dp, vertical = 1.dp))
                Spacer(Modifier.size(8.dp))
                Text(a.name, style = AeType.monoSmall, color = Ae.c.bone, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 220.dp))
                if (a.size > 0) {
                    Spacer(Modifier.size(8.dp))
                    Text(if (a.size < 1024 * 1024) "${maxOf(1, a.size / 1024)} KB" else "%.1f MB".format(a.size / 1048576.0), style = AeType.monoSmall, color = Ae.c.label)
                }
            }
        }
    }
}

/** Full screen: swipe between a message's images, pinch or double-tap to zoom, Save and Share. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ImageViewer(list: List<Attachment>, start: Int, onClose: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val pager = rememberPagerState(initialPage = start.coerceIn(0, list.lastIndex)) { list.size }
    var zoomed by remember { mutableStateOf(false) }
    BackHandler(onBack = onClose)
    Box(Modifier.fillMaxSize().background(Ae.c.ink)) {
        HorizontalPager(pager, Modifier.fillMaxSize(), userScrollEnabled = !zoomed, key = { list[it].id }) { page ->
            Zoomable(list[page], onZoom = { if (page == pager.currentPage) zoomed = it })
        }
        Row(
            Modifier.fillMaxWidth().background(Ae.c.scrim).statusBarsPadding().padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconAction(AeIcons.Close, "Close", onClose)
            val a = list[pager.currentPage]
            Column(Modifier.weight(1f)) {
                Text(a.name, style = AeType.monoSmall, color = Ae.c.bone, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (list.size > 1) Text("${pager.currentPage + 1} / ${list.size}", style = AeType.monoSmall, color = Ae.c.label)
            }
            IconAction(AeIcons.Download, "Save to Pictures", {
                scope.launch {
                    Images.save(ctx, a)
                        .onSuccess { Toast.makeText(ctx, "Saved to Pictures/Aetheris", Toast.LENGTH_SHORT).show() }
                        .onFailure { Toast.makeText(ctx, "Couldn't save: ${it.message}", Toast.LENGTH_SHORT).show() }
                }
            })
            IconAction(AeIcons.Share, "Share", {
                scope.launch { Images.share(ctx, a).onFailure { Toast.makeText(ctx, "Couldn't share: ${it.message}", Toast.LENGTH_SHORT).show() } }
            })
        }
    }
}

@Composable
private fun Zoomable(a: Attachment, onZoom: (Boolean) -> Unit) {
    val (bmp, failed) = rememberAttachment(a, 2048)
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    val state = rememberTransformableState { zoom, pan, _ ->
        scale = (scale * zoom).coerceIn(1f, 6f)
        offset = if (scale == 1f) Offset.Zero else offset + pan
        onZoom(scale > 1f)
    }
    Box(Modifier.fillMaxSize().navigationBarsPadding(), contentAlignment = Alignment.Center) {
        when {
            bmp != null -> Image(
                bmp, "Image ${a.name}",
                Modifier.fillMaxSize()
                    .pointerInput(a.id) {
                        detectTapGestures(onDoubleTap = {
                            if (scale > 1f) { scale = 1f; offset = Offset.Zero } else scale = 2.5f
                            onZoom(scale > 1f)
                        })
                    }
                    // Pan only while zoomed, so a plain swipe goes to the pager.
                    .transformable(state, canPan = { scale > 1f })
                    .graphicsLayer { scaleX = scale; scaleY = scale; translationX = offset.x; translationY = offset.y },
                contentScale = ContentScale.Fit,
            )
            failed -> Text("Image unavailable", style = AeType.small, color = Ae.c.label)
            else -> TurnSpinner(size = 20.dp)
        }
    }
}

/** Images shared into the app: which thread they go to. */
@Composable
fun ShareTargetDialog(count: Int, threads: List<ThreadInfo>, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        shape = Square,
        containerColor = Ae.c.ink2,
        modifier = Modifier.border(1.dp, Ae.c.lineStrong),
        title = { Text(if (count == 1) "Send the image to…" else "Send $count images to…", style = AeType.title(20.sp), color = Ae.c.bone) },
        text = {
            LazyColumn(Modifier.heightIn(max = 360.dp)) {
                items(threads, key = { it.id }) { t ->
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) { onPick(t.id) },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(if (t.isMain) "Aetheris" else t.title.ifBlank { t.project ?: t.id }, style = AeType.name, color = Ae.c.bone)
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextAction("Cancel", onDismiss, color = Ae.c.paper) },
    )
}

/** A composer thumbnail of a picked image (before and while it uploads). */
@Composable
fun LocalThumb(uri: android.net.Uri, size: Dp, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val px = with(LocalDensity.current) { size.roundToPx() * 2 }
    var bmp by remember(uri) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(uri) { bmp = runCatching { Images.local(ctx, uri, px) }.getOrNull() }
    Box(modifier.size(size).background(Ae.c.ink2), contentAlignment = Alignment.Center) {
        bmp?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
            ?: Icon(AeIcons.Image, null, Modifier.size(20.dp), tint = Ae.c.label)
    }
}
