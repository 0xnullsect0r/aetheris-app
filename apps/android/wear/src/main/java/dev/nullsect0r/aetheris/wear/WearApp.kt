// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.wear

import android.app.Application
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner

class WearApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val repo = WearRepo.init(this)
        WearNotify.createChannels(this)
        // The stream runs only while the app is on screen; the rest of the time the phone's bridged
        // notifications, or the watch's own (push or the 15-minute check), cover it.
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                repo.onScreen = true
                repo.presenceOnScreen(true)
                repo.startStream()
                WearNotify.cancelAll(this@WearApp)
            }

            override fun onStop(owner: LifecycleOwner) {
                repo.onScreen = false
                repo.presenceOnScreen(false)
                repo.stopStream()
                WearSpeech.shutdown()
            }
        })
        WatchChecks.sync(this)
        WearPush.autoEnable(this)
    }
}
