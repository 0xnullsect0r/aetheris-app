// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.core.assistant

/**
 * The small on-device grammar that still works when the brain can't be reached (docs/PLAN-ASSISTANT.md, "Offline
 * and failure behaviour"): timers, alarms, calls, opening an app, the flashlight, media keys and navigation. Each
 * match becomes the same phone action the brain would have asked for (`action` + args), so it runs through the
 * same code and confirmation rules.
 */
object LocalIntents {
    data class Intent(val action: String, val args: Map<String, Any?>)

    fun parse(utterance: String): Intent? {
        val t = norm(utterance)
        if (t.isEmpty()) return null
        timer(t)?.let { return it }
        alarm(t)?.let { return it }
        Regex("^(?:turn |switch )?(?:the )?(?:flashlight|torch|flash light) (on|off)$|^(?:turn |switch )(on|off) (?:the )?(?:flashlight|torch)$").find(t)?.let {
            return Intent("flashlight", mapOf("on" to ((it.groupValues[1].ifEmpty { it.groupValues[2] }) == "on")))
        }
        when (t) {
            "pause", "pause the music", "pause music", "stop the music", "stop music" -> return Intent("media", mapOf("do" to "pause"))
            "play", "resume", "play music", "resume music", "continue" -> return Intent("media", mapOf("do" to "play"))
            "next", "next song", "next track", "skip", "skip this song", "skip song" -> return Intent("media", mapOf("do" to "next"))
            "previous", "previous song", "previous track", "go back a song" -> return Intent("media", mapOf("do" to "previous"))
        }
        Regex("^(?:call|phone|ring|dial) (.+?)(?: on (?:their |his |her )?(?:mobile|cell|work|home))?$").find(t)?.let {
            return Intent("call", mapOf("contact" to it.groupValues[1]))
        }
        Regex("^(?:open|launch|start) (?:the )?(.+?)(?: app)?$").find(t)?.let {
            return Intent("open_app", mapOf("name" to it.groupValues[1]))
        }
        Regex("^(?:navigate|directions|take me|get directions|drive) (?:me )?(?:to|home)(?: (.+))?$").find(t)?.let {
            val to = it.groupValues[1].ifEmpty { "home" }
            return Intent("navigate", mapOf("to" to to))
        }
        return null
    }

    /** "set a timer for ten minutes", "timer 5 minutes", "10 minute timer", "a timer for one and a half hours". */
    private fun timer(t: String): Intent? {
        if (!t.contains("timer")) return null
        if (Regex("\\b(cancel|stop|delete|clear) (?:the |my )?timer").containsMatchIn(t)) return Intent("timer", mapOf("do" to "cancel"))
        val secs = duration(t) ?: return null
        val label = Regex("\\b(?:for|called|named) (?:the )?([a-z ]+?)$").find(t.substringAfter("timer"))?.groupValues?.get(1)
            ?.takeIf { duration(it) == null && it.isNotBlank() }
        return Intent("timer", buildMap { put("seconds", secs); label?.let { put("label", it) } })
    }

    /** "wake me up at 7", "set an alarm for 6:30 am", "alarm at seven thirty pm". */
    private fun alarm(t: String): Intent? {
        if (!(t.contains("alarm") || t.startsWith("wake me"))) return null
        val m = Regex("\\b(?:at|for) ([0-9]{1,2})(?::([0-9]{2}))? ?(am|pm|a m|p m)?\\b").find(t) ?: return null
        var h = m.groupValues[1].toInt()
        val min = m.groupValues[2].ifEmpty { "0" }.toInt()
        val ap = m.groupValues[3].replace(" ", "")
        if (ap == "pm" && h < 12) h += 12
        if (ap == "am" && h == 12) h = 0
        if (h > 23 || min > 59) return null
        return Intent("alarm", mapOf("hour" to h, "minute" to min))
    }

    /** Seconds in "10 minutes", "an hour and a half", "90 seconds", "1 hour 15 minutes". */
    fun duration(t: String): Int? {
        var total = 0.0
        var found = false
        Regex("([0-9]+(?:\\.[0-9]+)?|an?|half an?) (hours?|hrs?|minutes?|mins?|seconds?|secs?)( and a half)?").findAll(t).forEach { m ->
            val n = when (m.groupValues[1]) { "a", "an" -> 1.0; "half a", "half an" -> 0.5; else -> m.groupValues[1].toDouble() } +
                if (m.groupValues[3].isNotEmpty()) 0.5 else 0.0
            val unit = m.groupValues[2]
            total += n * when { unit.startsWith("h") -> 3600; unit.startsWith("m") -> 60; else -> 1 }
            found = true
        }
        return if (found && total > 0) total.toInt() else null
    }

    private val NUM = mapOf("one" to "1", "two" to "2", "three" to "3", "four" to "4", "five" to "5", "six" to "6",
        "seven" to "7", "eight" to "8", "nine" to "9", "ten" to "10", "eleven" to "11", "twelve" to "12",
        "fifteen" to "15", "twenty" to "20", "thirty" to "30", "forty" to "40", "forty five" to "45", "forty-five" to "45",
        "sixty" to "60", "ninety" to "90")

    /** Lowercase, number words to digits, "seven thirty" → "7:30", punctuation gone, "aetheris" and please trimmed. */
    fun norm(s: String): String {
        var t = s.lowercase().replace('’', '\'').replace(Regex("[^a-z0-9:.' -]"), " ").replace(Regex("\\s+"), " ").trim()
        t = t.removePrefix("hey ").removePrefix("aetheris ").removePrefix("please ").removeSuffix(" please").removeSuffix(" aetheris").trim()
        t = t.replace("o'clock", "").replace("o clock", "")
        for ((w, d) in NUM.entries.sortedByDescending { it.key.length }) t = t.replace(Regex("\\b$w\\b"), d)
        t = Regex("\\b([0-9]{1,2}) (15|30|45)\\b(?! (?:minutes?|mins?|seconds?|secs?))").replace(t) { "${it.groupValues[1]}:${it.groupValues[2]}" }
        return t.replace(Regex("\\s+"), " ").trim().removeSuffix(".")
    }
}
