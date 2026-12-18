// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull

/** An image attached to a message or tool result (docs/protocol.md "Images"). */
@Serializable
data class Attachment(
    val id: String,
    val name: String = "image",
    val mime: String = "image/png",
    val size: Long = 0,
    val width: Int? = null,
    val height: Int? = null,
) {
    /** An image (thumbnail, viewer); else a document (PDF, text), shown by name. */
    val isImage: Boolean get() = mime.startsWith("image/")

    /** "PDF" or "TXT" for a document's badge. */
    val docKind: String get() = if (mime == "application/pdf") "PDF" else "TXT"

    /** width / height when both are known and sane. */
    val aspect: Float? get() = if (width != null && height != null && width > 0 && height > 0) width.toFloat() / height else null

    companion object {
        /** An attachment object from event data; null for anything that isn't one (bare ids, junk). */
        fun from(o: JsonObject): Attachment? {
            val id = (o["id"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() } ?: return null
            fun s(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull
            fun i(k: String) = (o[k] as? JsonPrimitive)?.intOrNull
            return Attachment(
                id = id,
                name = s("name") ?: "image",
                mime = s("mime") ?: "image/png",
                size = (o["size"] as? JsonPrimitive)?.longOrNull ?: 0,
                width = i("width"),
                height = i("height"),
            )
        }
    }
}

/** data.attachments of an event as attachment objects (any role; tool results too). */
fun Event.attachments(): List<Attachment> =
    (data["attachments"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let(Attachment::from) } ?: emptyList()

/** Upload rules for images the owner sends. Pure, unit-tested. */
object Uploads {
    const val MAX_BYTES = 10L * 1024 * 1024
    const val MAX_PER_MESSAGE = 8
    val TYPES = setOf("image/png", "image/jpeg", "image/webp", "image/gif")

    /** The type to send: the resolver's when it's one the backend takes, else sniffed from the bytes. */
    fun mime(declared: String?, head: ByteArray): String? =
        declared?.lowercase()?.takeIf { it in TYPES } ?: ImageInfo.sniff(head)

    /** Over the backend's limit: re-encode before upload. */
    fun needsShrink(size: Long) = size > MAX_BYTES

    /**
     * X-Filename must be a plain header value: ASCII letters, digits and `._-` kept, anything else
     * (spaces, accents, slashes, control characters) becomes `_`; at most 100 characters; never empty.
     */
    fun headerFilename(name: String?): String {
        val base = (name ?: "").substringAfterLast('/').substringAfterLast('\\')
        val clean = base.map { c -> if (c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9' || c in "._-") c else '_' }
            .joinToString("").trim('_').take(100)
        return clean.ifEmpty { "image" }
    }

    /** A filename for a picked image with no name of its own. */
    fun defaultName(mime: String, n: Int = 1) = "image-$n." + when (mime) {
        "image/jpeg" -> "jpg"; "image/webp" -> "webp"; "image/gif" -> "gif"; else -> "png"
    }
}

/** Image type and size from the first bytes of a file (PNG, GIF, JPEG, WebP), without decoding it. */
object ImageInfo {
    fun sniff(b: ByteArray): String? = when {
        b.size >= 8 && b[0] == 0x89.toByte() && b[1] == 'P'.code.toByte() && b[2] == 'N'.code.toByte() && b[3] == 'G'.code.toByte() -> "image/png"
        b.size >= 3 && b[0] == 0xFF.toByte() && b[1] == 0xD8.toByte() && b[2] == 0xFF.toByte() -> "image/jpeg"
        b.size >= 6 && String(b, 0, 6, Charsets.US_ASCII).let { it == "GIF87a" || it == "GIF89a" } -> "image/gif"
        b.size >= 12 && String(b, 0, 4, Charsets.US_ASCII) == "RIFF" && String(b, 8, 4, Charsets.US_ASCII) == "WEBP" -> "image/webp"
        else -> null
    }

    private fun u8(b: ByteArray, i: Int) = b[i].toInt() and 0xFF
    private fun be16(b: ByteArray, i: Int) = (u8(b, i) shl 8) or u8(b, i + 1)
    private fun le16(b: ByteArray, i: Int) = u8(b, i) or (u8(b, i + 1) shl 8)
    private fun be32(b: ByteArray, i: Int) = (u8(b, i) shl 24) or (u8(b, i + 1) shl 16) or (u8(b, i + 2) shl 8) or u8(b, i + 3)

    /** (width, height), or null when the header can't be read. */
    fun size(b: ByteArray): Pair<Int, Int>? = runCatching {
        when (sniff(b)) {
            "image/png" -> if (b.size >= 24) be32(b, 16) to be32(b, 20) else null
            "image/gif" -> if (b.size >= 10) le16(b, 6) to le16(b, 8) else null
            "image/jpeg" -> jpeg(b)
            "image/webp" -> webp(b)
            else -> null
        }
    }.getOrNull()

    private fun jpeg(b: ByteArray): Pair<Int, Int>? {
        var i = 2
        while (i + 9 < b.size) {
            if (u8(b, i) != 0xFF) { i++; continue }
            val marker = u8(b, i + 1)
            if (marker == 0xD8 || marker == 0x01 || marker in 0xD0..0xD7) { i += 2; continue }
            val len = be16(b, i + 2)
            // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
            if (marker in 0xC0..0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC) {
                return be16(b, i + 7) to be16(b, i + 5)
            }
            i += 2 + len
        }
        return null
    }

    private fun webp(b: ByteArray): Pair<Int, Int>? {
        if (b.size < 30) return null
        return when (String(b, 12, 4, Charsets.US_ASCII)) {
            "VP8X" -> (1 + (u8(b, 24) or (u8(b, 25) shl 8) or (u8(b, 26) shl 16))) to (1 + (u8(b, 27) or (u8(b, 28) shl 8) or (u8(b, 29) shl 16)))
            "VP8 " -> (le16(b, 26) and 0x3FFF) to (le16(b, 28) and 0x3FFF)
            "VP8L" -> {
                val bits = u8(b, 21) or (u8(b, 22) shl 8) or (u8(b, 23) shl 16) or (u8(b, 24) shl 24)
                (1 + (bits and 0x3FFF)) to (1 + ((bits shr 14) and 0x3FFF))
            }
            else -> null
        }
    }
}
