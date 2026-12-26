// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.serialization.Serializable

/**
 * Where an agent sits in the owner's sidebar folders (docs/guests.md, "Sidebar folders"): its folder, and the names
 * and ids from the top folder down to it. On each project thread of `GET threads?shares=1`; absent on older servers.
 */
@Serializable
data class FolderRef(val id: String = "", val path: List<String> = emptyList(), val ids: List<String>? = null)

/**
 * Sidebar folders as a tree, pure (the web's lib/folder-tree.ts): top folders sorted by name (case-insensitive),
 * subfolders nested and sorted the same way, each folder's agents in list order; agents in no folder are `loose`.
 * Only folders with something in them appear. A ref without `ids` (an older server) nests by name.
 */
object Folders {
    data class Branch<T>(val id: String, val name: String, val items: List<T>, val children: List<Branch<T>>) {
        /** Everything inside, its subfolders' too. */
        val count: Int get() = items.size + children.sumOf { it.count }
    }

    data class Tree<T>(val roots: List<Branch<T>>, val loose: List<T>)

    /** One line of the flattened list: a folder's header, or an agent (in a folder at [depth] - 1, or loose at 0). */
    sealed interface Row<T> {
        val key: String
        val depth: Int
        data class Header<T>(val branch: Branch<T>, override val depth: Int, val open: Boolean) : Row<T> {
            override val key get() = "folder:" + branch.id
        }
        data class Item<T>(val item: T, override val depth: Int, override val key: String) : Row<T>
    }

    /** The folder ids that hold [ref], top first: opened when its thread is the current one. */
    fun chain(ref: FolderRef?): List<String> {
        if (ref == null || ref.path.isEmpty()) return emptyList()
        val ids = ref.ids
        if (ids != null && ids.size == ref.path.size) return ids
        return ref.path.indices.map { i -> if (i == ref.path.lastIndex) ref.id else "path:" + ref.path.subList(0, i + 1).joinToString("/") }
    }

    private class Node<T>(val id: String, val name: String) {
        val items = mutableListOf<T>()
        val children = mutableListOf<Node<T>>()
        fun freeze(): Branch<T> = Branch(id, name, items.toList(), sorted(children).map { it.freeze() })
    }

    private fun <T> sorted(l: List<Node<T>>) = l.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })

    fun <T> group(items: List<T>, ref: (T) -> FolderRef?): Tree<T> {
        val roots = mutableListOf<Node<T>>()
        val loose = mutableListOf<T>()
        val nodes = HashMap<String, Node<T>>()
        for (t in items) {
            val f = ref(t)
            if (f == null || f.path.isEmpty()) { loose += t; continue }
            var level = roots
            var node: Node<T>? = null
            chain(f).forEachIndexed { i, id ->
                node = nodes.getOrPut(id) { Node<T>(id, f.path[i]).also { level += it } }
                level = node!!.children
            }
            node!!.items += t
        }
        return Tree(sorted(roots).map { it.freeze() }, loose.toList())
    }

    /**
     * The tree as list rows: each folder's header, then (when open) its agents and then its subfolders, then the loose
     * agents. [collapsed]: folder ids shut. [key]: an agent's stable key (the thread id).
     */
    fun <T> rows(tree: Tree<T>, collapsed: Set<String>, key: (T) -> String): List<Row<T>> {
        val out = mutableListOf<Row<T>>()
        fun walk(b: Branch<T>, depth: Int) {
            val open = b.id !in collapsed
            out += Row.Header(b, depth, open)
            if (!open) return
            b.items.forEach { out += Row.Item(it, depth + 1, key(it)) }
            b.children.forEach { walk(it, depth + 1) }
        }
        tree.roots.forEach { walk(it, 0) }
        tree.loose.forEach { out += Row.Item(it, 0, key(it)) }
        return out
    }

    /** [collapsed] with the folders holding the current thread opened (unchanged when none of them was shut). */
    fun opened(collapsed: Set<String>, current: FolderRef?): Set<String> {
        val ids = chain(current)
        return if (ids.any { it in collapsed }) collapsed - ids.toSet() else collapsed
    }
}
