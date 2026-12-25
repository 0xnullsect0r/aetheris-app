// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.notify

import android.content.Context
import android.content.pm.PackageManager
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.unifiedpush.android.connector.UnifiedPush

/** Push state for Settings: the distributor in use (package), whether it's registered, and why not. */
data class PushState(val distributor: String? = null, val registered: Boolean = false, val error: String? = null, val busy: Boolean = false)

/** UnifiedPush registration with the instance (docs/push.md). */
object Push {
    private const val INSTANCE = "default"
    val state = MutableStateFlow(PushState())

    /** Installed UnifiedPush distributors (package names), excluding ourselves. */
    fun distributors(ctx: Context): List<String> = UnifiedPush.getDistributors(ctx).filter { it != ctx.packageName }

    fun label(ctx: Context, pkg: String?): String = pkg?.let {
        runCatching {
            val pm = ctx.packageManager
            val info = if (android.os.Build.VERSION.SDK_INT >= 33) pm.getApplicationInfo(it, PackageManager.ApplicationInfoFlags.of(0))
                else @Suppress("DEPRECATION") pm.getApplicationInfo(it, 0)
            pm.getApplicationLabel(info).toString()
        }.getOrDefault(it)
    } ?: "Off"

    fun refresh(ctx: Context) {
        val prefs = Repo.prefs
        state.value = state.value.copy(
            distributor = UnifiedPush.getAckDistributor(ctx) ?: UnifiedPush.getSavedDistributor(ctx),
            registered = prefs.pushEndpoint.isNotEmpty(),
            error = prefs.pushError.ifEmpty { null },
        )
    }

    val on: Boolean get() = Repo.prefs.pushEndpoint.isNotEmpty()

    /** Use [pkg] and register; the endpoint arrives in AetherisPushService.onNewEndpoint. */
    fun enable(ctx: Context, pkg: String) {
        state.value = state.value.copy(busy = true, error = null)
        Repo.prefs.pushError = ""
        Repo.scope.launch {
            // The instance's VAPID key, for distributors that want one (ntfy doesn't need it).
            val vapid = runCatching { withContext(Dispatchers.IO) { Repo.api().let { (it as? Api)?.pushInfo()?.vapidPublicKey } } }.getOrNull()
            withContext(Dispatchers.Main) {
                UnifiedPush.saveDistributor(ctx, pkg)
                runCatching { UnifiedPush.register(ctx, INSTANCE, "Aetheris", vapid) }
                    .recoverCatching { UnifiedPush.register(ctx, INSTANCE, "Aetheris", null) }
                    .onFailure { onFailed(ctx, it.message ?: "Registration failed") }
            }
        }
    }

    /** Push off: tell the instance, unregister from the distributor. */
    fun disable(ctx: Context) {
        state.value = state.value.copy(busy = true)
        Repo.scope.launch(Dispatchers.IO) {
            runCatching { (Repo.api() as? Api)?.deletePush() }
            withContext(Dispatchers.Main) {
                runCatching { UnifiedPush.unregister(ctx, INSTANCE) }
                runCatching { UnifiedPush.removeDistributor(ctx) }
            }
            Repo.prefs.pushEndpoint = ""
            Repo.prefs.pushError = ""
            state.value = PushState()
        }
    }

    fun onEndpoint(ctx: Context, url: String, p256dh: String?, auth: String?) {
        Repo.scope.launch(Dispatchers.IO) {
            val api = Repo.api() as? Api
            val err = when {
                api == null || !Repo.prefs.paired -> "Not paired with an instance"
                p256dh == null || auth == null -> "The distributor gave no WebPush keys"
                else -> runCatching { api.putPush(url, p256dh, auth) }.exceptionOrNull()?.let { Repo.describe(it) }
            }
            Repo.prefs.pushEndpoint = if (err == null) url else ""
            Repo.prefs.pushError = err ?: ""
            state.value = state.value.copy(busy = false)
            refresh(ctx)
        }
    }

    fun onFailed(ctx: Context, reason: String) {
        Repo.prefs.pushEndpoint = ""
        Repo.prefs.pushError = when (reason) {
            "NETWORK" -> "The distributor couldn't reach its server"
            "VAPID_REQUIRED" -> "The distributor needs a VAPID key the instance didn't give"
            "ACTION_REQUIRED" -> "Open the distributor app and finish its setup"
            else -> "Registration failed ($reason)"
        }
        state.value = state.value.copy(busy = false)
        refresh(ctx)
    }

    fun onUnregistered(ctx: Context) {
        Repo.prefs.pushEndpoint = ""
        Repo.scope.launch(Dispatchers.IO) { runCatching { (Repo.api() as? Api)?.deletePush() } }
        state.value = state.value.copy(busy = false)
        refresh(ctx)
    }

    /** POST /api/device/push → how many phones it went to. */
    suspend fun test(): Result<Int> = withContext(Dispatchers.IO) {
        runCatching { (Repo.api() as? Api ?: error("Not available in the demo")).testPush().sent }
    }
}
