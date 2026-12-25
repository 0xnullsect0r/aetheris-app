// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Set by CI from the release tag (v1.2.3 -> 1.2.3, code 10203).
val appVersion = System.getenv("AETHERIS_VERSION")?.takeIf { it.isNotEmpty() } ?: "0.1.0"
val appVersionCode = (System.getenv("AETHERIS_VERSION_CODE")?.takeIf { it.isNotEmpty() } ?: "1").toInt()
// The release key comes from the environment; without it the build is signed
// with the debug key (installs, but can't update a release-signed install).
val keystore = System.getenv("ANDROID_KEYSTORE_FILE")?.takeIf { it.isNotEmpty() }

android {
    namespace = "dev.nullsect0r.aetheris"
    compileSdk = 36

    defaultConfig {
        applicationId = "dev.nullsect0r.aetheris"
        minSdk = 29
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = appVersionCode
        versionName = appVersion
        buildConfigField("String", "SOURCE_URL", "\"https://github.com/0xnullsect0r/aetheris-app\"")
    }

    // Where the app is installed from. Both share the applicationId and the release key, so a
    // phone can move between them without reinstalling.
    //   github: the APK on GitHub releases (a self-updater may come later).
    //   play:   the Google Play bundle; Play updates it.
    flavorDimensions += "store"
    productFlavors {
        create("github") {
            dimension = "store"
            buildConfigField("String", "STORE", "\"github\"")
            // The self-updater's release feed. Only a test build overrides it (-PupdateFeed=…, a fake release on the
            // LAN); CI and every real build ask GitHub.
            val updateFeed = (project.findProperty("updateFeed") as String?)
                ?: "https://api.github.com/repos/0xnullsect0r/aetheris-app/releases/latest"
            buildConfigField("String", "UPDATE_FEED", "\"$updateFeed\"")
            // The APK carries native code only for phones (arm64) and emulators (x86_64): the wake word's onnxruntime
            // made it 84 MB with every ABI. (The Play bundle is split per device anyway.)
            ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
        }
        create("play") {
            dimension = "store"
            buildConfigField("String", "STORE", "\"play\"")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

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
            // R8: shrink, optimise and obfuscate. The mapping is in
            // build/outputs/mapping/<variant>Release/mapping.txt for retracing.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            ndk { debugSymbolLevel = "SYMBOL_TABLE" }
            signingConfig = if (keystore != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources.excludes += setOf("META-INF/{AL2.0,LGPL2.1}", "META-INF/versions/9/previous-compilation-data.bin")
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(project(":shared"))
    val bom = platform("androidx.compose:compose-bom:2025.12.00")
    implementation(bom)
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.12.4")
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.navigation:navigation-compose:2.9.5")
    val lifecycle = "2.9.4"
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:$lifecycle")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:$lifecycle")
    implementation("androidx.lifecycle:lifecycle-process:$lifecycle")
    implementation("androidx.work:work-runtime-ktx:2.10.5")
    // The home-screen widget (Glance).
    implementation("androidx.glance:glance-appwidget:1.1.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    // Networking: plain OkHttp; the SSE reader is our own (net/Sse.kt) so it can track Last-Event-ID.
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Watch setup (Settings → Set up watch): the Wearable Data Layer; Play flavour only.
    "playImplementation"("com.google.android.gms:play-services-wearable:20.0.1")
    // Hands-free "Aetheris" (openWakeWord models on the phone): GitHub build only
    "githubImplementation"("com.microsoft.onnxruntime:onnxruntime-android:1.22.0")
    "playImplementation"("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.10.2")
    // Push without Google (docs/push.md): UnifiedPush; the connector does WebPush keys and decryption.
    implementation("org.unifiedpush.android:connector:3.3.6")
    // Pairing QR: CameraX preview + analysis, decoded with zxing core (pure Java, no Play services).
    val camerax = "1.4.2"
    implementation("androidx.camera:camera-core:$camerax")
    implementation("androidx.camera:camera-camera2:$camerax")
    implementation("androidx.camera:camera-lifecycle:$camerax")
    implementation("androidx.camera:camera-view:$camerax")
    implementation("com.google.zxing:core:3.5.3")
    // Not used directly: camera-view pulls in appcompat/fragment 1.1.0 (2019), which Play Console
    // flags as outdated. Pin current ones.
    implementation("androidx.fragment:fragment-ktx:1.8.9")
    implementation("androidx.appcompat:appcompat:1.7.1")
    constraints {
        implementation("androidx.fragment:fragment:1.8.9")
        implementation("androidx.recyclerview:recyclerview:1.4.0")
        implementation("androidx.customview:customview:1.2.0")
        implementation("androidx.loader:loader:1.1.0")
        implementation("androidx.exifinterface:exifinterface:1.4.1")
    }

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
}
