// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Same tag as the phone (AETHERIS_VERSION / AETHERIS_VERSION_CODE). The watch build's versionCode
// is WEAR_OFFSET + the phone's: both APKs live in one Play listing, so their codes must differ,
// and both still grow with every release (phone 10203 → watch 100010203).
val wearOffset = 100_000_000
val appVersion = System.getenv("AETHERIS_VERSION")?.takeIf { it.isNotEmpty() } ?: "0.1.0"
val phoneVersionCode = (System.getenv("AETHERIS_VERSION_CODE")?.takeIf { it.isNotEmpty() } ?: "1").toInt()
val keystore = System.getenv("ANDROID_KEYSTORE_FILE")?.takeIf { it.isNotEmpty() }

android {
    namespace = "dev.nullsect0r.aetheris.wear"
    compileSdk = 36

    defaultConfig {
        // The phone app's id: one Play listing, and the Data Layer only talks between apps with
        // the same id and signing key.
        applicationId = "dev.nullsect0r.aetheris"
        minSdk = 30
        targetSdk = 36
        versionCode = wearOffset + phoneVersionCode
        versionName = appVersion
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions { unitTests.isReturnDefaultValues = true }

    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = file(keystore)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (keystore != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

dependencies {
    implementation(project(":shared"))
    val bom = platform("androidx.compose:compose-bom:2025.12.00")
    implementation(bom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.12.4")
    implementation("androidx.core:core-ktx:1.17.0")
    val wearCompose = "1.5.6"
    implementation("androidx.wear.compose:compose-material3:$wearCompose")
    implementation("androidx.wear.compose:compose-foundation:$wearCompose")
    implementation("androidx.wear.compose:compose-navigation:$wearCompose")
    implementation("androidx.wear:wear-input:1.2.0")
    implementation("androidx.lifecycle:lifecycle-process:2.9.4")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    // Setup from the phone (Settings → Set up watch) over the Wearable Data Layer.
    implementation("com.google.android.gms:play-services-wearable:20.0.1")
    // Open on phone (a long question) and the complication.
    implementation("androidx.wear:wear-remote-interactions:1.2.0")
    implementation("androidx.wear.watchface:watchface-complications-data-source-ktx:1.3.0")
    // The tile.
    implementation("androidx.wear.tiles:tiles:1.5.0")
    implementation("androidx.wear.protolayout:protolayout:1.3.0")
    implementation("androidx.wear.protolayout:protolayout-expression:1.3.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-guava:1.10.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.10.2")
    // Always-on (ambient) for the conversation and working screens.
    implementation("androidx.wear:wear:1.3.0")
    // Bridged phone notifications: exclude the ones this watch already showed itself (core/Notify.kt).
    implementation("androidx.wear:wear-phone-interactions:1.1.0")
    // The watch's own notifications: its own UnifiedPush endpoint, else a 15-minute check.
    implementation("org.unifiedpush.android:connector:3.3.6")
    implementation("androidx.work:work-runtime-ktx:2.10.5")
    // Not used directly: wear-phone-interactions pulls in an old fragment, which the activity-result
    // API (the Ask tile's dictation) refuses at lint. Pin a current one.
    implementation("androidx.fragment:fragment:1.8.9")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    testImplementation("junit:junit:4.13.2")
}
