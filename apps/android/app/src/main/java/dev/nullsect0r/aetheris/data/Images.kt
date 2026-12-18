// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.data

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.content.FileProvider
import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.Uploads
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Attachment images: fetched through the Backend (so with the device token, or from the demo),
 * kept on disk by id (attachments never change) and decoded, downsampled, into a memory cache.
 * The demo has its own folder, cleared when it starts and ends; unpairing clears everything.
 */
object Images {
    private lateinit var root: File
    private val mem = object : LruCache<String, ImageBitmap>(48 * 1024) {
        override fun sizeOf(key: String, value: ImageBitmap) = (value.width * value.height * 4 / 1024).coerceAtLeast(1)
    }
    private val fetching = HashMap<String, Mutex>()

    fun init(ctx: Context) {
        root = File(ctx.cacheDir, "attachments")
    }

    private fun dir(): File = File(root, if (Repo.prefs.demo) "demo" else "instance").apply { mkdirs() }
    private fun file(id: String) = File(dir(), id.filter { it.isLetterOrDigit() || it == '_' || it == '-' })

    /** Forget cached images: the demo's ([demo] true) or all of them (unpairing). */
    fun clear(demo: Boolean) {
        mem.evictAll()
        if (!::root.isInitialized) return
        (if (demo) File(root, "demo") else root).deleteRecursively()
    }

    /** Keep an image the app just uploaded, so showing it needs no download. */
    fun put(id: String, bytes: ByteArray) = runCatching { file(id).writeBytes(bytes) }

    /** The original bytes: from the disk cache, else fetched once (concurrent callers wait). */
    suspend fun bytes(a: Attachment): ByteArray = withContext(Dispatchers.IO) {
        val f = file(a.id)
        if (f.exists() && f.length() > 0) return@withContext f.readBytes()
        val lock = synchronized(fetching) { fetching.getOrPut(a.id) { Mutex() } }
        lock.withLock {
            if (f.exists() && f.length() > 0) return@withLock f.readBytes()
            val (b, _) = Repo.api().attachment(a.id)
            runCatching { f.writeBytes(b) }
            b
        }
    }

    /** The image fitted within [maxPx] on its long side. */
    suspend fun bitmap(a: Attachment, maxPx: Int): ImageBitmap {
        val key = "${if (Repo.prefs.demo) "d" else "i"}:${a.id}@$maxPx"
        mem.get(key)?.let { return it }
        val b = bytes(a)
        val bmp = withContext(Dispatchers.Default) { decode(ImageDecoder.createSource(java.nio.ByteBuffer.wrap(b)), maxPx) }
        mem.put(key, bmp)
        return bmp
    }

    /** A local image (picked or shared, before upload) for the composer's thumbnail. */
    suspend fun local(ctx: Context, uri: Uri, maxPx: Int): ImageBitmap {
        val key = "u:$uri@$maxPx"
        mem.get(key)?.let { return it }
        val bmp = withContext(Dispatchers.IO) { decode(ImageDecoder.createSource(ctx.contentResolver, uri), maxPx) }
        mem.put(key, bmp)
        return bmp
    }

    private fun decode(src: ImageDecoder.Source, maxPx: Int): ImageBitmap =
        ImageDecoder.decodeBitmap(src) { d, info, _ ->
            val w = info.size.width
            val h = info.size.height
            val s = maxPx.toFloat() / max(w, h)
            if (s < 1f) d.setTargetSize(max(1, (w * s).roundToInt()), max(1, (h * s).roundToInt()))
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }.asImageBitmap()

    // ------------------------------------------------------------------ upload

    /** A picked or shared image, ready to upload. */
    class Prepared(val bytes: ByteArray, val mime: String, val name: String)

    /**
     * Reads [uri]. Types the backend doesn't take (HEIC, …) are converted to JPEG; anything over
     * 10 MB is downscaled and re-encoded until it fits. Small images go up untouched.
     */
    suspend fun prepare(ctx: Context, uri: Uri, n: Int): Prepared = withContext(Dispatchers.IO) {
        val cr = ctx.contentResolver
        val raw = cr.openInputStream(uri)?.use { it.readBytes() } ?: error("Can't read that image")
        val name = runCatching {
            cr.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        }.getOrNull()
        val mime = Uploads.mime(cr.getType(uri), raw.copyOf(minOf(raw.size, 32)))
        if (mime != null && !Uploads.needsShrink(raw.size.toLong())) {
            return@withContext Prepared(raw, mime, name ?: Uploads.defaultName(mime, n))
        }
        // Convert or shrink: JPEG, long side 4096 → 3072 → 2048 until under the limit.
        var out = raw
        for ((side, q) in listOf(4096 to 90, 3072 to 85, 2048 to 85, 1568 to 80)) {
            val bmp = ImageDecoder.decodeBitmap(ImageDecoder.createSource(java.nio.ByteBuffer.wrap(raw))) { d, info, _ ->
                val s = side.toFloat() / max(info.size.width, info.size.height)
                if (s < 1f) d.setTargetSize(max(1, (info.size.width * s).roundToInt()), max(1, (info.size.height * s).roundToInt()))
                d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
            out = ByteArrayOutputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, q, it); it.toByteArray() }
            bmp.recycle()
            if (!Uploads.needsShrink(out.size.toLong())) break
        }
        val base = (name ?: "image-$n").substringBeforeLast('.')
        Prepared(out, "image/jpeg", "$base.jpg")
    }

    // ------------------------------------------------------------------ save and share

    /** Saves into Pictures/Aetheris (MediaStore; no storage permission on Android 10+). */
    suspend fun save(ctx: Context, a: Attachment): Result<Unit> = runCatching {
        val b = bytes(a)
        withContext(Dispatchers.IO) {
            val cr = ctx.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, a.name)
                put(MediaStore.Images.Media.MIME_TYPE, a.mime)
                put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Aetheris")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = cr.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values) ?: error("No place to save")
            try {
                cr.openOutputStream(uri)?.use { it.write(b) } ?: error("Can't write")
                cr.update(uri, ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }, null, null)
            } catch (e: Exception) {
                cr.delete(uri, null, null)
                throw e
            }
        }
    }

    /** The system share sheet with the image (a cache copy through the FileProvider). */
    suspend fun share(ctx: Context, a: Attachment): Result<Unit> = runCatching {
        val b = bytes(a)
        val f = withContext(Dispatchers.IO) {
            File(ctx.cacheDir, "share").apply { mkdirs() }.let { d -> File(d, Uploads.headerFilename(a.name)).apply { writeBytes(b) } }
        }
        val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f)
        val send = Intent(Intent.ACTION_SEND).setType(a.mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        ctx.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** Opens a document attachment (PDF, text) in another app (a cache copy through the FileProvider). */
    suspend fun open(ctx: Context, a: Attachment): Result<Unit> = runCatching {
        val b = bytes(a)
        val f = withContext(Dispatchers.IO) {
            File(ctx.cacheDir, "share").apply { mkdirs() }.let { d -> File(d, Uploads.headerFilename(a.name)).apply { writeBytes(b) } }
        }
        val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f)
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, a.mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        ctx.startActivity(Intent.createChooser(view, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
