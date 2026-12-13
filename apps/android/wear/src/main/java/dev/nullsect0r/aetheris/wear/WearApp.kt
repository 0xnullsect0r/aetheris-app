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
        // The stream runs only while the app is on screen; the phone's notifications cover the rest.
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) = repo.startStream()
            override fun onStop(owner: LifecycleOwner) = repo.stopStream()
        })
    }
}
