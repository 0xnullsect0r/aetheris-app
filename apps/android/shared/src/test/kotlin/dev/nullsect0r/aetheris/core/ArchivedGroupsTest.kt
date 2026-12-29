// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.ThreadLists
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ArchivedGroupsTest {
    private fun t(id: String, archive: String? = null) = ThreadInfo(id = id, archived = true, archive = archive)

    @Test
    fun emptyHasNoGroups() = assertTrue(ThreadLists.archivedGroups(emptyList()).isEmpty())

    @Test
    fun noFieldIsOnePlainList() {
        val g = ThreadLists.archivedGroups(listOf(t("a"), t("b")))
        assertEquals(1, g.size)
        assertEquals(null, g[0].title)
        assertEquals(listOf("a", "b"), g[0].threads.map { it.id })
    }

    @Test
    fun doneThenSavedForLater() {
        val g = ThreadLists.archivedGroups(listOf(t("a", "later"), t("b", "done"), t("c", "later"), t("d")))
        assertEquals(listOf("Done", "Saved for later"), g.map { it.title })
        // a missing or unknown value counts as done; order within a group kept
        assertEquals(listOf("b", "d"), g[0].threads.map { it.id })
        assertEquals(listOf("a", "c"), g[1].threads.map { it.id })
    }

    @Test
    fun emptyGroupLeftOut() {
        val g = ThreadLists.archivedGroups(listOf(t("a", "later")))
        assertEquals(listOf("Saved for later"), g.map { it.title })
    }
}
