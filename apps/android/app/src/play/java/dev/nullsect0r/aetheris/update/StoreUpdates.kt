// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.update

import androidx.compose.runtime.Composable

/** Play flavour: Google Play updates the app itself, so there is no self-updater (and no install permission). */
object StoreUpdates {
    const val selfUpdates = false

    @Composable fun Host() {}

    @Composable fun AboutRow() {}
}
