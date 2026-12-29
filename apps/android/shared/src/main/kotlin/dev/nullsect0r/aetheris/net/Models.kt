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
    /** The main thread's weekly subscription usage (absent on older servers). */
    val usage: UsageInfo? = null,
    /** The owner's sidebar folder this agent is in (`threads?shares=1`; absent: in none, or an older server). */
    val folder: dev.nullsect0r.aetheris.core.FolderRef? = null,
    /** The active guests this agent is shared with (`threads?shares=1`). */
    @SerialName("shared_with") val sharedWith: List<String> = emptyList(),
    /** Project threads: why it is or isn't running (core/RunStates); absent on older servers. */
    val run: RunInfo? = null,
    /** Project threads: the backend's own status tag (newer backends, core/ProjectStatus): wins over the local rules. */
    val status: StatusInfo? = null,
    /** Archived projects: why ("done" or "later", saved for later); absent on older backends. */
    val archive: String? = null,
) {
    val isMain get() = id == "main"
    val running get() = worker?.state == "running"
    /** Busy: a turn in flight or background work (counts of agents "working"). */
    val working get() = dev.nullsect0r.aetheris.core.WorkerStatus.working(worker?.state)
    /** The chip's state: paused wins over the worker's own state; an unknown state reads as idle. */
    val chipState: String? get() = if (archived) "archived" else if (paused) "paused" else dev.nullsect0r.aetheris.core.WorkerStatus.normalize(worker?.state)
}

/** A project's run state (docs/protocol.md, "Run state"): `state` one of core/RunStates.STATES, `reason` one plain
 *  sentence, `at` unix seconds. */
/** The backend's status tag of a project (docs/protocol.md, "Project status"). */
@Serializable
data class StatusInfo(val kind: String = "", val label: String = "", val detail: String = "", val tone: String = "", val alert: Boolean = false)

@Serializable
data class RunInfo(val state: String = "", val reason: String = "", val at: Double = 0.0)

/** The thread list split for the screen: archived projects leave the main list (pure, unit-tested). */
object ThreadLists {
    data class Split(val main: ThreadInfo?, val projects: List<ThreadInfo>, val archived: List<ThreadInfo>)

    fun split(all: List<ThreadInfo>): Split = Split(
        main = all.firstOrNull { it.isMain },
        projects = all.filter { !it.isMain && !it.archived },
        archived = all.filter { !it.isMain && it.archived },
    )

    /** A group of the Archived section: [title] null when the backend sends no `archive` field (one plain list). */
    data class ArchivedGroup(val title: String?, val threads: List<ThreadInfo>)

    /**
     * The Archived section's groups: "Done" and "Saved for later" when any thread carries `archive`, in that order,
     * empty groups left out (an unknown or missing value counts as done); else one untitled list.
     */
    fun archivedGroups(archived: List<ThreadInfo>): List<ArchivedGroup> {
        if (archived.isEmpty()) return emptyList()
        if (archived.none { it.archive != null }) return listOf(ArchivedGroup(null, archived))
        val (later, done) = archived.partition { it.archive.equals("later", ignoreCase = true) }
        return listOfNotNull(
            done.takeIf { it.isNotEmpty() }?.let { ArchivedGroup("Done", it) },
            later.takeIf { it.isNotEmpty() }?.let { ArchivedGroup("Saved for later", it) },
        )
    }
}

/** usage.queue[]: work held back by the budget. */
@Serializable
data class UsageQueued(val kind: String = "", val project: String? = null, val why: String? = null, val at: Double? = null)

/**
 * The weekly Claude subscription budget, on the main thread (docs/protocol.md). [used] and
 * [budget] are percents of the week: what's used, and where usage may be by now (pace).
 */
@Serializable
data class UsageInfo(
    val enabled: Boolean = false,
    val known: Boolean = false,
    val level: String = "green",
    val used: Double? = null,
    val budget: Double? = null,
    val day: Int? = null,
    @SerialName("resets_at") val resetsAt: Double? = null,
    val source: String? = null,
    val fable: Double? = null,
    @SerialName("as_of") val asOf: Double? = null,
    @SerialName("max_running") val maxRunning: Int = 0,
    val queued: Int = 0,
    val queue: List<UsageQueued> = emptyList(),
    @SerialName("priority_projects") val priorityProjects: List<String> = emptyList(),
    @SerialName("priority_chosen") val priorityChosen: Boolean = false,
    /** project key → until (Unix seconds). */
    val overrides: Map<String, Double> = emptyMap(),
    val line: String = "",
    val error: String? = null,
)

/** POST usage → {"usage": …} */
@Serializable
data class UsageReply(val usage: UsageInfo? = null)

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

/** POST stt → the transcript; `provider` answered, `fallback` when it wasn't the configured one. */
@Serializable
data class Transcript(val text: String = "", val seconds: Double? = null, val provider: String? = null, val fallback: Boolean = false)

/** POST tts with a profile: the audio, and who spoke it. */
class SpokenAudio(val bytes: ByteArray, val type: String, val provider: String, val fallback: Boolean)
