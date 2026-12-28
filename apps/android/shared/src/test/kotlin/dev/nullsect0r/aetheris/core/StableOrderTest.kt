// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
package dev.nullsect0r.aetheris.core

import org.junit.Assert.assertEquals
import org.junit.Test

class StableOrderTest {
    private fun keep(live: List<String>, frozen: List<String>?) = StableOrder.keep(live, { it }, frozen)

    @Test fun liveOrderWhenNotFrozen() = assertEquals(listOf("b", "a"), keep(listOf("b", "a"), null))

    @Test fun aStatusTickDoesNotReorderAScrolledList() =
        assertEquals(listOf("a", "b", "c"), keep(listOf("c", "a", "b"), listOf("a", "b", "c")))

    @Test fun goneRowsDropAndNewRowsFollowTheirLivePredecessor() {
        assertEquals(listOf("a", "c", "x"), keep(listOf("c", "x", "a"), listOf("a", "b", "c")))
        assertEquals(listOf("n", "a", "b"), keep(listOf("n", "b", "a"), listOf("a", "b")))
    }
}
