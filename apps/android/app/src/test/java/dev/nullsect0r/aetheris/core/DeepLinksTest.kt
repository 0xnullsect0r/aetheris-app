// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DeepLinksTest {
    @Test fun threadLinks() {
        assertEquals("main", DeepLinks.thread("aetheris://thread/main"))
        assertEquals("project:lapboard", DeepLinks.thread("aetheris://thread/project:lapboard"))
        assertEquals("project:lapboard", DeepLinks.thread("aetheris://thread/project%3Alapboard"))
        assertEquals("project:slate-rain", DeepLinks.thread("aetheris://thread/project%3Aslate-rain/"))
        assertEquals("project:inis-online", DeepLinks.thread("aetheris://thread?id=project%3Ainis-online"))
        assertEquals("project:lapboard", DeepLinks.thread("aetheris://open?thread=project:lapboard"))   // the watch's
    }

    @Test fun notThreadLinks() {
        assertNull(DeepLinks.thread("aetheris://pair?server=https://x&code=ABCD2345"))
        assertNull(DeepLinks.thread("aetheris://thread/"))
        assertNull(DeepLinks.thread("aetheris://thread/../settings"))
        assertNull(DeepLinks.thread("aetheris://thread/javascript:alert(1)"))
        assertNull(DeepLinks.thread("https://aetheris.example/thread/main"))
        assertNull(DeepLinks.thread(null))
    }
}
