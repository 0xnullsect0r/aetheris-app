# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
#
# R8 rules for the release builds (both store flavours). OkHttp, WorkManager, CameraX, coroutines
# and kotlinx.serialization ship their own consumer rules; what's here is what R8 can't see.

# Readable stack traces after retracing with mapping.txt.
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod
-renamesourcefileattribute SourceFile

# WorkManager instantiates workers by class name (stored in its database across app updates):
# keep the names, so a job queued by one release still runs after updating to the next.
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# kotlinx.serialization: keep the generated serializers of our @Serializable models.
-keepclassmembers @kotlinx.serialization.Serializable class dev.nullsect0r.aetheris.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class dev.nullsect0r.aetheris.**$$serializer { *; }

# zxing core is reflection-free, but some optional classes reference java.awt.
-dontwarn com.google.zxing.**

# OkHttp optional platform integrations aren't bundled.
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# ONNX Runtime (the hands-free wake word): its native code looks up these Java classes, fields and methods by name
# through JNI. R8 renamed or removed them, and every inference aborted the process ("JNI DETECTED ERROR ...
# java_class == null in call to GetMethodID", v0.5.12-v0.5.14 release builds, 2026-12-23).
-keep class ai.onnxruntime.** { *; }
-keepclassmembers class ai.onnxruntime.** { *; }
-keepnames class ai.onnxruntime.** { *; }
