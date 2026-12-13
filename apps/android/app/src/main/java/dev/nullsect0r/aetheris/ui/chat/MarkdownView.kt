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

/** A reply as rich text (core/Markdown.kt → Compose). [highlight]: a search to mark in the text. */
@Composable
fun MarkdownText(text: String, modifier: Modifier = Modifier, color: Color = Ae.c.bone, style: TextStyle = AeType.body, highlight: String? = null) {
    val blocks = remember(text) { Markdown.parse(text) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        blocks.forEach { MdBlockView(it, color, style, highlight) }
    }
}

@Composable
private fun MdBlockView(b: MdBlock, color: Color, style: TextStyle, hl: String?) {
    val c = Ae.c
    fun inline(text: String, c: AeColors) = inline(text, c, hl)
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
        is MdTable -> Table(b, hl)
    }
}

/** [text] with every match of [query] marked (search results, a message opened from search). */
fun highlighted(text: AnnotatedString, query: String?, c: AeColors): AnnotatedString {
    if (query.isNullOrBlank()) return text
    val ranges = dev.nullsect0r.aetheris.core.TextSearch.ranges(text.text, query)
    if (ranges.isEmpty()) return text
    return androidx.compose.ui.text.AnnotatedString.Builder(text).apply {
        ranges.forEach { addStyle(SpanStyle(background = c.accent.copy(alpha = 0.4f), color = c.bone), it.first, it.last + 1) }
    }.toAnnotatedString()
}

fun highlighted(text: String, query: String?, c: AeColors) = highlighted(AnnotatedString(text), query, c)

/** Inline spans → an AnnotatedString with clickable links (and [highlight] marked). */
fun inline(text: String, c: AeColors, highlight: String? = null): AnnotatedString = highlighted(inlineSpans(text, c), highlight, c)

private fun inlineSpans(text: String, c: AeColors): AnnotatedString = buildAnnotatedString {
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

/**
 * A pipe table: each column as wide as its content needs (within limits), cells of a row the same
 * height so the grid lines meet, numbers right-aligned, the header on ink3; scrolls sideways when
 * wider than the screen.
 */
@Composable
private fun Table(t: MdTable, hl: String?) {
    val c = Ae.c
    val cols = maxOf(t.header.size, t.rows.maxOfOrNull { it.size } ?: 0)
    if (cols == 0) return
    val rows = (listOf(t.header) + t.rows).map { r -> List(cols) { i -> r.getOrNull(i).orEmpty() } }
    val widths = remember(t) { TableLayout.widths(rows) }
    val numeric = remember(t) { TableLayout.numeric(t.rows, cols) }
    Box(Modifier.horizontalScroll(rememberScrollState())) {
        Column(Modifier.width(IntrinsicSize.Max).border(1.dp, c.lineStrong)) {
            rows.forEachIndexed { i, row ->
                Row(Modifier.height(IntrinsicSize.Min).background(if (i == 0) c.ink3 else if (i % 2 == 0) c.ink2 else c.ink)) {
                    row.forEachIndexed { j, cell ->
                        if (j > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(c.line))
                        Text(
                            inline(cell, c, hl), style = if (i == 0) AeType.smallStrong else AeType.small, color = c.bone,
                            textAlign = if (numeric[j] && i > 0) androidx.compose.ui.text.style.TextAlign.End else androidx.compose.ui.text.style.TextAlign.Start,
                            modifier = Modifier.width(widths[j].dp).fillMaxHeight().padding(horizontal = 10.dp, vertical = 8.dp),
                        )
                    }
                }
                if (i < rows.size - 1) Box(Modifier.fillMaxWidth().height(1.dp).background(if (i == 0) c.lineStrong else c.line))
            }
        }
    }
}

/** Column widths and alignment for [Table] (pure, unit-tested). */
object TableLayout {
    /** dp per column: about 7.5 dp a character plus padding, at least 56, at most 260. */
    fun widths(rows: List<List<String>>): List<Int> {
        val cols = rows.maxOfOrNull { it.size } ?: 0
        return List(cols) { j ->
            val longest = rows.maxOfOrNull { r -> plainLength(r.getOrNull(j).orEmpty()) } ?: 0
            (longest * 7.5 + 22).toInt().coerceIn(56, 260)
        }
    }

    /** Columns whose body cells are all numbers (or empty): right-aligned. */
    fun numeric(body: List<List<String>>, cols: Int): List<Boolean> = List(cols) { j ->
        val cells = body.mapNotNull { it.getOrNull(j)?.trim()?.takeIf { s -> s.isNotEmpty() } }
        cells.isNotEmpty() && cells.all { Regex("^[-+]?[$€£]?[\\d.,]+\\s?(%|ms|s|kb|mb|gb|x)?$", RegexOption.IGNORE_CASE).matches(it) }
    }

    private fun plainLength(cell: String) = Markdown.inline(cell).sumOf { it.text.length }
}
