// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.net

import dev.nullsect0r.aetheris.core.Attachment
import dev.nullsect0r.aetheris.core.Event

/**
 * What the app needs from an Aetheris instance (docs/protocol.md). [Api] is the real one over
 * HTTP; [dev.nullsect0r.aetheris.demo.DemoBackend] is the offline demo. Blocking calls except
 * [stream]; callers run them on Dispatchers.IO.
 */
interface Backend {
    fun threads(): List<ThreadInfo>
    fun events(thread: String, before: Long? = null, limit: Int = 200): EventPage
    fun send(thread: String, text: String, clientId: String, to: String?, attachments: List<String> = emptyList()): OkText

    /** GET search: messages across all stored history containing [q] (3+ characters), newest first
     *  (docs/protocol.md, "Reading"). Backends without the route answer 404: callers fall back to loaded messages. */
    fun search(q: String, thread: String? = null, limit: Int = 20): List<Event> = emptyList()

    /** POST attachments: the raw image → its attachment object. */
    fun uploadAttachment(bytes: ByteArray, mime: String, name: String): Attachment

    /** GET attachments/{id} → the bytes and their type. */
    fun attachment(id: String): Pair<ByteArray, String>
    fun control(thread: String, action: String): OkText
    fun answer(qid: String, answer: String): OkText
    fun info(): BackendInfo
    fun tts(text: String): Pair<ByteArray, String>
    fun settings(): AppSettings
    fun putSettings(s: AppSettings): AppSettings

    /** POST usage {action, …} → the new usage state (docs/protocol.md, "Usage"). */
    fun usage(request: kotlinx.serialization.json.JsonObject): UsageInfo =
        throw ApiError(404, "Not available")

    /** POST /api/device/presence (docs/protocol.md, "Presence"). Default: nothing (the demo; older servers). */
    fun presence(client: String, active: Boolean): dev.nullsect0r.aetheris.core.Presence = dev.nullsect0r.aetheris.core.Presence.NONE

    /** GET /api/device/presence: whether this client's notifications are held now. Default: not held. */
    fun presenceState(): dev.nullsect0r.aetheris.core.Presence = dev.nullsect0r.aetheris.core.Presence.NONE

    /** The owner's controls (docs/protocol.md, "Owner controls"): GET control. 404 on a backend without them. */
    fun controlState(): dev.nullsect0r.aetheris.core.ControlState = throw ApiError(404, "Not available")

    /** POST control/hold {action: stop | resume, reason?} → the new hold ("stop" hard-kills the running turn). */
    fun hold(action: String, reason: String?): dev.nullsect0r.aetheris.core.HoldReply = throw ApiError(404, "Not available")

    /** POST control/stop-agents: without [confirm] only asks who would stop (the 409's would_stop). */
    fun stopAgents(confirm: Boolean): dev.nullsect0r.aetheris.core.StopAgents = throw ApiError(404, "Not available")

    /** POST control/read-now: Aetheris answers every waiting message now. */
    fun readNow(): OkText = throw ApiError(404, "Not available")

    /** The event stream from [since], until the calling coroutine is cancelled. */
    suspend fun stream(since: Long?, onEvent: (Event) -> Unit, onSignal: (StreamSignal) -> Unit)
}
