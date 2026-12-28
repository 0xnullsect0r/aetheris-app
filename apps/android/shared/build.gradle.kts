// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

// Pure Kotlin shared by the phone (:app) and the watch (:wear): the protocol models, the
// event → chat reducer, the SSE reader and the OkHttp API client (docs/protocol.md).
plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.kotlin.plugin.serialization")
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    api("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    api("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
    api("com.squareup.okhttp3:okhttp:4.12.0")
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}

// the shared project-status cases live outside the module: re-run the tests when they change
tasks.test { inputs.file(rootProject.file("../../spec/project-status-cases.json")).withPropertyName("projectStatusCases").optional() }
