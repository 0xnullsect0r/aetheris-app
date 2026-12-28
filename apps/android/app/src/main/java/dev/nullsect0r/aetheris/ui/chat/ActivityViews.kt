// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.aetheris.core.ActivityEntry
import dev.nullsect0r.aetheris.core.Format
import dev.nullsect0r.aetheris.ui.theme.Ae
import dev.nullsect0r.aetheris.ui.theme.AeType
import dev.nullsect0r.aetheris.ui.theme.Hairline
import dev.nullsect0r.aetheris.ui.theme.Square

/** When the owner last opened the activity feed (unix seconds), for the unread count on the top-bar action. */
object ActivitySeen {
    @Volatile var at: Double = 0.0
}

/**
 * The activity feed (core/Activity.kt): the orchestrator's system notices (archived, resumed, a stuck or exited
 * agent, a raw relay), kept out of the main chat. Newest first; warn/error and urgent ones in their tone.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ActivitySheet(entries: List<ActivityEntry>, onDismiss: () -> Unit) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        shape = Square, containerColor = Ae.c.ink2, scrimColor = Ae.c.scrim,
        dragHandle = { Box(Modifier.padding(vertical = 10.dp).width(32.dp).height(3.dp).background(Ae.c.lineStrong)) },
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).navigationBarsPadding()) {
            Text("Activity", style = AeType.title(20.sp), color = Ae.c.bone)
            Spacer(Modifier.height(12.dp))
            if (entries.isEmpty()) {
                Text("No activity yet.", style = AeType.monoSmall, color = Ae.c.label, modifier = Modifier.padding(bottom = 24.dp))
            } else LazyColumn(Modifier.fillMaxWidth().fillMaxHeight(0.7f)) {
                items(entries, key = { it.key }) { a ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.Top) {
                        Text(Format.clock(a.ts), style = AeType.monoSmall, color = Ae.c.label, modifier = Modifier.padding(end = 10.dp, top = 2.dp))
                        Text(a.text, style = AeType.small, color = toneOf(a))
                    }
                    Hairline()
                }
            }
        }
    }
}

@Composable
private fun toneOf(a: ActivityEntry) = when {
    a.level == "error" || a.urgency == "urgent" || a.urgency == "critical" -> Ae.c.danger
    a.level == "warn" -> Ae.c.warn
    else -> Ae.c.paper
}
