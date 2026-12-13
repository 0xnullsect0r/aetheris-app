// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.theme

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.aetheris.R
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** The Aetheris mark (logos/aetheris/mark.svg). Decorative unless [description] is given. */
@Composable
fun Mark(size: Dp = 28.dp, modifier: Modifier = Modifier, description: String? = null) {
    Image(painterResource(R.drawable.ic_mark), description, modifier.size(size))
}

/** The filled action: accent fill, ink text, square, 48 dp tall. */
@Composable
fun PrimaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Button(
        onClick, modifier.heightIn(min = 48.dp), enabled = enabled, shape = Square,
        colors = ButtonDefaults.buttonColors(containerColor = Ae.c.accent, contentColor = Ae.c.ink, disabledContainerColor = Ae.c.ink3, disabledContentColor = Ae.c.label),
        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
    ) { Text(text, style = AeType.control) }
}

/** The outlined action. [danger]: a destructive one. */
@Composable
fun SecondaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, danger: Boolean = false, icon: ImageVector? = null) {
    val fg = if (danger) Ae.c.danger else Ae.c.bone
    OutlinedButton(
        onClick, modifier.heightIn(min = 48.dp), enabled = enabled, shape = Square,
        border = BorderStroke(1.dp, if (enabled) (if (danger) Ae.c.danger else Ae.c.lineStrong) else Ae.c.line),
        colors = ButtonDefaults.outlinedButtonColors(contentColor = fg, disabledContentColor = Ae.c.label),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
    ) {
        if (icon != null) { Icon(icon, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)) }
        Text(text, style = AeType.control)
    }
}

@Composable
fun TextAction(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, color: Color = Ae.c.accentBright) {
    TextButton(onClick, modifier.heightIn(min = 48.dp), shape = Square, colors = ButtonDefaults.textButtonColors(contentColor = color)) {
        Text(text, style = AeType.control)
    }
}

/** A 48 dp icon button with a spoken name. */
@Composable
fun IconAction(icon: ImageVector, description: String, onClick: () -> Unit, modifier: Modifier = Modifier, tint: Color = Ae.c.bone, enabled: Boolean = true) {
    IconButton(onClick, modifier.size(48.dp), enabled = enabled) {
        Icon(icon, description, Modifier.size(22.dp), tint = if (enabled) tint else Ae.c.label)
    }
}

@Composable
fun AeTextField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    error: String? = null,
    hint: String? = null,
    placeholder: String? = null,
    textStyle: TextStyle = AeType.body,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    enabled: Boolean = true,
) {
    Column(modifier) {
        Text(label.uppercase(), style = AeType.label, color = Ae.c.label)
        Spacer(Modifier.height(6.dp))
        OutlinedTextField(
            value, onChange, Modifier.fillMaxWidth(), enabled = enabled, singleLine = true, textStyle = textStyle.copy(color = Ae.c.bone),
            isError = error != null, shape = Square, keyboardOptions = keyboardOptions, keyboardActions = keyboardActions,
            visualTransformation = visualTransformation,
            placeholder = placeholder?.let { { Text(it, style = textStyle, color = Ae.c.label) } },
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Ae.c.accentBright, unfocusedBorderColor = Ae.c.lineStrong, errorBorderColor = Ae.c.danger,
                focusedContainerColor = Ae.c.ink2, unfocusedContainerColor = Ae.c.ink2, errorContainerColor = Ae.c.ink2,
                cursorColor = Ae.c.accentBright, disabledContainerColor = Ae.c.ink2, disabledBorderColor = Ae.c.line,
            ),
        )
        if (error != null) {
            Spacer(Modifier.height(6.dp))
            Text(error, style = AeType.small, color = Ae.c.danger)
        } else if (hint != null) {
            Spacer(Modifier.height(6.dp))
            Text(hint, style = AeType.small, color = Ae.c.label)
        }
    }
}

/** "— LABEL ———": a section label on a rule. */
@Composable
fun LabelRule(text: String, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().semantics { heading() }, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(12.dp).height(1.dp).background(Ae.c.lineStrong))
        Spacer(Modifier.width(8.dp))
        Text(text.uppercase(), style = AeType.labelBold, color = Ae.c.label)
        Spacer(Modifier.width(8.dp))
        Box(Modifier.weight(1f).height(1.dp).background(Ae.c.line))
    }
}

@Composable
fun Hairline(modifier: Modifier = Modifier, color: Color = Ae.c.line) {
    Box(modifier.fillMaxWidth().height(1.dp).background(color))
}

/** A status word in a 1 px box. [dot]: a leading state dot; [pulse] animates it (running). */
@Composable
fun Chip(text: String, modifier: Modifier = Modifier, color: Color = Ae.c.paper, dot: Color? = null, pulse: Boolean = false, slow: Boolean = false) {
    Row(
        modifier.border(1.dp, Ae.c.line).padding(horizontal = 6.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (dot != null) {
            PulseDot(dot, pulse, slow = slow)
            Spacer(Modifier.width(6.dp))
        }
        Text(text.uppercase(), style = AeType.label, color = color)
    }
}

@Composable
fun PulseDot(color: Color, pulse: Boolean, size: Dp = 7.dp, slow: Boolean = false) {
    val still = reducedMotion() || !pulse
    val alpha = if (still) 1f else {
        val t = rememberInfiniteTransition(label = "dot")
        // slow: a calm breath (background work), not the running blink.
        t.animateFloat(1f, if (slow) 0.35f else 0.25f, infiniteRepeatable(tween(if (slow) 1600 else 800), RepeatMode.Reverse), label = "a").value
    }
    Canvas(Modifier.size(size)) { drawRect(color.copy(alpha = alpha)) }
}

/**
 * The running-turn spinner: a six-spoke asterisk that turns and breathes, Claude Code's ✻ in
 * Aetheris blue. Still under reduced motion.
 */
@Composable
fun TurnSpinner(modifier: Modifier = Modifier, size: Dp = 16.dp, color: Color = Ae.c.accentBright) {
    val still = reducedMotion()
    val t = rememberInfiniteTransition(label = "spin")
    val angle = if (still) 0f else t.animateFloat(0f, 360f, infiniteRepeatable(tween(2400, easing = LinearEasing)), label = "r").value
    val breathe = if (still) 1f else t.animateFloat(0.55f, 1f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "b").value
    Canvas(modifier.size(size).rotate(angle).clearAndSetSemantics { }) {
        val c = center
        val r = this.size.minDimension / 2f
        for (i in 0 until 6) {
            val a = (i * 60.0) * PI / 180.0
            val len = if (i % 2 == 0) r else r * breathe
            drawLine(
                color, c, Offset(c.x + (cos(a) * len).toFloat(), c.y + (sin(a) * len).toFloat()),
                strokeWidth = this.size.minDimension * 0.16f, cap = StrokeCap.Square,
            )
        }
    }
}

/** A row with a title, an explanation and a switch; the whole row toggles. */
@Composable
fun SwitchRow(title: String, detail: String?, checked: Boolean, onChange: (Boolean) -> Unit, enabled: Boolean = true) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .clickable(enabled = enabled, role = Role.Switch) { onChange(!checked) }
            .semantics(mergeDescendants = true) {
                toggleableState = ToggleableState(checked)
                stateDescription = if (checked) "On" else "Off"
            }
            .padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = AeType.bodyStrong, color = if (enabled) Ae.c.bone else Ae.c.label)
            if (detail != null) Text(detail, style = AeType.small, color = Ae.c.paper)
        }
        Switch(
            checked, null, enabled = enabled,
            colors = SwitchDefaults.colors(
                checkedThumbColor = Ae.c.ink, checkedTrackColor = Ae.c.accent, checkedBorderColor = Ae.c.accent,
                uncheckedThumbColor = Ae.c.paper, uncheckedTrackColor = Ae.c.ink2, uncheckedBorderColor = Ae.c.lineStrong,
            ),
        )
    }
}

/** A label + value row (settings info). */
@Composable
fun InfoRow(label: String, value: String, modifier: Modifier = Modifier, mono: Boolean = false) {
    Row(modifier.fillMaxWidth().padding(vertical = 10.dp).semantics(mergeDescendants = true) { contentDescription = "$label: $value" }) {
        Text(label, style = AeType.small, color = Ae.c.label, modifier = Modifier.width(112.dp))
        Text(value, style = if (mono) AeType.mono else AeType.small, color = Ae.c.bone, modifier = Modifier.weight(1f))
    }
}

@Composable
fun ConfirmDialog(title: String, text: String, confirm: String, onConfirm: () -> Unit, onDismiss: () -> Unit, danger: Boolean = true) {
    AlertDialog(
        onDismissRequest = onDismiss,
        shape = Square,
        containerColor = Ae.c.ink2,
        modifier = Modifier.border(1.dp, Ae.c.lineStrong),
        title = { Text(title, style = AeType.title(20.sp), color = Ae.c.bone) },
        text = { Text(text, style = AeType.body, color = Ae.c.paper) },
        confirmButton = { TextAction(confirm, { onConfirm(); onDismiss() }, color = if (danger) Ae.c.danger else Ae.c.accentBright) },
        dismissButton = { TextAction("Cancel", onDismiss, color = Ae.c.paper) },
    )
}

/** A one-line notice box: info (paper), warn, or error (danger), always with words. */
@Composable
fun Notice(text: String, modifier: Modifier = Modifier, error: Boolean = false, action: String? = null, onAction: (() -> Unit)? = null) {
    Row(
        modifier.fillMaxWidth().border(1.dp, if (error) Ae.c.danger else Ae.c.line).background(Ae.c.ink2).padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (error) AeIcons.Alert else AeIcons.Info, null, Modifier.size(18.dp), tint = if (error) Ae.c.danger else Ae.c.paper)
        Spacer(Modifier.width(10.dp))
        Text(text, style = AeType.small, color = Ae.c.bone, modifier = Modifier.weight(1f).padding(vertical = 8.dp))
        if (action != null && onAction != null) TextAction(action, onAction)
    }
}
