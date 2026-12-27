import java.io.File
import java.security.MessageDigest
import java.util.HexFormat
import org.gradle.api.GradleException
import org.gradle.api.file.FileCollection
import org.gradle.api.provider.Provider
import org.gradle.language.base.plugins.LifecycleBasePlugin
import org.gradle.language.jvm.tasks.ProcessResources
import org.springframework.boot.gradle.tasks.bundling.BootJar

plugins {
    id("org.springframework.boot")
    id("io.spring.dependency-management")
    java
}

val musicTransfer = sourceSets.create("musicTransfer") {
    compileClasspath += sourceSets.main.get().output
    runtimeClasspath += sourceSets.main.get().output
}
val musicTransferTest = sourceSets.create("musicTransferTest") {
    compileClasspath += sourceSets.main.get().output + musicTransfer.output
    runtimeClasspath += sourceSets.main.get().output + musicTransfer.output
}

configurations[musicTransfer.implementationConfigurationName].extendsFrom(configurations.implementation.get())
configurations[musicTransfer.runtimeOnlyConfigurationName].extendsFrom(configurations.runtimeOnly.get())
configurations[musicTransferTest.implementationConfigurationName]
    .extendsFrom(configurations.testImplementation.get())
configurations[musicTransferTest.runtimeOnlyConfigurationName]
    .extendsFrom(configurations.testRuntimeOnly.get())

tasks.register<BootJar>("musicTransferJar") {
    archiveFileName.set("music-transfer.jar")
    targetJavaVersion.set(JavaVersion.VERSION_25)
    mainClass.set("dev.christopherbell.music.transfer.MusicRevisionTransfer")
    classpath(musicTransfer.runtimeClasspath)
}

val testMusicTransfer = tasks.register<Test>("testMusicTransfer") {
    description = "Runs the isolated Music transfer tool tests."
    testClassesDirs = musicTransferTest.output.classesDirs
    classpath = musicTransferTest.runtimeClasspath
    useJUnitPlatform()
}

tasks.named("check") {
    dependsOn(testMusicTransfer)
}

dependencyManagement {
    imports {
        mavenBom("org.springframework.modulith:spring-modulith-bom:2.1.0")
    }
    dependencies {
        dependency("net.bytebuddy:byte-buddy:1.18.11")
        dependency("net.bytebuddy:byte-buddy-agent:1.18.11")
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

    implementation("org.springdoc:springdoc-openapi-starter-webmvc-ui:3.0.3")
    implementation("org.webjars:bootstrap:5.3.8")

    // Rate Limiting
    implementation("com.github.vladimir-bukhtoyarov:bucket4j-core:8.0.1")

    // Azure SDK
    implementation("com.azure:azure-data-tables:12.5.11")

    // JSoup
    implementation("org.jsoup:jsoup:1.23.2")

    // MapStruct
    implementation("org.mapstruct:mapstruct:1.6.3")
    annotationProcessor("org.mapstruct:mapstruct-processor:1.6.3")

    // Lombok
    compileOnly("org.projectlombok:lombok:1.18.46")
    annotationProcessor("org.projectlombok:lombok:1.18.46")
    annotationProcessor("org.projectlombok:lombok-mapstruct-binding:0.2.0")

    // Testing
    testImplementation("org.springframework.boot:spring-boot-starter-test")
    testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
    testImplementation("org.springframework.security:spring-security-test")
    testImplementation("org.springframework.modulith:spring-modulith-starter-test")
    testImplementation(testFixtures(project(":cbell-lib")))
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
    testAnnotationProcessor("org.projectlombok:lombok:1.18.46")
    testCompileOnly("org.projectlombok:lombok:1.18.46")
}

val forwardedArchitectureTestSystemProperties = listOf(
    "archunit.freeze.store.default.allowStoreCreation",
    "archunit.freeze.store.default.allowStoreUpdate")

tasks.withType<Test>().configureEach {
    maxHeapSize = "2g"
    forwardedArchitectureTestSystemProperties.forEach { propertyName ->
        providers.systemProperty(propertyName).orNull?.let { value ->
            systemProperty(propertyName, value)
        }
    }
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

val sharedFolderWorkerPesterFiles = rootProject.files(
    "ops/production/windows/tests/Production.SharedFolderWorker.Tests.ps1")
val sharedFolderOperationsPesterFiles = rootProject.files(
    "ops/production/windows/tests/Production.Install.Tests.ps1",
    "ops/production/windows/tests/Production.Operations.Tests.ps1")
val sharedFolderPesterInputs = rootProject.files(
    "ops/production/windows/modules",
    "ops/production/windows/service",
    "ops/production/windows/config")
val automationPesterFiles = rootProject.files(
    "ops/production/windows/tests/Production.AutoDeploy.Tests.ps1",
    "ops/production/windows/tests/Production.OpsRequests.Tests.ps1",
    "ops/local/tests",
    ".github/scripts/tests")
val automationPesterInputs = rootProject.files(
    "ops/production/windows/modules",
    "ops/local",
    "ops/requests",
    ".github/scripts")
val requiredPesterVersion = "5.9.0"
val pesterReportDirectory = layout.buildDirectory.dir("test-results/shared-folder-pester")
val pwshExecutable = providers.environmentVariable("PWSH_EXE")
    .orElse("C:\\Program Files\\PowerShell\\7\\pwsh.exe")
val windowsPowerShellExecutable = providers.environmentVariable("WINDOWS_POWERSHELL_EXE")
    .orElse("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe")
val isWindowsHost = System.getProperty("os.name").startsWith("Windows", ignoreCase = true)
val productionDeploymentGradleHome = "c:\\programdata\\christopherbell.dev\\gradle-home"

fun isProductionDeploymentBuild(
    marker: String?,
    isWindows: Boolean,
    gradleHome: String): Boolean {
    if (marker != null && marker != "1") {
        throw GradleException("CHRISTOPHERBELL_PRODUCTION_DEPLOYMENT must be exactly 1 when set.")
    }
    val normalizedGradleHome = gradleHome.replace('/', '\\').trimEnd('\\').lowercase()
    return isWindows && normalizedGradleHome == productionDeploymentGradleHome
}

val productionDeploymentBuild = isProductionDeploymentBuild(
    providers.environmentVariable("CHRISTOPHERBELL_PRODUCTION_DEPLOYMENT").orNull,
    isWindowsHost,
    gradle.gradleUserHomeDir.path)

fun quotedPowerShellPath(path: String): String = "'${path.replace("'", "''")}'"

fun pesterPaths(files: FileCollection): String = files.files
    .sortedBy { it.absolutePath }
    .joinToString(",") { quotedPowerShellPath(it.absolutePath) }

fun requireWindowsExecutable(executable: String, label: String): String {
    if (!System.getProperty("os.name").startsWith("Windows", ignoreCase = true)) {
        throw GradleException(
            "Shared-folder Pester verification requires Windows; run it on the production-compatible Windows host.")
    }
    val candidate = file(executable)
    if (!candidate.isFile) {
        throw GradleException("$label was not found at ${candidate.absolutePath}.")
    }
    return candidate.absolutePath
}

/** The PowerShell a Pester task runs under, and the preamble that proves and prepares it. */
enum class PesterHost(val label: String, val preamble: String) {
    POWERSHELL_7("PowerShell 7", """
        ${'$'}ErrorActionPreference = 'Stop'
        if (${'$'}PSVersionTable.PSVersion.Major -lt 7) { throw 'PowerShell 7 or newer is required.' }
    """.trimIndent()),
    // Windows PowerShell 5.1 gets a module path that also finds the PowerShell 7 user modules.
    WINDOWS_POWERSHELL_51("Windows PowerShell 5.1", """
        ${'$'}ErrorActionPreference = 'Stop'
        if (${'$'}PSVersionTable.PSVersion.Major -ne 5 -or
            ${'$'}PSVersionTable.PSVersion.Minor -lt 1) {
            throw 'Windows PowerShell 5.1 is required.'
        }
        ${'$'}documents = [Environment]::GetFolderPath([Environment+SpecialFolder]::MyDocuments)
        ${'$'}coreModules = Join-Path ${'$'}documents 'PowerShell\Modules'
        ${'$'}windowsUserModules = Join-Path ${'$'}documents 'WindowsPowerShell\Modules'
        ${'$'}programModules = Join-Path ${'$'}env:ProgramFiles 'WindowsPowerShell\Modules'
        ${'$'}builtInModules = Join-Path ${'$'}env:WINDIR 'System32\WindowsPowerShell\v1.0\Modules'
        ${'$'}env:PSModulePath = @(
            ${'$'}coreModules,
            ${'$'}windowsUserModules,
            ${'$'}programModules,
            ${'$'}builtInModules) -join ';'
    """.trimIndent())
}

/** The PowerShell command that loads the pinned Pester and runs testFiles into an NUnit report. */
fun pesterScript(host: PesterHost, testFiles: FileCollection, reportFile: File): String =
    host.preamble + "\n" + """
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

fun registerPesterTask(
    name: String,
    summary: String,
    host: PesterHost,
    testFiles: FileCollection,
    inputFiles: FileCollection,
    reportName: String
) = tasks.register<Exec>(name) {
    group = LifecycleBasePlugin.VERIFICATION_GROUP
    description = summary
    workingDir = rootProject.projectDir
    inputs.files(testFiles, inputFiles)
    val report = pesterReportDirectory.map { it.file(reportName) }
    outputs.file(report)
    outputs.upToDateWhen { false }

    doFirst {
        val executableSetting = when (host) {
            PesterHost.POWERSHELL_7 -> pwshExecutable
            PesterHost.WINDOWS_POWERSHELL_51 -> windowsPowerShellExecutable
        }
        val executable = requireWindowsExecutable(executableSetting.get(), host.label)
        val reportFile = report.get().asFile
        reportFile.parentFile.mkdirs()
        commandLine(executable, "-NoLogo", "-NoProfile", "-Command", pesterScript(host, testFiles, reportFile))
    }
}

val sharedFolderWorkerPester = registerPesterTask(
    "sharedFolderWorkerPester",
    "Runs shared-folder media-worker Pester coverage under PowerShell 7.",
    PesterHost.POWERSHELL_7, sharedFolderWorkerPesterFiles, sharedFolderPesterInputs, "worker-pwsh7.xml")
val sharedFolderOperationsPwshPester = registerPesterTask(
    "sharedFolderOperationsPwshPester",
    "Runs shared-folder installer and operations Pester coverage under PowerShell 7.",
    PesterHost.POWERSHELL_7, sharedFolderOperationsPesterFiles, sharedFolderPesterInputs, "operations-pwsh7.xml")
val automationPester = registerPesterTask(
    "automationPester",
    "Runs automatic-deployment, local candidate and CI script Pester coverage under PowerShell 7.",
    PesterHost.POWERSHELL_7, automationPesterFiles, automationPesterInputs, "automation-pwsh7.xml")
val sharedFolderOperationsWindowsPowerShellPester = registerPesterTask(
    "sharedFolderOperationsWindowsPowerShellPester",
    "Runs installer and operations compatibility coverage under Windows PowerShell 5.1.",
    PesterHost.WINDOWS_POWERSHELL_51, sharedFolderOperationsPesterFiles, sharedFolderPesterInputs,
    "operations-powershell51.xml")

val windowsPesterVerification = listOf(
    sharedFolderWorkerPester,
    sharedFolderOperationsPwshPester,
    sharedFolderOperationsWindowsPowerShellPester)

tasks.register("sharedFolderVerification") {
    group = LifecycleBasePlugin.VERIFICATION_GROUP
    description = "Runs shared-folder Java, browser, worker, and operations regression coverage."
    dependsOn(tasks.named("test"), tasks.named("jsTest"))
    dependsOn(windowsPesterVerification)
}

tasks.named("check") {
    dependsOn("jsTest")
    if (isWindowsHost && !productionDeploymentBuild) {
        dependsOn(windowsPesterVerification)
        dependsOn(automationPester)
    }
}

val verifyProductionDeploymentBuildContext = tasks.register("verifyProductionDeploymentBuildContext") {
    group = LifecycleBasePlugin.VERIFICATION_GROUP
    description = "Verifies that only the protected Windows deployment context can omit Pester."
    doLast {
        val productionHome = "C:\\ProgramData\\christopherbell.dev\\gradle-home"
        check(isProductionDeploymentBuild(null, true, productionHome))
        check(isProductionDeploymentBuild("1", true, "$productionHome\\"))
        check(!isProductionDeploymentBuild(null, false, productionHome))
        check(!isProductionDeploymentBuild(null, true, "C:\\Gradle"))
        check(!isProductionDeploymentBuild("1", false, productionHome))
        check(!isProductionDeploymentBuild("1", true, "C:\\Gradle"))
        check(!isProductionDeploymentBuild(
            "1", true, "A:\\scratch\\christopherbell.dev\\gradle-home"))
        val invalidMarker = runCatching {
            isProductionDeploymentBuild("true", true, productionHome)
        }.exceptionOrNull()
        check(invalidMarker is GradleException)
    }
}

tasks.named("check") { dependsOn(verifyProductionDeploymentBuildContext) }
