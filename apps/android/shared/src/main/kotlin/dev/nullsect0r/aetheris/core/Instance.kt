// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import java.net.URI
import java.net.URLDecoder

/** Instance URL rules (pure, unit-tested). */
object InstanceUrl {
    /**
     * What the owner typed → the origin the app talks to, or null when it isn't a usable address.
     * Adds https:// when no scheme is given, keeps an explicit http:// (LAN/Tailscale), drops the
     * path, query, fragment and trailing slash, lowercases the host.
     *   "aetheris.example.com/" → "https://aetheris.example.com"
     *   "http://10.0.0.5:3000/settings" → "http://10.0.0.5:3000"
     */
    fun normalize(input: String): String? {
        var s = input.trim()
        if (s.isEmpty()) return null
        if (s.any { it.isWhitespace() }) return null
        val lower = s.lowercase()
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
            if (lower.contains("://")) return null
            s = "https://$s"
        }
        val uri = runCatching { URI(s) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        val host = uri.host?.lowercase()?.takeIf { it.isNotEmpty() } ?: return null
        if (host.startsWith(".") || host.endsWith(".")) return null
        if (!host.contains('.') && host != "localhost" && !host.startsWith("[")) return null
        val port = if (uri.port == -1 || (scheme == "https" && uri.port == 443) || (scheme == "http" && uri.port == 80)) "" else ":${uri.port}"
        return "$scheme://$host$port"
    }

    /** The host shown in copy ("aetheris.example.com"). */
    fun host(url: String): String = runCatching { URI(url).let { u -> u.host?.let { h -> if (u.port == -1) h else "$h:${u.port}" } } }.getOrNull()
        ?: url.removePrefix("https://").removePrefix("http://")

    /** Plain HTTP: the token would travel unencrypted, so the setup screen warns. */
    fun insecure(url: String) = url.lowercase().startsWith("http://")
}

/** Pairing code input: 8 characters, uppercase letters and digits. */
object PairCode {
    const val LENGTH = 8
    fun clean(s: String): String = s.uppercase().filter { it in 'A'..'Z' || it in '0'..'9' }.take(LENGTH)
    fun valid(s: String) = clean(s).length == LENGTH
}

data class PairLink(val server: String?, val code: String?)

/**
 * aetheris://pair?server=<PUBLIC_URL>&code=<code> (the QR on the website's Settings → Phones).
 * Returns null for anything else. A server that doesn't normalise, or a code that isn't 8
 * characters, comes back null in its field so the setup screen asks for it instead.
 */
object PairLinks {
    fun parse(raw: String): PairLink? {
        val s = raw.trim()
        val prefix = "aetheris://pair"
        if (!s.lowercase().startsWith(prefix)) return null
        val rest = s.substring(prefix.length)
        if (rest.isNotEmpty() && rest[0] != '?' && rest[0] != '/') return null
        val query = rest.substringAfter('?', "").substringBefore('#')
        val params = query.split('&').filter { it.isNotEmpty() }.associate { kv ->
            val k = kv.substringBefore('=')
            val v = kv.substringAfter('=', "")
            dec(k) to dec(v)
        }
        val server = params["server"]?.let { InstanceUrl.normalize(it) }
        val code = params["code"]?.let { PairCode.clean(it) }?.takeIf { it.length == PairCode.LENGTH }
        return PairLink(server, code)
    }

    private fun dec(s: String) = runCatching { URLDecoder.decode(s, "UTF-8") }.getOrDefault(s)
}
