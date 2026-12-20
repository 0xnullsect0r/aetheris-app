// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import java.net.URLDecoder

/**
 * Links that open a thread (docs/protocol.md, "Deep links"): `aetheris://thread/<id>` (the eDEX-DE launcher hands
 * off a conversation started in its search bar), and the older `aetheris://open?thread=<id>` (the watch's "Open on
 * phone"). `<id>` is a thread id, `main` or `project:<name>`, raw or URL-encoded (`project%3Alapboard`).
 */
object DeepLinks {
    private val ID = Regex("""^(main|project:[A-Za-z0-9][A-Za-z0-9._\- ]{0,119})$""")

    /** The thread a link opens, or null when it isn't a thread link (or the id isn't a thread id). */
    fun thread(link: String?): String? {
        if (link.isNullOrBlank()) return null
        val m = Regex("""^aetheris://([a-z]+)(/[^?#]*)?(\?[^#]*)?""", RegexOption.IGNORE_CASE).find(link.trim()) ?: return null
        val host = m.groupValues[1].lowercase()
        val raw = when (host) {
            "thread" -> m.groupValues[2].removePrefix("/").ifEmpty { query(m.groupValues[3], "id") ?: "" }
            "open" -> query(m.groupValues[3], "thread") ?: ""
            else -> return null
        }
        val id = runCatching { URLDecoder.decode(raw.replace("+", "%2B"), "UTF-8") }.getOrDefault(raw).trim().trimEnd('/')
        return id.takeIf { ID.matches(it) }
    }

    private fun query(q: String, key: String): String? =
        q.removePrefix("?").split('&').firstNotNullOfOrNull { p -> p.split('=', limit = 2).takeIf { it[0] == key }?.getOrNull(1) }
}
