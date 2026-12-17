// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Test

class SystemEventsTest {
    @Test fun previewPicksTheEventNotTheInstruction() {
        val t = "(system: worker events.) Check these:\n- Project that says DONE: verify it (repo, live site, CI) before believing it.\n- the connected-riding thread's agent sent a MILESTONE: findings so far"
        assertEquals("the connected-riding thread's agent sent a MILESTONE: findings so far", SystemEvents.preview(t))
        assertEquals("AriPC is back, but copying failed", SystemEvents.preview("(system: x)\n- AriPC is back, but copying failed"))
        assertEquals("Quiet period ended.", SystemEvents.preview("(system: note) Quiet period ended."))
        assertEquals("xxxxxxxxx…", SystemEvents.preview("x".repeat(200), 10))
    }

    @Test fun groupFoldsConsecutiveRepeats() {
        data class I(val text: String?, val ts: Double)
        val r = SystemEvents.group(listOf(I("a", 1.0), I("a", 2.0), I("a ", 3.0), I(null, 4.0), I("a", 5.0)), { it.text }, { it.ts })
        assertEquals(listOf(3.0 to 3, 4.0 to 1, 5.0 to 1), r.map { it.first.ts to (it.second?.count ?: 1) })
        assertEquals(1.0, r[0].second!!.firstTs, 0.0)
    }

    @Test fun listPreview() {
        assertEquals("Worker events · AriPC is back", SystemEvents.listPreview("(system: host events) Seen:\n- AriPC is back"))
        assertEquals("Tests pass", SystemEvents.listPreview("Tests pass"))
        assertEquals(null, SystemEvents.listPreview(null))
    }

    @Test fun stamp() {
        val clock = { t: Double -> if (t < 100) "18:10" else "18:42" }
        assertEquals("18:10", SystemEvents.stamp(1.0, null, clock))
        assertEquals("×3 · 18:10", SystemEvents.stamp(2.0, SystemEvents.Repeated(3, 1.0), clock))
        assertEquals("×3 · 18:10–18:42", SystemEvents.stamp(200.0, SystemEvents.Repeated(3, 1.0), clock))
    }
}
