plugins {
  id("com.android.application") version "8.13.2" apply false
  id("com.android.library") version "8.13.2" apply false
  id("org.jetbrains.kotlin.android") version "2.2.0" apply false
}

// A pnpm patch can move generated Kotlin sources without changing their contents.
// Invalidate incremental compilation when Nitro resolves a different set of source roots.
project(":runtime") {
  tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
    inputs.file(rootProject.file("../.nitro/android/packages.json"))
  }
}
