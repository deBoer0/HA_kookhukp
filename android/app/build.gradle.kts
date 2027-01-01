plugins {
    id("com.android.application")
    id("com.chaquo.python")
}

// One version for Home Assistant and Android, such as 0.18.0.
val integration = rootDir.resolve("../custom_components/kookhulp")
val version = Regex("\"version\": \"([0-9.]+)\"")
    .find(integration.resolve("manifest.json").readText())!!.groupValues[1]
val (major, minor, patch) = version.split(".").map { it.toInt() }

android {
    namespace = "nl.kookhulp.app"
    compileSdk = 37

    defaultConfig {
        applicationId = "nl.kookhulp.app"
        minSdk = 26
        targetSdk = 36
        versionCode = major * 1_000_000 + minor * 1_000 + patch
        versionName = version
        ndk {
            // Python 3.14 is only there for 64 bits. The second is for the emulator.
            abiFilters += listOf("arm64-v8a", "x86_64")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// The part of the integration that does not need Home Assistant. It gets empty
// __init__.py files, because that of the integration does.
val sharedPython = layout.buildDirectory.dir("generated/python")
val copySharedPython = tasks.register<Sync>("copySharedPython") {
    val names = rootDir.resolve("shared-modules.txt").readLines().filter { it.isNotBlank() }
    from(integration) {
        include(names.map { "$it.py" })
        into("custom_components/kookhulp")
    }
    into(sharedPython)
    val packages = listOf("custom_components", "custom_components/kookhulp")
    val target = sharedPython.get().asFile
    doLast { packages.forEach { target.resolve("$it/__init__.py").writeText("") } }
}
tasks.configureEach {
    if (name.startsWith("merge") && name.endsWith("PythonSources")) {
        dependsOn(copySharedPython)
    }
}

chaquopy {
    defaultConfig {
        version = "3.14"
        pip {
            install("voluptuous==0.16.0")
            install("tzdata")
        }
    }
    sourceSets {
        getByName("main") { srcDir(sharedPython.get().asFile) }
    }
}

// The screens come from "npm run build:android" in the frontend folder.
val page = file("src/main/assets/app/android.html")
tasks.named("preBuild") {
    doFirst {
        check(page.exists()) { "Run \"npm run build:android\" in the frontend folder first" }
    }
}

dependencies {
    implementation("androidx.activity:activity:1.13.1")
    implementation("androidx.webkit:webkit:1.14.0")
}
