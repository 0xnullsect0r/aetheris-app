// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.threads

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.aetheris.core.ProjectStatus
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.Chip
import dev.nullsect0r.aetheris.ui.theme.Square
import dev.nullsect0r.aetheris.ui.theme.TextAction

/** A status tone's colour (the old run chip's colours). */
@Composable
fun statusColor(tone: ProjectStatus.Tone): Color = when (tone) {
    ProjectStatus.Tone.OK -> Ae.c.ok
    ProjectStatus.Tone.INFO -> Ae.c.accentBright
    ProjectStatus.Tone.WARN -> Ae.c.warn
    ProjectStatus.Tone.MUTED -> Ae.c.muted
    ProjectStatus.Tone.DANGER -> Ae.c.danger
}

/**
 * A project's ONE status tag (core/ProjectStatus): its short label in the tone's colour; a tap shows the detail in a
 * small dialog (the tag takes the tap, so the row under it doesn't open).
 */
@Composable
fun StatusTag(s: ProjectStatus, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    val c = statusColor(s.tone)
    Chip(
        s.label,
        modifier.clickable(role = Role.Button, onClickLabel = "Why") { open = true }.semantics { contentDescription = "Status ${s.label}: ${s.detail}" },
        color = c, dot = c, pulse = s.kind == ProjectStatus.Kind.WORKING,
    )
    if (open) AlertDialog(
        onDismissRequest = { open = false }, shape = Square, containerColor = Ae.c.ink2, modifier = Modifier.border(1.dp, Ae.c.lineStrong),
        title = { Text(s.label, style = AeType.title(20.sp), color = c) },
        text = { Text(s.detail, style = AeType.body, color = Ae.c.bone) },
        confirmButton = { TextAction("OK", { open = false }, color = Ae.c.accentBright) },
    )
}
