// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.chat

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.ClipEntry
import android.content.ClipData
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.aetheris.core.Markdown
import dev.nullsect0r.aetheris.core.MdBlock
import dev.nullsect0r.aetheris.core.MdCode
import dev.nullsect0r.aetheris.core.MdHeading
import dev.nullsect0r.aetheris.core.MdList
import dev.nullsect0r.aetheris.core.MdParagraph
import dev.nullsect0r.aetheris.core.MdQuote
import dev.nullsect0r.aetheris.core.MdRule
import dev.nullsect0r.aetheris.core.MdTable
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeColors
import dev.nullsect0r.aetheris.ui.theme.AeIcons
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.IconAction
import dev.nullsect0r.aetheris.ui.theme.PlexMono
import kotlinx.coroutines.launch

/** A reply as rich text (core/Markdown.kt → Compose). */
@Composable
fun MarkdownText(text: String, modifier: Modifier = Modifier, color: Color = Ae.c.bone, style: TextStyle = AeType.body) {
    val blocks = remember(text) { Markdown.parse(text) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        blocks.forEach { MdBlockView(it, color, style) }
    }
}

@Composable
private fun MdBlockView(b: MdBlock, color: Color, style: TextStyle) {
    val c = Ae.c
    when (b) {
        is MdHeading -> Text(
            inline(b.text, c),
            style = AeType.title(when (b.level) { 1 -> 22.sp; 2 -> 19.sp; 3 -> 17.sp; else -> 16.sp }),
            color = color, modifier = Modifier.padding(top = 4.dp).semantics { heading() },
        )
        is MdParagraph -> Text(inline(b.text, c), style = style, color = color)
        is MdCode -> CodeBlock(b.code, b.lang)
        is MdList -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            b.items.forEach { item ->
                Row(Modifier.padding(start = (item.depth * 18).dp)) {
                    Text(
                        if (item.marker == "•") (if (item.depth % 2 == 0) "•" else "◦") else item.marker,
                        style = if (item.marker == "•") style else style.copy(fontFamily = PlexMono, fontSize = style.fontSize * 0.88f),
                        color = c.label, modifier = Modifier.width(if (item.marker == "•") 18.dp else 30.dp),
                    )
                    Text(inline(item.text, c), style = style, color = color, modifier = Modifier.weight(1f))
                }
            }
        }
        is MdQuote -> Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(2.dp).fillMaxHeight().background(c.lineStrong))
            Spacer(Modifier.width(12.dp))
            Text(inline(b.text, c), style = style, color = c.paper)
        }
        MdRule -> Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
        is MdTable -> Table(b)
    }
}

/** Inline spans → an AnnotatedString with clickable links. */
fun inline(text: String, c: AeColors): AnnotatedString = buildAnnotatedString {
    for (s in Markdown.inline(text)) {
        val span = SpanStyle(
            fontWeight = if (s.bold) FontWeight.Bold else null,
            fontStyle = if (s.italic) FontStyle.Italic else null,
            textDecoration = if (s.strike) TextDecoration.LineThrough else null,
            fontFamily = if (s.code) PlexMono else null,
            background = if (s.code) c.ink3 else Color.Unspecified,
            fontSize = if (s.code) 0.9.em() else androidx.compose.ui.unit.TextUnit.Unspecified,
        )
        val link = s.link
        if (link != null && (link.startsWith("http://") || link.startsWith("https://") || link.startsWith("mailto:"))) {
            withLink(LinkAnnotation.Url(link, TextLinkStyles(SpanStyle(color = c.accentBright, textDecoration = TextDecoration.Underline)))) {
                withStyle(span) { append(s.text) }
            }
        } else withStyle(span) { append(if (s.code) " ${s.text} " else s.text) }
    }
}

private fun Double.em() = androidx.compose.ui.unit.TextUnit(this.toFloat(), androidx.compose.ui.unit.TextUnitType.Em)

/** A fenced code block: mono, horizontally scrollable, with its language and a copy button. */
@Composable
fun CodeBlock(code: String, lang: String = "", terminal: Boolean = false, color: Color = Ae.c.bone) {
    val c = Ae.c
    val clip = LocalClipboard.current
    val clipScope = androidx.compose.runtime.rememberCoroutineScope()
    val ctx = LocalContext.current
    Column(Modifier.fillMaxWidth().border(1.dp, c.line).background(if (terminal) c.ink else c.ink2)) {
        Row(Modifier.fillMaxWidth().background(c.ink3).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text((if (terminal) "terminal" else lang.ifBlank { "code" }).uppercase(), style = AeType.label, color = c.label, modifier = Modifier.weight(1f))
            IconAction(AeIcons.Copy, "Copy code", {
                clipScope.launch { clip.setClipEntry(ClipEntry(ClipData.newPlainText("text", code))) }
                Toast.makeText(ctx, "Copied", Toast.LENGTH_SHORT).show()
            }, tint = c.paper)
        }
        Box(Modifier.fillMaxWidth().heightIn(max = 520.dp).horizontalScroll(rememberScrollState()).padding(12.dp)) {
            Text(code.trimEnd('\n'), style = AeType.mono, color = color, softWrap = false)
        }
    }
}

@Composable
private fun Table(t: MdTable) {
    val c = Ae.c
    Box(Modifier.horizontalScroll(rememberScrollState())) {
        Column(Modifier.border(1.dp, c.line)) {
            val rows = listOf(t.header) + t.rows
            rows.forEachIndexed { i, row ->
                Row(Modifier.background(if (i == 0) c.ink3 else c.ink)) {
                    row.forEach { cell ->
                        Text(
                            inline(cell, c), style = if (i == 0) AeType.smallStrong else AeType.small, color = c.bone,
                            modifier = Modifier.width(150.dp).border(0.5.dp, c.line).padding(horizontal = 10.dp, vertical = 8.dp),
                        )
                    }
                }
            }
        }
    }
}
