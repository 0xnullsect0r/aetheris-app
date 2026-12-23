// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris.assistant.actions

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.SystemClock
import android.provider.AlarmClock
import android.provider.ContactsContract
import android.provider.Settings
import android.view.KeyEvent
import dev.nullsect0r.aetheris.core.assistant.Confirm
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull

/**
 * The phone actions behind the brain's `device` `phone` command (docs/PLAN-ASSISTANT.md, "Phone actions"), each
 * through a public intent or API, and each under its confirmation rule ([Confirm.rule]): timers, media, apps and
 * navigation just happen; calls and texts are read back, need a spoken yes and an unlocked phone.
 */
class PhoneActions(private val ctx: Context, private val host: Host) {
    /** What an action needs from the running conversation. */
    interface Host {
        val locked: Boolean
        /** Ask aloud and listen for the answer. */
        suspend fun confirm(question: String): Confirm.Answer
        /** Ask to unlock (the bouncer); true once unlocked. */
        suspend fun unlock(why: String): Boolean
        /** Start an activity from the assistant (over or after the overlay). */
        fun launch(intent: Intent): Boolean
    }

    suspend fun run(action: String, args: JsonObject): DeviceResult {
        val a = args(args)
        when (Confirm.rule(action, a)) {
            Confirm.Rule.UNLOCK -> if (host.locked && !host.unlock("Unlock to hear that.")) return DeviceResult.denied("The phone is locked and wasn't unlocked")
            Confirm.Rule.YES, Confirm.Rule.YES_AND_UNLOCK -> {}   // the action itself asks (it knows what to read back)
            Confirm.Rule.JUST_DO -> {}
        }
        return when (action) {
            "timer" -> timer(a)
            "alarm" -> alarm(a)
            "call" -> call(a)
            "text" -> text(a)
            "open_app" -> openApp(a)
            "media" -> media(a)
            "navigate" -> navigate(a)
            "flashlight" -> flashlight(a)
            "volume" -> volume(a)
            "dnd" -> dnd(a)
            "settings_panel" -> panel(a)
            "contacts" -> contactsLookup(a)
            "read_notifications" -> DeviceResult.failed("Reading notifications isn't available on this phone yet")
            else -> DeviceResult.failed("Unknown phone action: $action")
        }
    }

    /** JSON strings stay strings ("+15551234567" is a phone number, not a double). */
    private fun args(o: JsonObject): Map<String, Any?> = o.mapValues { (_, v) ->
        (v as? JsonPrimitive)?.let { if (it.isString) it.content else it.booleanOrNull ?: it.intOrNull ?: it.doubleOrNull ?: it.contentOrNull }
    }

    private fun Map<String, Any?>.s(k: String) = (this[k] as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: this[k]?.takeIf { it !is String }?.toString()
    private fun Map<String, Any?>.n(k: String) = (this[k] as? Number)?.toDouble() ?: (this[k] as? String)?.toDoubleOrNull()

    private suspend fun yes(question: String) = host.confirm(question) == Confirm.Answer.YES

    // ---- clock

    private suspend fun timer(a: Map<String, Any?>): DeviceResult {
        if (a.s("do") in setOf("cancel", "stop", "delete", "dismiss")) {
            return if (host.launch(Intent(AlarmClock.ACTION_DISMISS_TIMER))) DeviceResult.done("Asked the clock to dismiss the timer") else DeviceResult.failed("The clock app can't dismiss timers")
        }
        val secs = (a.n("seconds") ?: a.n("minutes")?.times(60) ?: return DeviceResult.failed("timer needs seconds")).toInt()
        if (secs !in 1..86_400) return DeviceResult.failed("A timer is 1 second to 24 hours")
        val i = Intent(AlarmClock.ACTION_SET_TIMER).putExtra(AlarmClock.EXTRA_LENGTH, secs).putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        a.s("label")?.let { i.putExtra(AlarmClock.EXTRA_MESSAGE, it) }
        return if (host.launch(i)) DeviceResult.done("Timer set for ${Spoken.duration(secs)}" + (a.s("label")?.let { " ($it)" } ?: "")) else DeviceResult.failed("No clock app takes timers")
    }

    private suspend fun alarm(a: Map<String, Any?>): DeviceResult {
        when (a.s("do")) {
            "show", "list" -> return if (host.launch(Intent(AlarmClock.ACTION_SHOW_ALARMS))) DeviceResult.done("Showing the alarms") else DeviceResult.failed("No clock app")
            "dismiss", "delete" -> {
                if (!yes("Turn off the alarm" + (a.s("label")?.let { " $it" } ?: "") + "? Say yes to confirm.")) return DeviceResult.denied()
                return if (host.launch(Intent(AlarmClock.ACTION_DISMISS_ALARM).putExtra(AlarmClock.EXTRA_ALARM_SEARCH_MODE, AlarmClock.ALARM_SEARCH_MODE_NEXT))) DeviceResult.done("Asked the clock to dismiss the next alarm") else DeviceResult.failed("The clock app can't dismiss alarms")
            }
        }
        var h = a.n("hour")?.toInt()
        var m = a.n("minute")?.toInt() ?: 0
        a.s("time")?.let { t -> Regex("^(\\d{1,2})(?::(\\d{2}))?$").find(t)?.let { h = it.groupValues[1].toInt(); m = it.groupValues[2].ifEmpty { "0" }.toInt() } }
        val hour = h ?: return DeviceResult.failed("alarm needs hour and minute (24-hour) or time HH:MM")
        if (hour !in 0..23 || m !in 0..59) return DeviceResult.failed("Bad time")
        val i = Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, hour).putExtra(AlarmClock.EXTRA_MINUTES, m).putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        a.s("label")?.let { i.putExtra(AlarmClock.EXTRA_MESSAGE, it) }
        return if (host.launch(i)) DeviceResult.done("Alarm set for ${Spoken.clock(hour, m)}") else DeviceResult.failed("No clock app takes alarms")
    }

    // ---- people

    private data class Person(val name: String, val number: String)

    /** A number, or one contact by name; several matches go back to the brain to ask which. */
    private suspend fun person(a: Map<String, Any?>): Pair<Person?, DeviceResult?> {
        a.s("number")?.let { return Person(a.s("contact") ?: it, it) to null }
        val who = a.s("contact") ?: a.s("name") ?: return null to DeviceResult.failed("needs contact (a name) or number")
        if (Regex("^[+0-9 ()-]{3,}$").matches(who)) return Person(who, who) to null
        if (ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED)
            return null to DeviceResult.failed("No contacts access on the phone (Settings → Phone permissions); ask for the number")
        val found = withContext(Dispatchers.IO) { contacts(who) }
        val names = found.map { it.name }.distinct()
        return when {
            found.isEmpty() -> null to DeviceResult.failed("No contact matches \"$who\"")
            names.size > 1 -> null to DeviceResult.failed("Several contacts match \"$who\": ${names.take(5).joinToString(", ")}. Ask which one.")
            else -> found.first() to null
        }
    }

    private fun contacts(q: String): List<Person> {
        val out = ArrayList<Person>()
        val uri = Uri.withAppendedPath(ContactsContract.CommonDataKinds.Phone.CONTENT_FILTER_URI, Uri.encode(q))
        ctx.contentResolver.query(uri, arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER,
            ContactsContract.CommonDataKinds.Phone.IS_SUPER_PRIMARY), null, null, null)?.use { c ->
            while (c.moveToNext() && out.size < 20) out += Person(c.getString(0) ?: "", c.getString(1) ?: "")
        }
        // An exact name beats partial ones ("Sam" vs "Samantha").
        val exact = out.filter { it.name.equals(q, ignoreCase = true) }
        return exact.ifEmpty { out }
    }

    private suspend fun contactsLookup(a: Map<String, Any?>): DeviceResult {
        if (ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED)
            return DeviceResult.failed("No contacts access on the phone (Settings → Phone permissions)")
        val q = a.s("query") ?: a.s("contact") ?: return DeviceResult.failed("contacts needs query")
        val found = withContext(Dispatchers.IO) { contacts(q) }
        return DeviceResult.done(if (found.isEmpty()) "No contact matches \"$q\"" else found.joinToString("\n") { "${it.name}: ${it.number}" })
    }

    private suspend fun call(a: Map<String, Any?>): DeviceResult {
        val (p, err) = person(a)
        if (p == null) return err!!
        if (!yes("Call ${p.name}? Say yes to call.")) return DeviceResult.denied()
        if (host.locked && !host.unlock("Unlock to call ${p.name}.")) return DeviceResult.denied("The phone wasn't unlocked")
        val direct = ctx.checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED
        val i = Intent(if (direct) Intent.ACTION_CALL else Intent.ACTION_DIAL, Uri.fromParts("tel", p.number, null))
        return if (host.launch(i)) DeviceResult.done(if (direct) "Calling ${p.name}" else "Opened the dialer for ${p.name} (no call permission: tap call)")
        else DeviceResult.failed("No phone app")
    }

    private suspend fun text(a: Map<String, Any?>): DeviceResult {
        val body = a.s("body") ?: a.s("text") ?: a.s("message") ?: return DeviceResult.failed("text needs body")
        val (p, err) = person(a)
        if (p == null) return err!!
        if (!yes("Text ${p.name}: \"$body\"? Say yes to send.")) return DeviceResult.denied()
        if (host.locked && !host.unlock("Unlock to send it.")) return DeviceResult.denied("The phone wasn't unlocked")
        if (Sms.canSendDirect(ctx)) return Sms.deliver(ctx, p.number, body).fold({ DeviceResult.done("Sent to ${p.name}") }, { DeviceResult.failed(it.message ?: "Sending failed") })
        val i = Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", p.number, null)).putExtra("sms_body", body)
        return if (host.launch(i)) DeviceResult.done("Opened Messages with the text for ${p.name}: tap send") else DeviceResult.failed("No messaging app")
    }

    // ---- apps, media, places

    private fun openApp(a: Map<String, Any?>): DeviceResult {
        val name = a.s("name") ?: a.s("app") ?: return DeviceResult.failed("open_app needs name")
        val pm = ctx.packageManager
        val apps = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.loadLabel(pm).toString() to it.activityInfo.packageName }
        val pick = AppMatch.best(name, apps) ?: return DeviceResult.failed("No app called \"$name\"")
        val i = pm.getLaunchIntentForPackage(pick.second) ?: return DeviceResult.failed("${pick.first} can't be opened")
        return if (host.launch(i)) DeviceResult.done("Opened ${pick.first}") else DeviceResult.failed("Couldn't open ${pick.first}")
    }

    private fun media(a: Map<String, Any?>): DeviceResult {
        a.s("query")?.let { q ->
            val i = Intent(android.provider.MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).putExtra(android.app.SearchManager.QUERY, q)
                .putExtra(android.provider.MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
            return if (host.launch(i)) DeviceResult.done("Playing $q") else DeviceResult.failed("No music app takes \"play …\"")
        }
        val key = when (a.s("do")) {
            "play", "resume" -> KeyEvent.KEYCODE_MEDIA_PLAY
            "pause", "stop" -> KeyEvent.KEYCODE_MEDIA_PAUSE
            "toggle" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
            "next", "skip" -> KeyEvent.KEYCODE_MEDIA_NEXT
            "previous", "back" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
            else -> return DeviceResult.failed("media needs do = play|pause|next|previous, or query")
        }
        val am = ctx.getSystemService(AudioManager::class.java)
        val t = SystemClock.uptimeMillis()
        am.dispatchMediaKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_DOWN, key, 0))
        am.dispatchMediaKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_UP, key, 0))
        return DeviceResult.done("Sent ${a.s("do")} to the player")
    }

    private fun navigate(a: Map<String, Any?>): DeviceResult {
        val to = a.s("to") ?: a.s("destination") ?: return DeviceResult.failed("navigate needs to")
        val mode = when (a.s("mode")) { "walk", "walking" -> "w"; "bike", "cycling", "bicycle" -> "b"; "transit" -> "r"; else -> "d" }
        val nav = Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${Uri.encode(to)}&mode=$mode"))
        if (host.launch(nav)) return DeviceResult.done("Navigating to $to")
        return if (host.launch(Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=${Uri.encode(to)}")))) DeviceResult.done("Showing $to on the map") else DeviceResult.failed("No maps app")
    }

    // ---- phone state

    private fun flashlight(a: Map<String, Any?>): DeviceResult {
        val on = (a["on"] as? Boolean) ?: (a.s("do") == "on") || (a.s("state") == "on")
        val cm = ctx.getSystemService(CameraManager::class.java)
        val id = cm.cameraIdList.firstOrNull { cm.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true }
            ?: return DeviceResult.failed("No flashlight")
        return runCatching { cm.setTorchMode(id, on) }.fold({ DeviceResult.done("Flashlight ${if (on) "on" else "off"}") }, { DeviceResult.failed("The flashlight is busy") })
    }

    private fun volume(a: Map<String, Any?>): DeviceResult {
        val am = ctx.getSystemService(AudioManager::class.java)
        val stream = when (a.s("stream")) { "ring", "ringer" -> AudioManager.STREAM_RING; "alarm" -> AudioManager.STREAM_ALARM; else -> AudioManager.STREAM_MUSIC }
        val max = am.getStreamMaxVolume(stream)
        when (a.s("do")) {
            "up" -> am.adjustStreamVolume(stream, AudioManager.ADJUST_RAISE, 0)
            "down" -> am.adjustStreamVolume(stream, AudioManager.ADJUST_LOWER, 0)
            "mute" -> am.adjustStreamVolume(stream, AudioManager.ADJUST_MUTE, 0)
            "unmute" -> am.adjustStreamVolume(stream, AudioManager.ADJUST_UNMUTE, 0)
            else -> {
                val pct = a.n("level") ?: a.n("percent") ?: return DeviceResult.failed("volume needs level 0-100 or do = up|down|mute|unmute")
                runCatching { am.setStreamVolume(stream, (pct.coerceIn(0.0, 100.0) / 100 * max).toInt(), 0) }.onFailure { return DeviceResult.failed("Do Not Disturb blocks that volume change") }
            }
        }
        return DeviceResult.done("Volume ${am.getStreamVolume(stream) * 100 / max.coerceAtLeast(1)}%")
    }

    private fun dnd(a: Map<String, Any?>): DeviceResult {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (!nm.isNotificationPolicyAccessGranted) {
            host.launch(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
            return DeviceResult.failed("Do Not Disturb access isn't granted; opened the setting for the owner")
        }
        val on = (a["on"] as? Boolean) ?: (a.s("do") == "on")
        nm.setInterruptionFilter(if (on) NotificationManager.INTERRUPTION_FILTER_PRIORITY else NotificationManager.INTERRUPTION_FILTER_ALL)
        return DeviceResult.done("Do Not Disturb ${if (on) "on" else "off"}")
    }

    private fun panel(a: Map<String, Any?>): DeviceResult {
        val action = when (a.s("panel") ?: a.s("name")) {
            "wifi" -> Settings.Panel.ACTION_WIFI
            "internet", "mobile_data", "data" -> Settings.Panel.ACTION_INTERNET_CONNECTIVITY
            "volume" -> Settings.Panel.ACTION_VOLUME
            "nfc" -> Settings.Panel.ACTION_NFC
            "bluetooth" -> Settings.ACTION_BLUETOOTH_SETTINGS
            else -> return DeviceResult.failed("settings_panel needs panel = wifi|internet|volume|nfc|bluetooth")
        }
        return if (host.launch(Intent(action))) DeviceResult.done("Opened the ${a.s("panel")} panel") else DeviceResult.failed("Couldn't open it")
    }
}
