// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.annotation.DrawableRes
import dev.nullsect0r.aetheris.R

/**
 * The launcher icon (Settings → App icon). Each choice is an <activity-alias> of MainActivity
 * with its own icon; exactly one is enabled. MainActivity itself has no launcher entry, so
 * notifications and the pairing link (which name it directly) open whichever alias is on.
 */
enum class AppIcon(
    val alias: String,
    val title: String,
    val detail: String,
    @param:DrawableRes val foreground: Int,
    val background: Long,
) {
    DEFAULT("LauncherDefault", "Aetheris", "The mark in Aetheris blue on ink.", R.drawable.ic_launcher_foreground, 0xFF070907),
    LINE("LauncherLine", "Line", "Bare white outlines, no background, sized like Arcticons: for launchers with an icon pack (Lawnchair, Nova…). Pixel Launcher puts it on a white disc; use Aetheris there.", R.drawable.ic_launcher_line_legacy, 0x00000000);

    /** The alias's full class name ("dev.nullsect0r.aetheris.LauncherLine"). */
    fun className(pkg: String) = "$pkg.$alias"

    companion object {
        fun parse(name: String?): AppIcon = entries.firstOrNull { it.name == name } ?: DEFAULT
    }
}

object AppIcons {
    /**
     * The component changes that switch to [choice], in order: the chosen alias is enabled first
     * and the others disabled after, so the app never has zero launcher entries, even if it is
     * stopped half way. Pure, unit-tested.
     */
    fun plan(choice: AppIcon): List<Pair<AppIcon, Boolean>> =
        listOf(choice to true) + AppIcon.entries.filter { it != choice }.map { it to false }

    private fun apply(ctx: Context, choice: AppIcon) {
        val pm = ctx.packageManager
        for ((icon, on) in plan(choice)) {
            val cn = ComponentName(ctx.packageName, icon.className(ctx.packageName))
            val want = if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
            if (pm.getComponentEnabledSetting(cn) != want) {
                pm.setComponentEnabledSetting(cn, want, PackageManager.DONT_KILL_APP)
            }
        }
    }

    /**
     * Remember the launcher icon. It is switched when the app next goes to the background
     * ([reconcile] from AetherisApp): Android closes a task whose launcher alias gets disabled,
     * so switching while the app is open would close it under the owner's finger.
     */
    fun set(ctx: Context, choice: AppIcon) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, choice.name).commit()
    }

    fun current(ctx: Context): AppIcon = AppIcon.parse(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null))

    /**
     * In the background: make the components match the saved choice (also repairs a switch
     * interrupted half way). Kept apart from the "aetheris" prefs so unpairing doesn't reset it.
     */
    fun reconcile(ctx: Context) = runCatching { apply(ctx, current(ctx)) }

    private const val PREFS = "aetheris-icon"
    private const val KEY = "appIcon"
}
