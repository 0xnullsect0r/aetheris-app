// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris

import android.app.Application
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import dev.nullsect0r.aetheris.data.Repo
import dev.nullsect0r.aetheris.notify.CheckWorker
import dev.nullsect0r.aetheris.notify.LiveService
import dev.nullsect0r.aetheris.notify.Notifier
import dev.nullsect0r.aetheris.ui.AppIcons
import kotlinx.coroutines.launch

class AetherisApp : Application() {
    override fun onCreate() {
        super.onCreate()
        CrashGuard.install(this)   // first: records any crash, and recovers from stored state that crashes the start
        Notifier.createChannels(this)
        val repo = Repo.init(this)
        // The live stream runs while the app is in front; in the background the periodic check
        // (CheckWorker) looks for questions and replies instead.
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                repo.foreground.value = true
                repo.presenceInFront(true)   // the owner's other clients hold their notifications meanwhile
                repo.startStream()
                Notifier.clearAll(this@AetherisApp)
            }

            override fun onStop(owner: LifecycleOwner) {
                repo.foreground.value = false
                repo.presenceInFront(false)
                // Icon switches are applied only now: disabling the alias the open task was
                // launched from makes Android close that task, so it must not happen in front.
                AppIcons.reconcile(this@AetherisApp)
                // With Keep a live connection on, the service keeps the stream (and notifies).
                if (!repo.liveNotify) repo.stopStream()
                dev.nullsect0r.aetheris.voice.ReadAloud.shutdown()
            }
        })
        if (repo.prefs.paired) CheckWorker.schedule(this)
        // A watch on the same instance stays quiet while this phone's notifications bridge to it.
        dev.nullsect0r.aetheris.data.Repo.scope.launch { WatchSetup.announce(this@AetherisApp) }
        LiveService.sync(this)
    }
}
