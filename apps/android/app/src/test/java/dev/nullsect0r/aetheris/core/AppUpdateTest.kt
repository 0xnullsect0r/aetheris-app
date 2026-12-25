// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateTest {
    @Test fun versionCodes() {
        assertEquals(533, AppUpdate.versionCode("v0.5.33"))
        assertEquals(10203, AppUpdate.versionCode("1.2.3"))
        assertNull(AppUpdate.versionCode("v0.6.0-rc1"))
        assertNull(AppUpdate.versionCode("nightly"))
        assertNull(AppUpdate.versionCode("v0.100.0"))      // would collide with 1.0.0
    }

    @Test fun newer() {
        assertTrue(AppUpdate.isNewer("v0.5.34", 533))
        assertFalse(AppUpdate.isNewer("v0.5.33", 533))
        assertFalse(AppUpdate.isNewer("v0.5.32", 533))
        assertFalse("local builds never update", AppUpdate.isNewer("v9.9.9", 1))
        assertFalse(AppUpdate.isNewer("v0.6.0-rc1", 533))
    }

    @Test fun picksThePhoneApkNeverTheWatch() {
        val assets = listOf("Aetheris-0.5.34-wear.apk", "Aetheris-wear.apk", "Aetheris.apk", "Aetheris-0.5.34.apk", "SHA256SUMS")
        assertEquals("Aetheris-0.5.34.apk", AppUpdate.pickApk("v0.5.34", assets))
        assertEquals("Aetheris.apk", AppUpdate.pickApk("v0.5.34", assets - "Aetheris-0.5.34.apk"))
        assertNull(AppUpdate.pickApk("v0.5.34", listOf("Aetheris-0.5.34-wear.apk", "Aetheris-wear.apk")))
    }

    @Test fun checksums() {
        val h = "A".repeat(64)
        val sums = "${"b".repeat(64)}  Aetheris-0.5.34-wear.apk\n$h  Aetheris-0.5.34.apk\n${"c".repeat(64)} *Aetheris.apk\n"
        assertEquals("a".repeat(64), AppUpdate.sha256For(sums, "Aetheris-0.5.34.apk"))
        assertEquals("c".repeat(64), AppUpdate.sha256For(sums, "Aetheris.apk"))
        assertNull(AppUpdate.sha256For(sums, "missing.apk"))
        assertNull(AppUpdate.sha256For("nothex  Aetheris.apk", "Aetheris.apk"))
    }

    @Test fun notes() {
        assertEquals("What's new\n• Direct APK download", AppUpdate.plainNotes("## What's new\n* **Direct** APK download\n\n**Full Changelog**: x...y"))
    }
}
