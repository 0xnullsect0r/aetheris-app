// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.net

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** GET /api/instance */
@Serializable
data class InstanceInfo(val name: String = "Aetheris", val url: String = "", val setup: Boolean = false, val version: String? = null)

@Serializable
data class DeviceInfo(val id: String = "", val name: String = "")

@Serializable
data class InstanceRef(val name: String = "Aetheris", val url: String = "")

/** POST /api/device/pair */
@Serializable
data class PairResult(val token: String, val device: DeviceInfo = DeviceInfo(), val instance: InstanceRef = InstanceRef())

/** GET /api/device/me */
@Serializable
data class DeviceMe(val device: DeviceInfo = DeviceInfo(), val instance: InstanceRef = InstanceRef(), val settings: AppSettings? = null)

/** GET/PUT /api/settings: the owner's app settings. */
@Serializable
data class AppSettings(
    val voiceReplies: Boolean = false,
    val dictation: Boolean = false,
    val showThinking: Boolean = false,
    val notifyQuestions: Boolean = true,
    val notifyMessages: Boolean = true,
    val notifyMilestones: Boolean = true,
)

@Serializable
data class WorkerInfo(
    val id: String = "",
    val kind: String? = null,
    val state: String? = null,
    val turns: Int = 0,
    val steps: Int = 0,
    val activity: String? = null,
    val task: String? = null,
    val project: String? = null,
    /** Background shell jobs (state "background"): how many, and up to 3 short command names. */
    val background: BackgroundInfo? = null,
    /** Unix seconds of the worker's last activity. */
    @SerialName("last_activity") val lastActivity: Double? = null,
)

/** worker.background (docs/protocol.md, "Threads"). */
@Serializable
data class BackgroundInfo(val jobs: Int = 0, @SerialName("waiting_on") val waitingOn: List<String>? = null)

@Serializable
data class LastInfo(val ts: Double = 0.0, val preview: String? = null, @SerialName("event_id") val eventId: Long? = null)

/** One row of GET threads. */
@Serializable
data class ThreadInfo(
    val id: String,
    val kind: String = "project",
    val title: String = "",
    val project: String? = null,
    val cwd: String? = null,
    val worker: WorkerInfo? = null,
    val paused: Boolean = false,
    @SerialName("pending_questions") val pendingQuestions: Int = 0,
    val last: LastInfo? = null,
    /** The brain's project state: active, waiting, paused or done (null: active). */
    val state: String? = null,
    /** Done (mark done, or the app's archive action): listed apart, in Archived. */
    val archived: Boolean = false,
) {
    val isMain get() = id == "main"
    val running get() = worker?.state == "running"
    /** Busy: a turn in flight or background work (counts of agents "working"). */
    val working get() = dev.nullsect0r.aetheris.core.WorkerStatus.working(worker?.state)
    /** The chip's state: paused wins over the worker's own state; an unknown state reads as idle. */
    val chipState: String? get() = if (archived) "archived" else if (paused) "paused" else dev.nullsect0r.aetheris.core.WorkerStatus.normalize(worker?.state)
}

/** The thread list split for the screen: archived projects leave the main list (pure, unit-tested). */
object ThreadLists {
    data class Split(val main: ThreadInfo?, val projects: List<ThreadInfo>, val archived: List<ThreadInfo>)

    fun split(all: List<ThreadInfo>): Split = Split(
        main = all.firstOrNull { it.isMain },
        projects = all.filter { !it.isMain && !it.archived },
        archived = all.filter { !it.isMain && it.archived },
    )
}

/** POST attachments → 201 {"attachment": …} */
@Serializable
data class AttachmentUpload(val attachment: dev.nullsect0r.aetheris.core.Attachment)

@Serializable
data class ThreadList(val threads: List<ThreadInfo> = emptyList())

@Serializable
data class VoiceInfo(val tts: Boolean = false, val provider: String? = null)

/** GET info */
@Serializable
data class BackendInfo(val name: String = "Aetheris", val version: String? = null, val owner: String? = null, val voice: VoiceInfo? = null, val discord: Boolean = false)

/** GET /api/device/push */
@Serializable
data class PushInfo(val vapidPublicKey: String? = null)

/** POST /api/device/push (test) */
@Serializable
data class PushTest(val ok: Boolean = false, val sent: Int = 0)

@Serializable
data class OkText(val ok: Boolean = false, val text: String? = null, @SerialName("event_id") val eventId: Long? = null)
