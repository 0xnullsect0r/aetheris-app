// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

package dev.nullsect0r.aetheris

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import dev.nullsect0r.aetheris.net.AppSettings
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The instance, the device token and the cached settings. allowBackup is off, and the token is
 * additionally encrypted with an Android Keystore key (AES-GCM) that never leaves this phone.
 */
class Prefs(context: Context) {
    private val p: SharedPreferences = context.applicationContext.getSharedPreferences("aetheris", Context.MODE_PRIVATE)

    private fun str(k: String) = p.getString(k, "") ?: ""

    /** The instance origin ("https://aetheris.example.com"); empty before setup. */
    var instanceUrl: String
        get() = str("instanceUrl")
        set(v) = p.edit().putString("instanceUrl", v).apply()
    var instanceName: String
        get() = str("instanceName").ifEmpty { "Aetheris" }
        set(v) = p.edit().putString("instanceName", v).apply()
    var deviceName: String
        get() = str("deviceName")
        set(v) = p.edit().putString("deviceName", v).apply()
    var deviceId: String
        get() = str("deviceId")
        set(v) = p.edit().putString("deviceId", v).apply()

    var token: String
        get() = str("token").takeIf { it.isNotEmpty() }?.let { TokenVault.open(it) } ?: ""
        set(v) = p.edit().putString("token", if (v.isEmpty()) "" else TokenVault.seal(v)).apply()

    /** The offline demo (setup → Try the demo): no instance, no network. */
    var demo: Boolean
        get() = p.getBoolean("demo", false)
        set(v) = p.edit().putBoolean("demo", v).apply()

    /** Paired with an instance, or in the demo: the app's main screens are open. */
    val paired: Boolean get() = demo || (instanceUrl.isNotEmpty() && token.isNotEmpty())

    /** The newest persisted event id the app has seen (stream resume point and notification check). */
    var lastSeenId: Long
        get() = p.getLong("lastSeenId", -1)
        set(v) = p.edit().putLong("lastSeenId", v).apply()

    var settings: AppSettings
        get() = AppSettings(
            voiceReplies = p.getBoolean("voiceReplies", false),
            dictation = p.getBoolean("dictation", false),
            showThinking = p.getBoolean("showThinking", false),
            notifyQuestions = p.getBoolean("notifyQuestions", true),
            notifyMessages = p.getBoolean("notifyMessages", true),
            notifyMilestones = p.getBoolean("notifyMilestones", true),
        )
        set(s) = p.edit()
            .putBoolean("voiceReplies", s.voiceReplies)
            .putBoolean("dictation", s.dictation)
            .putBoolean("showThinking", s.showThinking)
            .putBoolean("notifyQuestions", s.notifyQuestions)
            .putBoolean("notifyMessages", s.notifyMessages)
            .putBoolean("notifyMilestones", s.notifyMilestones)
            .apply()

    /** UnifiedPush: the endpoint registered with the instance (empty: push off). */
    var pushEndpoint: String
        get() = str("pushEndpoint")
        set(v) = p.edit().putString("pushEndpoint", v).apply()
    /** Why push isn't working, for Settings (empty: fine). */
    var pushError: String
        get() = str("pushError")
        set(v) = p.edit().putString("pushError", v).apply()
    /** Settings → Keep a live connection (the foreground service). */
    var liveConnection: Boolean
        get() = p.getBoolean("liveConnection", false)
        set(v) = p.edit().putBoolean("liveConnection", v).apply()

    /** Settings → Voice → Hands-free: listen for "Aetheris" (GitHub build; on by default). */
    var wakeWord: Boolean
        get() = p.getBoolean("wakeWord", true)
        set(v) = p.edit().putBoolean("wakeWord", v).apply()
    /**
     * The wake word's score threshold (openWakeWord, 0..1), with two chunks in a row over it. The model (v0.5.23, run 7:
     * also trained on the name run straight into a command) is calibrated so 0.6 is its operating point: on held-out
     * tests, 92% of Ari's "Aetheris" made quiet and distant and 87-94% of the same run into a command (the v0.5.18 model:
     * 81% and 76%), 0.09 false alarms per hour on 11 h of validation audio (0.35 before). A new key so the new default
     * applies.
     */
    var wakeThreshold: Float
        get() = p.getFloat("wakeThreshold5", 0.6f)
        set(v) = p.edit().putFloat("wakeThreshold5", v).apply()

    /** Settings → Voice → Pause before it answers: the trailing silence (ms) that ends a spoken request. */
    var assistantPauseMs: Int
        get() = p.getInt("assistantPauseMs", dev.nullsect0r.aetheris.core.assistant.Endpointer.DEFAULT_PAUSE_MS)
        set(v) = p.edit().putInt("assistantPauseMs", v).apply()

    /** Settings → Voice → Haptics: a short vibration when it starts listening, hears you, and closes. */
    var assistantHaptics: Boolean
        get() = p.getBoolean("assistantHaptics", true)
        set(v) = p.edit().putBoolean("assistantHaptics", v).apply()

    /** Settings → Voice → Sounds: the listening / heard / closed chimes. */
    var assistantSounds: Boolean
        get() = p.getBoolean("assistantSounds", true)
        set(v) = p.edit().putBoolean("assistantSounds", v).apply()

    /** Settings → Voice → Keep listening after it answers (ms); after a question it waits FOLLOW_UP_ASKED_EXTRA_MS more. */
    var assistantFollowUpMs: Int
        get() = p.getInt("assistantFollowUpMs", dev.nullsect0r.aetheris.assistant.Conversation.FOLLOW_UP_MS)
        set(v) = p.edit().putInt("assistantFollowUpMs", v).apply()

    /** Settings → Voice → Closing phrases: the user's own (comma- or line-separated text). */
    var closingCustom: String
        get() = p.getString("closingCustom", "") ?: ""
        set(v) = p.edit().putString("closingCustom", v).apply()

    /** Settings → Voice → Closing phrases: the built-in phrases turned off. */
    var closingOff: Set<String>
        get() = p.getStringSet("closingOff", null)?.toSet() ?: emptySet()
        set(v) = p.edit().putStringSet("closingOff", v.toSet()).apply()

    /** Settings → Voice → Voice: the assistant voice id picked from GET voices ("" = the brain's own choice). */
    var assistantVoice: String
        get() = p.getString("assistantVoice", "") ?: ""
        set(v) = p.edit().putString("assistantVoice", v).apply()

    /** The first-run "Which projects matter most?" card: hidden until this time (ms) after "Not now". */
    var priorityNudgeHiddenUntil: Long
        get() = p.getLong("priorityNudgeHiddenUntil", 0)
        set(v) = p.edit().putLong("priorityNudgeHiddenUntil", v).apply()

    /** The sidebar folders shut on the thread list (folder ids; folders start open). */
    var collapsedFolders: Set<String>
        get() = p.getStringSet("collapsedFolders", null)?.toSet() ?: emptySet()
        set(v) = p.edit().putStringSet("collapsedFolders", v.toSet()).apply()

    /** Composer target in project threads: thread id → "worker" | "aetheris". */
    fun composeTarget(thread: String): String = p.getString("to:$thread", "worker") ?: "worker"
    fun setComposeTarget(thread: String, to: String) = p.edit().putString("to:$thread", to).apply()

    /** The composer's unsent text per thread (kept across restarts; cleared on send and unpair). */
    fun draft(thread: String): String = p.getString("draft:$thread", "") ?: ""
    fun setDraft(thread: String, text: String) {
        if (text.isBlank()) p.edit().remove("draft:$thread").apply() else p.edit().putString("draft:$thread", text).apply()
    }

    fun unpair() {
        p.edit().clear().apply()
    }
}

/** AES-GCM with a non-exportable Android Keystore key. */
object TokenVault {
    private const val ALIAS = "aetheris-device-token"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        g.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return g.generateKey()
    }

    fun seal(plain: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        val out = c.iv + c.doFinal(plain.toByteArray())
        return "v1:" + Base64.encodeToString(out, Base64.NO_WRAP)
    }

    fun open(sealed: String): String? = runCatching {
        if (!sealed.startsWith("v1:")) return null
        val raw = Base64.decode(sealed.removePrefix("v1:"), Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, 12))
        String(c.doFinal(raw, 12, raw.size - 12))
    }.getOrNull()
}
