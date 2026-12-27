package dev.nullsect0r.aetheris.core

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/**
 * Internal turns (worker-event briefs, proactive ticks, background-job reports, the other lane's notes) never render
 * in the chat. The backend no longer sends them; this also hides any that an older backend or the offline cache
 * still has. Mirrors aetheris/app_hub.py is_internal and the web app's lib/timeline.ts isInternal.
 */
object Internal {
    private val RX = Regex("""^\s*(?:\(system:|<other-lane>|[-•*\s]*background job finished:|Background job j\w+ done)""",
        RegexOption.IGNORE_CASE)

    fun isInternal(e: Event): Boolean {
        if (e.kind.startsWith("internal:")) return true
        // a project's run state updates the thread list (core/RunStates), never the chat
        if (e.kind == "run_state") return true
        if ((e.data["internal"] as? JsonPrimitive)?.booleanOrNull == true) return true
        val role = e.str("role")
        if (e.kind == "message" && role == "system") return true
        if (e.kind == "notice" && e.str("kind") == "background_turn") return true
        val text = e.str("text") ?: ""
        if ((e.kind == "message" || e.kind == "notice") && role != "assistant" && RX.containsMatchIn(text)) return true
        if (e.kind == "notice") {
            val items = text.lines().filter { it.isNotBlank() && !it.trim().endsWith(":") }
            return items.isNotEmpty() && items.all { RX.containsMatchIn(it) }
        }
        return false
    }
}
