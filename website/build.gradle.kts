import java.io.File
import java.security.MessageDigest
import java.util.HexFormat
import org.gradle.api.GradleException
import org.gradle.api.file.FileCollection
import org.gradle.api.provider.Provider
import org.gradle.language.base.plugins.LifecycleBasePlugin
import org.gradle.language.jvm.tasks.ProcessResources

plugins {
    id("org.springframework.boot")
    id("io.spring.dependency-management")
    java
}

dependencyManagement {
    imports {
        mavenBom("org.springframework.modulith:spring-modulith-bom:2.2.0")
    }
    dependencies {
        dependency("net.bytebuddy:byte-buddy:1.18.17")
        dependency("net.bytebuddy:byte-buddy-agent:1.18.17")
    }
}

dependencies {
    implementation(project(":cbell-lib"))

    // Spring Boot dependencies
    implementation("org.springframework.boot:spring-boot-starter-actuator")
    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")
    implementation("org.springframework.boot:spring-boot-starter-json")
    implementation("org.springframework.boot:spring-boot-starter-logging")
    implementation("org.springframework.boot:spring-boot-starter-security")
    implementation("org.springframework.boot:spring-boot-starter-mail")
    implementation("org.springframework.boot:spring-boot-starter-thymeleaf")
    implementation("org.springframework.boot:spring-boot-starter-validation")
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("com.fasterxml.jackson.dataformat:jackson-dataformat-yaml")
    implementation("io.projectreactor.netty:reactor-netty-http")
    implementation("io.jsonwebtoken:jjwt-api:0.13.0")
    runtimeOnly("io.jsonwebtoken:jjwt-impl:0.13.0")
    runtimeOnly("io.jsonwebtoken:jjwt-jackson:0.13.0")

    // Shared-folder Windows/Linux native bridges use JNA directly.
    implementation("net.java.dev.jna:jna-platform-jpms:5.19.1")

    implementation("org.springdoc:springdoc-openapi-starter-webmvc-ui:3.3.1")
    implementation("org.webjars:bootstrap:5.3.8")

    // Rate Limiting
    implementation("com.github.vladimir-bukhtoyarov:bucket4j-core:8.0.1")

    // Azure SDK
    implementation("com.azure:azure-data-tables:12.6.2")

    // JSoup
    implementation("org.jsoup:jsoup:1.24.1")

    // MapStruct
    implementation("org.mapstruct:mapstruct:1.7.0")
    annotationProcessor("org.mapstruct:mapstruct-processor:1.7.0")

    // Lombok
    compileOnly("org.projectlombok:lombok:1.18.48")
    annotationProcessor("org.projectlombok:lombok:1.18.48")
    annotationProcessor("org.projectlombok:lombok-mapstruct-binding:0.2.0")

    // Testing
    testImplementation("org.springframework.boot:spring-boot-starter-test")
    testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
    testImplementation("org.springframework.security:spring-security-test")
    testImplementation("org.springframework.modulith:spring-modulith-starter-test")
    testImplementation(testFixtures(project(":cbell-lib")))
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
    testAnnotationProcessor("org.projectlombok:lombok:1.18.48")
    testCompileOnly("org.projectlombok:lombok:1.18.48")
}

val forwardedArchitectureTestSystemProperties = listOf(
    "archunit.freeze.store.default.allowStoreCreation",
    "archunit.freeze.store.default.allowStoreUpdate")

tasks.withType<Test>().configureEach {
    maxHeapSize = "2g"
    maxParallelForks = (Runtime.getRuntime().availableProcessors() / 2).coerceIn(1, 4)
    forwardedArchitectureTestSystemProperties.forEach { propertyName ->
        providers.systemProperty(propertyName).orNull?.let { value ->
            systemProperty(propertyName, value)
        }
    }
}

tasks.register<Test>("fastTest") {
    group = LifecycleBasePlugin.VERIFICATION_GROUP
    description = "Runs fast unit and slice tests without integration or Mongo contract suites."
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath
    exclude(
        "**/*IntegrationTest.class",
        "**/*MongoContractTest.class",
        "**/*MongoTest.class",
        "**/Mongo*ContractTest.class")
}

springBoot {
    buildInfo {
        properties {
            // The release version lives on the root project; without this the website's build
            // info says "unspecified" and /actuator/info cannot identify the running commit.
            version.set(rootProject.version.toString())
        }
    }
}

val staticAssetRoot = file("src/main/resources/static")
val staticAssetFiles = fileTree(staticAssetRoot) {
    exclude("**/.DS_Store")
}

data class StaticAssetFingerprintEntry(
    val relativePath: String,
    val updateDigest: (MessageDigest) -> Unit)

fun staticAssetFingerprint(entries: Iterable<StaticAssetFingerprintEntry>): String {
    val digest = MessageDigest.getInstance("SHA-256")
    entries.sortedBy { it.relativePath }.forEach { asset ->
        digest.update(asset.relativePath.toByteArray(Charsets.UTF_8))
        digest.update(0.toByte())
        val contentDigest = MessageDigest.getInstance("SHA-256")
        asset.updateDigest(contentDigest)
        digest.update(contentDigest.digest())
    }
    return HexFormat.of().formatHex(digest.digest()).take(20)
}

// Freeze the fingerprint on demand so every filtered YAML line uses one calculation.
fun stableStaticAssetFingerprint(source: Provider<String>) =
    objects.property(String::class.java).apply {
        set(source)
        finalizeValueOnRead()
    }

val staticAssetFingerprint = stableStaticAssetFingerprint(providers.provider {
    staticAssetFingerprint(staticAssetFiles.files
        .filter { it.isFile }
        .map { asset ->
            StaticAssetFingerprintEntry(
                asset.relativeTo(staticAssetRoot).invariantSeparatorsPath) { digest ->
                asset.inputStream().use { input ->
                    val buffer = ByteArray(8192)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        digest.update(buffer, 0, count)
                    }
                }
            }
        })
})

val verifyStaticAssetFingerprintSerialization =
    tasks.register("verifyStaticAssetFingerprintSerialization") {
        group = LifecycleBasePlugin.VERIFICATION_GROUP
        description = "Verifies static asset fingerprint records have unambiguous boundaries."

        doLast {
            var calculations = 0
            val stableValue = stableStaticAssetFingerprint(providers.provider {
                calculations++
                "fingerprint-$calculations"
            })
            check(calculations == 0) { "Fingerprint calculation must remain lazy." }
            check(stableValue.get() == "fingerprint-1")
            check(stableValue.get() == "fingerprint-1" && calculations == 1) {
                "Repeated reads must not recalculate the asset fingerprint."
            }

            fun entry(path: String, content: ByteArray) =
                StaticAssetFingerprintEntry(path) { digest -> digest.update(content) }

            val splitFiles = staticAssetFingerprint(listOf(
                entry("a", "x".toByteArray(Charsets.UTF_8)),
                entry("c", "y".toByteArray(Charsets.UTF_8))))
            val shiftedBoundary = staticAssetFingerprint(listOf(
                entry("a", "x".toByteArray(Charsets.UTF_8)
                    + "c".toByteArray(Charsets.UTF_8)
                    + byteArrayOf(0)
                    + "y".toByteArray(Charsets.UTF_8))))

            check(splitFiles != shiftedBoundary) {
                "Static asset fingerprint records must preserve file boundaries."
            }
        }
    }

tasks.named("check") {
    dependsOn(verifyStaticAssetFingerprintSerialization)
}

tasks.named<ProcessResources>("processResources") {
    inputs.files(staticAssetFiles)
        .withPathSensitivity(org.gradle.api.tasks.PathSensitivity.RELATIVE)
    inputs.property("staticAssetFingerprint", staticAssetFingerprint)
    filesMatching("application.yml") {
        filter { line ->
            line.replace("@staticAssetFingerprint@", staticAssetFingerprint.get())
        }
    }
}

val jsTestFiles = fileTree("src/test/js") {
    include("*.test.js")
}

tasks.register<Exec>("jsTest") {
    group = LifecycleBasePlugin.VERIFICATION_GROUP
    description = "Runs browser-side JavaScript tests with Node's built-in test runner."
    workingDir = rootProject.projectDir

    inputs.files(jsTestFiles)
    inputs.dir("src/main/resources/static/js")
    inputs.dir("src/main/resources/static/css")
    inputs.dir("src/main/resources/templates")

    val nodeExecutable = providers.environmentVariable("NODE_EXE").orElse("node")
    val junitReport = layout.buildDirectory.file("test-results/jsTest/results.xml")
    outputs.file(junitReport)

    doFirst {
        val files = jsTestFiles.files.sortedBy { it.name }.map { it.absolutePath }
        if (files.isEmpty()) {
            throw GradleException("No JavaScript tests found under website/src/test/js.")
        }
        val reportFile = junitReport.get().asFile
        reportFile.parentFile.mkdirs()
        commandLine(listOf(
            nodeExecutable.get(),
            "--test",
            "--test-reporter=spec",
            "--test-reporter=junit",
            "--test-reporter-destination=stdout",
            "--test-reporter-destination=${reportFile.absolutePath}") + files)
    }
}

val automationPesterFiles = rootProject.files(
    "ops/local/tests",
    ".github/scripts/tests")
val automationPesterInputs = rootProject.files(
    "ops/local",
    ".github/scripts")
val requiredPesterVersion = "5.9.0"
val pesterReportDirectory = layout.buildDirectory.dir("test-results/automation-pester")
val pwshExecutable = providers.environmentVariable("PWSH_EXE")
    .orElse("C:\\Program Files\\PowerShell\\7\\pwsh.exe")
val isWindowsHost = System.getProperty("os.name").startsWith("Windows", ignoreCase = true)

fun quotedPowerShellPath(path: String): String = "'${path.replace("'", "''")}'"

fun pesterPaths(files: FileCollection): String = files.files
    .sortedBy { it.absolutePath }
    .joinToString(",") { quotedPowerShellPath(it.absolutePath) }

fun requireWindowsExecutable(executable: String, label: String): String {
    if (!System.getProperty("os.name").startsWith("Windows", ignoreCase = true)) {
        throw GradleException(
            "Automation Pester verification requires Windows; run it on a Windows host with PowerShell 7.")
    }
    val candidate = file(executable)
    if (!candidate.isFile) {
        throw GradleException("$label was not found at ${candidate.absolutePath}.")
    }
    return candidate.absolutePath
}

val powerShell7Preamble = """
    ${'$'}ErrorActionPreference = 'Stop'
    if (${'$'}PSVersionTable.PSVersion.Major -lt 7) { throw 'PowerShell 7 or newer is required.' }
""".trimIndent()

/** The PowerShell command that loads the pinned Pester and runs testFiles into an NUnit report. */
fun pesterScript(testFiles: FileCollection, reportFile: File): String =
    powerShell7Preamble + "\n" + """
        try {
            Import-Module Pester -RequiredVersion $requiredPesterVersion -ErrorAction Stop
        } catch {
            throw 'Required Pester $requiredPesterVersion module is unavailable.'
        }
        if ((Get-Module Pester).Version -ne [version]'$requiredPesterVersion') {
            throw 'Required Pester $requiredPesterVersion module failed to load.'
        }
        ${'$'}configuration = New-PesterConfiguration
        ${'$'}configuration.Run.Path = @(${pesterPaths(testFiles)})
        ${'$'}configuration.Run.Exit = ${'$'}true
        ${'$'}configuration.Output.Verbosity = 'Detailed'
        ${'$'}configuration.TestResult.Enabled = ${'$'}true
        ${'$'}configuration.TestResult.OutputFormat = 'NUnitXml'
        ${'$'}configuration.TestResult.OutputPath = ${quotedPowerShellPath(reportFile.absolutePath)}
        Invoke-Pester -Configuration ${'$'}configuration
    """.trimIndent()

val automationPester = tasks.register<Exec>("automationPester") {
    group = LifecycleBasePlugin.VERIFICATION_GROUP
    description = "Runs local candidate and CI script Pester coverage under PowerShell 7."
    workingDir = rootProject.projectDir
    inputs.files(automationPesterFiles, automationPesterInputs)
    val report = pesterReportDirectory.map { it.file("automation-pwsh7.xml") }
    outputs.file(report)
    outputs.upToDateWhen { false }

    doFirst {
        val executable = requireWindowsExecutable(pwshExecutable.get(), "PowerShell 7")
        val reportFile = report.get().asFile
        reportFile.parentFile.mkdirs()
        commandLine(executable, "-NoLogo", "-NoProfile", "-Command", pesterScript(automationPesterFiles, reportFile))
    }
}

tasks.named("check") {
    dependsOn("jsTest")
    if (isWindowsHost) {
        dependsOn(automationPester)
    }
}
