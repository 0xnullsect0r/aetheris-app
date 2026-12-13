// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri

/** Web pages and store links the app opens. Strings only, so they unit-test without Android. */
object StoreLinks {
    const val PACKAGE = "dev.nullsect0r.aetheris"
    const val SOURCE = "https://github.com/0xnullsect0r/aetheris-app"
    const val LICENSE = "https://www.gnu.org/licenses/agpl-3.0.html"

    /** Google Play listing: the Play Store app first, the website if it isn't installed. */
    fun playListing(pkg: String = PACKAGE): List<String> = listOf(
        "market://details?id=$pkg",
        "https://play.google.com/store/apps/details?id=$pkg",
    )

    fun releases() = "$SOURCE/releases"

    /** Pages on the owner's instance. */
    fun privacy(instance: String) = instance.trim().trimEnd('/') + "/privacy"
    fun devices(instance: String) = instance.trim().trimEnd('/') + "/settings"

    /** Opens the first of [uris] something on the phone can handle; false when none can. */
    fun open(ctx: Context, uris: List<String>): Boolean {
        for (u in uris) {
            try {
                ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return true
            } catch (_: ActivityNotFoundException) {
                // try the next one
            }
        }
        return false
    }

    fun open(ctx: Context, uri: String) = open(ctx, listOf(uri))
}
