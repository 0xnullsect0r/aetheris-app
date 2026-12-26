// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import dev.nullsect0r.aetheris.net.ThreadInfo
import dev.nullsect0r.aetheris.net.ThreadList
import dev.nullsect0r.aetheris.net.ThreadLists
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class FoldersTest {
    // The live shape: "Andrew" holding cei, red-wagon-rentals, soc2-tenancy and the subfolder "Lackner/LGI".
    private val live = """
        {"threads":[
          {"id":"main","kind":"main","title":"Aetheris"},
          {"id":"project:zeta","kind":"project","project":"zeta"},
          {"id":"project:cei","kind":"project","project":"cei","folder":{"id":"andrew","path":["Andrew"],"ids":["andrew"]},"shared_with":["Sam"]},
          {"id":"project:lackner-boot","kind":"project","project":"lackner-boot","folder":{"id":"lackner-lgi","path":["Andrew","Lackner/LGI"],"ids":["andrew","lackner-lgi"]}},
          {"id":"project:red-wagon-rentals","kind":"project","project":"red-wagon-rentals","folder":{"id":"andrew","path":["Andrew"],"ids":["andrew"]}},
          {"id":"project:sixinone-docker","kind":"project","project":"sixinone-docker","folder":{"id":"lackner-lgi","path":["Andrew","Lackner/LGI"],"ids":["andrew","lackner-lgi"]},"archived":true},
          {"id":"project:soc2-tenancy","kind":"project","project":"soc2-tenancy","folder":{"id":"andrew","path":["Andrew"],"ids":["andrew"]}},
          {"id":"project:alpha","kind":"project","project":"alpha"}
        ]}
    """.trimIndent()

    private fun parse(s: String) = Event.json.decodeFromString(ThreadList.serializer(), s).threads

    @Test fun parsesFolderAndSharedWithAndToleratesTheirAbsence() {
        val all = parse(live)
        val cei = all.first { it.project == "cei" }
        assertEquals(FolderRef("andrew", listOf("Andrew"), listOf("andrew")), cei.folder)
        assertEquals(listOf("Sam"), cei.sharedWith)
        val zeta = all.first { it.project == "zeta" }
        assertNull(zeta.folder)
        assertEquals(emptyList<String>(), zeta.sharedWith)
        // an older server's ref: no ids
        val old = parse("""{"threads":[{"id":"p","folder":{"id":"x","path":["A","B"]}}]}""").single()
        assertNull(old.folder!!.ids)
    }

    @Test fun buildsTheLiveTreeWithArchivedLeftOut() {
        val projects = ThreadLists.split(parse(live)).projects
        val tree = Folders.group(projects) { it.folder }
        assertEquals(1, tree.roots.size)
        val andrew = tree.roots[0]
        assertEquals("Andrew", andrew.name)
        assertEquals(listOf("cei", "red-wagon-rentals", "soc2-tenancy"), andrew.items.map { it.project })
        assertEquals(listOf("Lackner/LGI"), andrew.children.map { it.name })
        assertEquals(listOf("lackner-boot"), andrew.children[0].items.map { it.project })
        assertEquals(4, andrew.count)
        // loose agents keep the list order
        assertEquals(listOf("zeta", "alpha"), tree.loose.map { it.project })
    }

    @Test fun foldersSortByNameCaseInsensitivelyAndNestByNameWithoutIds() {
        fun t(id: String, folder: String, vararg path: String) = ThreadInfo(id, folder = FolderRef(id = folder, path = path.toList()))
        val tree = Folders.group(listOf(t("1", "beta", "beta"), t("2", "zed", "Alpha", "Zed"), t("3", "apple", "Alpha", "apple"), t("4", "apple", "Alpha", "apple"))) { it.folder }
        assertEquals(listOf("Alpha", "beta"), tree.roots.map { it.name })
        val alpha = tree.roots[0]
        assertEquals(listOf("apple", "Zed"), alpha.children.map { it.name })
        assertEquals(listOf("3", "4"), alpha.children[0].items.map { it.id })
        assertEquals(3, alpha.count)
        assertEquals("path:Alpha", alpha.id)
    }

    @Test fun chainPrefersIdsAndFallsBackToPaths() {
        assertEquals(listOf("a", "b"), Folders.chain(FolderRef("b", listOf("A", "B"), listOf("a", "b"))))
        assertEquals(listOf("path:A", "b"), Folders.chain(FolderRef("b", listOf("A", "B"))))
        assertEquals(emptyList<String>(), Folders.chain(null))
        assertEquals(emptyList<String>(), Folders.chain(FolderRef("x")))
    }

    @Test fun rowsFlattenHeadersItemsThenSubfoldersThenLoose() {
        val tree = Folders.group(ThreadLists.split(parse(live)).projects) { it.folder }
        val open = Folders.rows(tree, emptySet()) { it.id }
        assertEquals(
            listOf("folder:andrew", "project:cei", "project:red-wagon-rentals", "project:soc2-tenancy", "folder:lackner-lgi", "project:lackner-boot", "project:zeta", "project:alpha"),
            open.map { it.key },
        )
        assertEquals(listOf(0, 1, 1, 1, 1, 2, 0, 0), open.map { it.depth })
        val sub = Folders.rows(tree, setOf("lackner-lgi")) { it.id }
        assertEquals(false, (sub[4] as Folders.Row.Header).open)
        assertEquals("project:zeta", sub[5].key)
        val shut = Folders.rows(tree, setOf("andrew")) { it.id }
        assertEquals(listOf("folder:andrew", "project:zeta", "project:alpha"), shut.map { it.key })
    }

    @Test fun theCurrentThreadsFoldersOpen() {
        val ref = FolderRef("lackner-lgi", listOf("Andrew", "Lackner/LGI"), listOf("andrew", "lackner-lgi"))
        assertEquals(setOf("other"), Folders.opened(setOf("andrew", "lackner-lgi", "other"), ref))
        val same = setOf("other")
        assertSame(same, Folders.opened(same, ref))
        assertTrue(Folders.opened(setOf("andrew"), null).contains("andrew"))
    }
}
