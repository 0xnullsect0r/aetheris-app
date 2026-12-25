// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.update

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.content.IntentCompat
import dev.nullsect0r.aetheris.BuildConfig
import dev.nullsect0r.aetheris.core.AppUpdate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/**
 * The GitHub APK's self-updater (GitHub flavour only: the Play build updates through Play and doesn't hold
 * REQUEST_INSTALL_PACKAGES). Asks the latest GitHub release whether it is newer than this build (versionCode
 * vX.Y.Z → X·10000+Y·100+Z; local builds never), streams its phone APK straight into a PackageInstaller session
 * while hashing it, refuses it unless the SHA-256 matches the release's SHA256SUMS, then commits; Android shows
 * its install prompt and itself refuses an APK signed with another key.
 */
object Updater {
    /** The latest GitHub release (BuildConfig.UPDATE_FEED; only a test build points it elsewhere). */
    private val LATEST = BuildConfig.UPDATE_FEED
    private const val TAG = "Updater"

    data class Release(val tag: String, val notes: String, val apkUrl: String, val apkName: String, val size: Long, val sumsUrl: String?) {
        val version: String get() = tag.removePrefix("v")
    }

    sealed interface State {
        data object Idle : State
        data object Checking : State
        data object UpToDate : State
        data class Available(val release: Release) : State
        data class Downloading(val release: Release, val fraction: Float) : State
        data class Installing(val release: Release) : State
        data class Failed(val message: String, val release: Release? = null) : State
    }

    private val _state = MutableStateFlow<State>(State.Idle)
    val state: StateFlow<State> = _state

    /** The release found by the last check that is newer than this build (kept after "Later", for Settings). */
    private val _available = MutableStateFlow<Release?>(null)
    val available: StateFlow<Release?> = _available

    /** Set once the launch check has run in this process. */
    @Volatile var launchChecked = false

    private val http by lazy {
        OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build()
    }

    private fun get(url: String, json: Boolean = false) = Request.Builder().url(url)
        .header("User-Agent", "Aetheris-Android/${BuildConfig.VERSION_NAME}")
        .apply { if (json) header("Accept", "application/vnd.github+json") }
        .build()

    /** Closes the dialog ("Later"); Settings → About still shows "Update available". */
    fun dismiss() {
        val s = _state.value
        if (s is State.Available || s is State.Failed || s is State.UpToDate) _state.value = State.Idle
    }

    /** Shows the found update again (from Settings → About). */
    fun reopen() {
        _available.value?.let { if (_state.value is State.Idle) _state.value = State.Available(it) }
    }

    /** Looks for a newer release. [quiet] (the launch check): no dialog unless there is one, nothing on errors. */
    suspend fun check(ctx: Context, quiet: Boolean = false) {
        val s = _state.value
        if (s is State.Downloading || s is State.Installing || s is State.Checking) return
        _state.value = State.Checking
        _state.value = try {
            val r = latest()
            val newer = r != null && AppUpdate.isNewer(r.tag, BuildConfig.VERSION_CODE)
            _available.value = if (newer) r else null
            when {
                newer -> State.Available(r!!)
                quiet -> State.Idle
                else -> State.UpToDate
            }
        } catch (e: Exception) {
            Log.w(TAG, "update check failed", e)
            if (quiet) State.Idle else State.Failed("Couldn't check for updates: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    private suspend fun latest(): Release? = withContext(Dispatchers.IO) {
        http.newCall(get(LATEST, json = true)).execute().use { resp ->
            if (!resp.isSuccessful) throw IOException("GitHub answered ${resp.code}")
            val j = JSONObject(resp.body!!.string())
            val tag = j.optString("tag_name")
            val assets = j.optJSONArray("assets")
            val byName = buildMap {
                for (i in 0 until (assets?.length() ?: 0)) {
                    val a = assets!!.getJSONObject(i)
                    put(a.getString("name"), a)
                }
            }
            val apk = AppUpdate.pickApk(tag, byName.keys.toList()) ?: return@withContext null
            val a = byName.getValue(apk)
            Release(
                tag = tag,
                notes = AppUpdate.plainNotes(j.optString("body")),
                apkUrl = a.getString("browser_download_url"),
                apkName = apk,
                size = a.optLong("size"),
                sumsUrl = byName["SHA256SUMS"]?.getString("browser_download_url"),
            )
        }
    }

    /** True when Android lets this app install packages; otherwise the owner allows it once in system settings. */
    fun canInstall(ctx: Context): Boolean = ctx.packageManager.canRequestPackageInstalls()

    fun openInstallPermission(ctx: Context) {
        ctx.startActivity(
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    /** Downloads the release into an install session and commits it. Runs to the end even if the screen changes. */
    suspend fun install(ctx: Context, r: Release) {
        val app = ctx.applicationContext
        _state.value = State.Downloading(r, 0f)
        val installer = app.packageManager.packageInstaller
        var sessionId = -1
        try {
            // The expected hash first: without it, nothing is installed.
            val want = withContext(Dispatchers.IO) {
                val url = r.sumsUrl ?: throw IOException("The release has no SHA256SUMS, so the download can't be checked")
                http.newCall(get(url)).execute().use {
                    if (!it.isSuccessful) throw IOException("Couldn't get the release's checksums (${it.code})")
                    AppUpdate.sha256For(it.body!!.string(), r.apkName)
                } ?: throw IOException("The release's SHA256SUMS doesn't list ${r.apkName}")
            }
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(app.packageName)
                if (r.size > 0) setSize(r.size)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
            sessionId = installer.createSession(params)
            val got = withContext(Dispatchers.IO) {
                installer.openSession(sessionId).use { session ->
                    val md = MessageDigest.getInstance("SHA-256")
                    http.newCall(get(r.apkUrl)).execute().use { resp ->
                        if (!resp.isSuccessful) throw IOException("The download failed (${resp.code})")
                        val body = resp.body!!
                        val total = body.contentLength().takeIf { it > 0 } ?: r.size
                        session.openWrite(r.apkName, 0, if (total > 0) total else -1).use { out ->
                            val buf = ByteArray(256 * 1024)
                            var done = 0L
                            var lastShown = 0f
                            body.byteStream().use { inp ->
                                while (true) {
                                    val n = inp.read(buf)
                                    if (n < 0) break
                                    out.write(buf, 0, n)
                                    md.update(buf, 0, n)
                                    done += n
                                    if (total > 0) {
                                        val f = done.toFloat() / total
                                        if (f - lastShown >= 0.01f) {
                                            lastShown = f
                                            _state.value = State.Downloading(r, f)
                                        }
                                    }
                                }
                            }
                            session.fsync(out)
                        }
                    }
                    val hex = md.digest().joinToString("") { "%02x".format(it) }
                    if (hex != want) throw IOException("The download doesn't match the release's checksum, so it wasn't installed")
                    _state.value = State.Installing(r)
                    val pi = PendingIntent.getBroadcast(
                        app, sessionId,
                        Intent(app, UpdateInstallReceiver::class.java).setPackage(app.packageName).putExtra(EXTRA_TAG, r.tag),
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
                    )
                    session.commit(pi.intentSender)
                    hex
                }
            }
            Log.i(TAG, "committed ${r.tag} sha256=$got")
            pending = r
        } catch (e: Exception) {
            Log.w(TAG, "update failed", e)
            if (sessionId >= 0) runCatching { installer.abandonSession(sessionId) }
            _state.value = State.Failed(e.message ?: e.javaClass.simpleName, r)
        }
    }

    @Volatile private var pending: Release? = null
    internal const val EXTRA_TAG = "tag"

    internal fun onInstallStatus(ctx: Context, intent: Intent) {
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            // Android's own "Do you want to update this app?" prompt.
            PackageInstaller.STATUS_PENDING_USER_ACTION ->
                IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)?.let {
                    ctx.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
            PackageInstaller.STATUS_SUCCESS -> _state.value = State.Idle // the app is replaced; rarely seen
            else -> {
                val msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
                val text = when (status) {
                    PackageInstaller.STATUS_FAILURE_ABORTED -> "The update was cancelled."
                    PackageInstaller.STATUS_FAILURE_CONFLICT, PackageInstaller.STATUS_FAILURE_INCOMPATIBLE ->
                        "Android refused the update: it is signed differently from the installed app (a Play or self-built copy). Uninstall this one first to switch." + (msg?.let { " ($it)" } ?: "")
                    PackageInstaller.STATUS_FAILURE_STORAGE -> "Not enough storage for the update."
                    else -> "The update couldn't be installed" + (msg?.let { ": $it" } ?: ".")
                }
                _state.value = State.Failed(text, pending)
            }
        }
    }
}

/** Receives the PackageInstaller result of a self-update. */
class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = Updater.onInstallStatus(context, intent)
}
