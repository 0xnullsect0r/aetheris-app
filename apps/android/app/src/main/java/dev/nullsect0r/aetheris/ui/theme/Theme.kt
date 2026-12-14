// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.theme

import android.provider.Settings
import androidx.compose.foundation.shape.CornerBasedShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.nullsect0r.aetheris.R

/**
 * The shared design system's tokens (aricummings.com design-system/shared/MASTER.md), Aetheris's
 * accent pair. Dark only; one loud colour (accent) for actions, focus and the running indicator.
 */
@Immutable
data class AeColors(
    val ink: Color = Color(0xFF070907),
    val ink2: Color = Color(0xFF0D100D),
    val ink3: Color = Color(0xFF151914),
    val bone: Color = Color(0xFFE2DAC2),
    val paper: Color = Color(0xFFB2AC94),
    val label: Color = Color(0xFF8C8972),
    /** Large text only (≥ 24 sp, or 18.7 sp bold). */
    val muted: Color = Color(0xFF7A7864),
    val line: Color = Color(0xFF262A22),
    val lineStrong: Color = Color(0xFF5F6357),
    val edge: Color = Color(0xFFE2DAC2),
    val accent: Color = Color(0xFF4AA8F5),
    val accentBright: Color = Color(0xFF8DCBFA),
    val danger: Color = Color(0xFFE5705C),
    val ok: Color = Color(0xFF6FBF73),
    /** The usage budget's middle levels (green ok · yellow warn · orange caution · red danger). */
    val warn: Color = Color(0xFFE0C25C),
    val caution: Color = Color(0xFFE8964E),
    val scrim: Color = Color(0xD1070907),
)

val PlexSans = FontFamily(
    Font(R.font.plex_sans_regular, FontWeight.Normal),
    Font(R.font.plex_sans_bold, FontWeight.Bold),
)

val PlexMono = FontFamily(
    Font(R.font.plex_mono_regular, FontWeight.Normal),
    Font(R.font.plex_mono_bold, FontWeight.Bold),
)

/** Type roles: Plex Sans for text, Plex Mono for names, labels, numbers and tool output. All in sp. */
object AeType {
    fun title(size: TextUnit = 22.sp) = TextStyle(fontFamily = PlexMono, fontWeight = FontWeight.Bold, fontSize = size, lineHeight = size * 1.15f, letterSpacing = (-0.01).em)
    val body = TextStyle(fontFamily = PlexSans, fontSize = 16.sp, lineHeight = 25.sp)
    val bodyStrong = body.copy(fontWeight = FontWeight.Bold)
    val small = TextStyle(fontFamily = PlexSans, fontSize = 14.sp, lineHeight = 20.sp)
    val smallStrong = small.copy(fontWeight = FontWeight.Bold)
    /** Uppercase mono labels, tracked: section labels and chips. */
    val label = TextStyle(fontFamily = PlexMono, fontSize = 12.sp, lineHeight = 16.sp, letterSpacing = 0.08.em)
    val labelBold = label.copy(fontWeight = FontWeight.Bold)
    val mono = TextStyle(fontFamily = PlexMono, fontSize = 13.sp, lineHeight = 19.sp)
    val monoSmall = TextStyle(fontFamily = PlexMono, fontSize = 12.sp, lineHeight = 17.sp)
    val name = TextStyle(fontFamily = PlexMono, fontWeight = FontWeight.Bold, fontSize = 16.sp, lineHeight = 22.sp)
    val control = TextStyle(fontFamily = PlexMono, fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 18.sp, letterSpacing = 0.02.em)
}

/** A usage level's colour (core/Usage.kt levels). */
fun AeColors.level(level: String?): Color = when (dev.nullsect0r.aetheris.core.Usage.level(level)) {
    "yellow" -> warn
    "orange" -> caution
    "red" -> danger
    else -> ok
}

val LocalAe = staticCompositionLocalOf { AeColors() }

/** Shorthand: `Ae.c.accent`. */
object Ae {
    val c: AeColors @Composable get() = LocalAe.current
}

/** Square corners everywhere (MASTER.md: 0 radius). */
val Square: CornerBasedShape = RoundedCornerShape(0.dp)

/** True when the phone's animations are off (Settings → Accessibility → Remove animations). */
@Composable
fun reducedMotion(): Boolean {
    val ctx = LocalContext.current
    return remember {
        runCatching { Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) }.getOrDefault(1f) == 0f
    }
}

@Composable
fun AetherisTheme(content: @Composable () -> Unit) {
    val c = AeColors()
    val scheme = darkColorScheme(
        primary = c.accent, onPrimary = c.ink, primaryContainer = c.ink3, onPrimaryContainer = c.bone,
        secondary = c.accentBright, onSecondary = c.ink, secondaryContainer = c.ink3, onSecondaryContainer = c.bone,
        tertiary = c.accentBright, onTertiary = c.ink,
        background = c.ink, onBackground = c.bone, surface = c.ink, onSurface = c.bone,
        surfaceVariant = c.ink2, onSurfaceVariant = c.paper, outline = c.lineStrong, outlineVariant = c.line,
        error = c.danger, onError = c.ink, surfaceTint = Color.Transparent,
        surfaceContainerLowest = c.ink, surfaceContainerLow = c.ink2, surfaceContainer = c.ink2,
        surfaceContainerHigh = c.ink2, surfaceContainerHighest = c.ink3, inverseSurface = c.bone, inverseOnSurface = c.ink,
        scrim = c.scrim,
    )
    val type = Typography(
        bodyLarge = AeType.body, bodyMedium = AeType.small, bodySmall = AeType.small.copy(fontSize = 13.sp),
        titleLarge = AeType.title(22.sp), titleMedium = AeType.name, titleSmall = AeType.smallStrong,
        labelLarge = AeType.control, labelMedium = AeType.label, labelSmall = AeType.label,
        headlineSmall = AeType.title(24.sp), headlineMedium = AeType.title(28.sp), headlineLarge = AeType.title(32.sp),
    )
    val shapes = Shapes(extraSmall = Square, small = Square, medium = Square, large = Square, extraLarge = Square)
    CompositionLocalProvider(LocalAe provides c) {
        MaterialTheme(colorScheme = scheme, typography = type, shapes = shapes, content = content)
    }
}
