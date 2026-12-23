// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

/**
 * The assistant sheet's live line of what Aetheris is doing while it works ("Running a command", "Searching the web"),
 * from the turn's `tool_call` events (docs/protocol.md, "Events"). Tool names come bare from the API path
 * (`run_shell`) and prefixed from the subscription path (`mcp__aetheris__run_shell`, `WebSearch`). Null: nothing to show
 * (the conversation's own controls, like ending it).
 */
object Doing {
    const val THINKING = "Thinking"

    fun of(name: String, kind: String? = null, input: Map<String, String?> = emptyMap()): String? {
        val bare = name.substringAfter("mcp__aetheris__").substringAfterLast("__")
        return when (bare) {
            "run_shell", "Bash", "bash" -> if (script(input["command"])) "Running a bash script" else "Running a command"
            "Task", "Agent" -> "Asking a helper agent"
            "Read", "read_file" -> "Reading a file"
            "Grep", "Glob" -> "Searching files"
            "Edit", "Write", "MultiEdit" -> "Editing a file"
            "ssh" -> "Checking the server"
            "workers" -> when (input["action"]) {
                "list", "status", null -> "Checking on the agents"
                else -> "Checking with the agent"
            }
            "web_search", "WebSearch" -> "Searching the web"
            "WebFetch", "web_fetch" -> "Reading a web page"
            "memory" -> "Checking my notes"
            "archive" -> "Looking through past conversations"
            "job_status" -> "Checking a background job"
            "notify" -> "Sending you a message"
            "device" -> when (input["action"]) {
                "voice" -> null
                "phone" -> "Using your phone"
                else -> "Using your computer"
            }
            "community" -> "Checking the community"
            "self_evolve" -> "Working on my own code"
            "pass" -> "Looking up a password"
            else -> when (kind) {
                "bash" -> if (script(input["command"])) "Running a bash script" else "Running a command"
                "agent" -> "Asking a helper agent"
                else -> "Working on it"
            }
        }
    }

    /** Several lines, a heredoc, or a chain of commands reads as a script. */
    private fun script(cmd: String?): Boolean {
        val c = cmd?.trim() ?: return false
        return '\n' in c || "<<" in c || c.split("&&", ";", "||").count { it.isNotBlank() } >= 3
    }
}
