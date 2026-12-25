// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

/**
 * Release rules for the GitHub build's self-updater (Lapboard's docs/spec/updates.md contract, as in Blindspot):
 * which release is newer, which asset is the phone APK, and its expected SHA-256.
 */
object AppUpdate {
    /** vX.Y.Z → X·10000 + Y·100 + Z (what CI gives a tagged build, release.yml); null for anything else
     *  (pre-release suffixes like -rc1 never count). */
    fun versionCode(tag: String): Int? {
        val m = Regex("""^v?(\d+)\.(\d+)\.(\d+)$""").find(tag.trim()) ?: return null
        val (a, b, c) = m.destructured
        if (b.toInt() > 99 || c.toInt() > 99) return null
        return a.toInt() * 10000 + b.toInt() * 100 + c.toInt()
    }

    /** True when [tag] is a newer release than the installed [installed] versionCode. Local builds (versionCode 1)
     *  never offer updates. */
    fun isNewer(tag: String, installed: Int): Boolean {
        if (installed <= 1) return false
        return (versionCode(tag) ?: return false) > installed
    }

    /** The phone APK among a release's assets: `Aetheris-<version>.apk`, else the fixed-name `Aetheris.apk`.
     *  Never the watch app (`…-wear.apk`). */
    fun pickApk(tag: String, names: List<String>): String? {
        val v = tag.trim().removePrefix("v")
        return names.firstOrNull { it == "Aetheris-$v.apk" } ?: names.firstOrNull { it == "Aetheris.apk" }
    }

    /** The hash for [file] in a SHA256SUMS text (`<hex>  <name>` or `<hex> *<name>` per line), lower case. */
    fun sha256For(sums: String, file: String): String? = sums.lineSequence()
        .map { it.trim().split(Regex("""\s+\*?"""), limit = 2) }
        .firstOrNull { it.size == 2 && it[1].trim() == file && it[0].matches(Regex("[0-9a-fA-F]{64}")) }
        ?.get(0)?.lowercase()

    /** Release notes as plain text: no GitHub "Full Changelog" line, markdown marks or headings. */
    fun plainNotes(md: String, max: Int = 600): String = md.lineSequence()
        .filterNot { it.contains("Full Changelog", ignoreCase = true) }
        .map { it.replace(Regex("""\*\*|__|`"""), "").replace(Regex("""^#+\s*"""), "").replace(Regex("""^\s*[-*]\s+"""), "• ") }
        .joinToString("\n").replace(Regex("""\n{3,}"""), "\n\n").trim()
        .let { if (it.length > max) it.take(max - 1).trimEnd() + "…" else it }
}
