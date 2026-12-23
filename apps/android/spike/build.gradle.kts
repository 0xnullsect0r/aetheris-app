// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// M0 spike (docs/PLAN-ASSISTANT.md): a throwaway wake-word test app, its own package so it installs next to Aetheris.
// The sherpa-onnx AAR and the models are fetched by fetch.sh into libs/ and src/main/assets/ (not committed).

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.nullsect0r.aetheris.wakespike"
    compileSdk = 36
    defaultConfig {
        applicationId = "dev.nullsect0r.aetheris.wakespike"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "spike"
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlin { jvmToolchain(17) }
    androidResources { noCompress += listOf("onnx") }
    // kws: sherpa-onnx keyword spotting (no training). oww: openWakeWord (the trained "Aetheris" model). Separate
    // builds: each library brings its own libonnxruntime.so.
    flavorDimensions += "engine"
    productFlavors {
        create("kws") { dimension = "engine" }
        create("oww") { dimension = "engine"; applicationIdSuffix = ".oww" }
    }
}

dependencies {
    implementation(project(":shared"))
    "kwsImplementation"(files("libs/sherpa-onnx-2.0.4.aar"))
    "owwImplementation"("com.microsoft.onnxruntime:onnxruntime-android:1.22.0")
    // The port checked on the JVM against openWakeWord's own Python scores (src/testOww).
    "testOwwImplementation"("com.microsoft.onnxruntime:onnxruntime:1.22.0")
    "testOwwImplementation"("junit:junit:4.13.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
}
