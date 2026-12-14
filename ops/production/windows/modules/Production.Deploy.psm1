Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:ProductionSmokePaths = @(
    '/',
    '/blog',
    '/wfl',
    '/canes-box-tracker',
    '/robots.txt',
    '/sitemap.xml',
    '/favicon.ico',
    '/actuator/health/liveness',
    '/actuator/health/readiness',
    '/.well-known/nodeinfo',
    '/nodeinfo/2.1'
)
$script:CandidateDatabasePattern = '^cbell_candidate_[0-9a-f]{12}_[0-9a-f]{24}$'
$script:FixedProductionRoot = 'C:\ProgramData\christopherbell.dev'

if (-not ('ChristopherBell.Production.BoundedProcessLog' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;

namespace ChristopherBell.Production {
    public sealed class BoundedProcessLog {
        private const int MaximumBytes = 65536;
        private readonly string path;
        private readonly object gate = new object();
        private int captureFailed;
        private int outputTruncated;

        public BoundedProcessLog(string path) { this.path = path; }

        /// <summary>Reports whether an asynchronous process-output write failed.</summary>
        public bool CaptureFailed {
            get { return Interlocked.CompareExchange(ref captureFailed, 0, 0) != 0; }
        }

        /// <summary>Reports whether captured output exceeded the configured byte limit.</summary>
        public bool OutputTruncated {
            get { return Interlocked.CompareExchange(ref outputTruncated, 0, 0) != 0; }
        }

        public void Attach(Process process) {
            process.OutputDataReceived += WriteLine;
            process.ErrorDataReceived += WriteLine;
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
        }

        private void WriteLine(object sender, DataReceivedEventArgs eventArgs) {
            if (String.IsNullOrEmpty(eventArgs.Data)) return;
            try {
                byte[] bytes = Encoding.UTF8.GetBytes("[" + ((Process)sender).Id + "] " +
                    eventArgs.Data + Environment.NewLine);
                lock (gate) {
                    long currentLength = File.Exists(path) ? new FileInfo(path).Length : 0;
                    if (currentLength >= MaximumBytes) {
                        Interlocked.Exchange(ref outputTruncated, 1);
                        return;
                    }
                    int count = (int)Math.Min(bytes.Length, MaximumBytes - currentLength);
                    if (count < bytes.Length) Interlocked.Exchange(ref outputTruncated, 1);
                    using (FileStream stream = new FileStream(path, FileMode.Append,
                        FileAccess.Write, FileShare.Read)) {
                        stream.Write(bytes, 0, count);
                    }
                }
            } catch {
                Interlocked.Exchange(ref captureFailed, 1);
            }
        }
    }
}
'@
}

function Grant-CoordinatedProductionWriterStart {
    param($Config, [string]$MarkerState, [string]$Release, [string]$Purpose)
    $module = Get-Module Production.WriterStart -ErrorAction Stop
    & $module {
        param($Value, $State, $Sha, $Reason)
        Grant-ProductionWriterStartAuthorization `
            -Config $Value -MarkerState $State -Release $Sha -Purpose $Reason
    } $Config $MarkerState $Release $Purpose
}

function Revoke-CoordinatedProductionWriterStart {
    param($Config, [Parameter(Mandatory)]$Authorization)
    $module = Get-Module Production.WriterStart -ErrorAction Stop
    & $module {
        param($Value, $Token)
        Revoke-ProductionWriterStartAuthorization -Config $Value -Authorization $Token
    } $Config $Authorization
}

function Install-CoordinatedProductionWriterStartGuardBundle {
    param([Parameter(Mandatory)]$Config)
    $launcher = Join-Path $PSScriptRoot '..\service\Start-ChristopherBellDev.ps1'
    $modulePath = Join-Path $PSScriptRoot 'Production.WriterStart.psm1'
    $serviceXml = Join-Path $PSScriptRoot '..\service\ChristopherBellDev.xml'
    $installedWinSw = Join-Path $Config.programDataRoot 'service\ChristopherBellDev.exe'
    $winSwSha = Get-ProductionWinSwSha256
    $serviceXmlSha = (Get-FileHash -LiteralPath $serviceXml -Algorithm SHA256).Hash.ToLowerInvariant()
    $writerStartModule = Get-Module Production.WriterStart -ErrorAction Stop
    & $writerStartModule {
        param(
            $Value,
            $Launcher,
            $ModulePath,
            $SourceWinSw,
            $SourceServiceXml,
            $ExpectedWinSw,
            $ExpectedServiceXml
        )
        Publish-ProductionWriterStartGuardBundle `
            -Config $Value `
            -SourceLauncherPath $Launcher `
            -SourceModulePath $ModulePath `
            -SourceWinSwPath $SourceWinSw `
            -SourceServiceXmlPath $SourceServiceXml `
            -ExpectedWinSwSha256 $ExpectedWinSw `
            -ExpectedServiceXmlSha256 $ExpectedServiceXml
    } $Config $launcher $modulePath $installedWinSw $serviceXml $winSwSha $serviceXmlSha
    Assert-ProductionWebsiteServiceBoundary `
        -Root $Config.programDataRoot -Configuration $Config
}

function Set-ProductionWebsiteStartupType {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('Automatic','Disabled')]
        [string]$StartupType
    )

    try {
        Set-Service -Name 'ChristopherBellDev' -StartupType $StartupType -ErrorAction Stop
        $services = @(
            Get-CimInstance -ClassName Win32_Service `
                -Filter "Name='ChristopherBellDev'" -ErrorAction Stop
        )
    } catch {
        throw [System.InvalidOperationException]::new(
            "Failed to set and verify website service startup type $StartupType.",
            $_.Exception)
    }
    $expectedMode = if ($StartupType -eq 'Automatic') { 'Auto' } else { 'Disabled' }
    if ($services.Count -ne 1 -or [string]$services[0].StartMode -cne $expectedMode) {
        throw "Website service startup type $StartupType was not verified."
    }
}

function Ensure-ProductionWriterStartGuardUnderHeldLock {
    param([Parameter(Mandatory)]$Config)
    Assert-ProductionFixedRootBoundary `
        -Config $Config `
        -FixedRoot $script:FixedProductionRoot | Out-Null
    Set-ProductionWebsiteStartupType -StartupType Disabled
    try {
        Stop-ProductionWebsiteService -ProductionPort $Config.productionPort `
            -KeepRecoverySuspended
        Install-CoordinatedProductionWriterStartGuardBundle -Config $Config | Out-Null
        Set-ProductionWebsiteStartupType -StartupType Automatic
    } catch {
        $guardFailure = $_.Exception
        try {
            Set-ProductionWebsiteStartupType -StartupType Disabled
        } catch {
            throw [System.AggregateException]::new(
                'Writer-start guard installation failed and Disabled startup containment could not be verified.',
                [System.Exception[]]@($guardFailure, $_.Exception))
        }
        throw $guardFailure
    }
}

function Read-ProductionReleaseMusicSchema {
    param([Parameter(Mandatory)][string]$Release,
        [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Sha)
    try {
        $value = Get-Content -LiteralPath (Join-Path $Release 'release.json') -Raw `
            -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
        $names = @($value.PSObject.Properties.Name)
        if (-not ($names -ccontains 'sha') -or -not ($names -ccontains 'musicSchema') -or
            $value.sha -isnot [string] -or [string]$value.sha -cne $Sha -or
            $value.musicSchema -isnot [string] -or
            [string]$value.musicSchema -cnotin @('LEGACY','TARGET')) {
            throw 'Invalid release schema metadata.'
        }
        return [string]$value.musicSchema
    } catch {
        throw [System.IO.InvalidDataException]::new(
            'Release Music schema metadata is invalid.', $_.Exception)
    }
}

function Read-ProductionReleaseDomainSchema {
    param(
        [Parameter(Mandatory)][string]$Release,
        [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Sha)
    try {
        $value = Get-Content -LiteralPath (Join-Path $Release 'release.json') -Raw `
            -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
        $names = @($value.PSObject.Properties.Name)
        if (-not ($names -ccontains 'sha') -or
            -not ($names -ccontains 'domainSchema') -or
            $value.sha -isnot [string] -or [string]$value.sha -cne $Sha -or
            $value.domainSchema -isnot [string] -or
            [string]$value.domainSchema -cnotin @('LEGACY','TARGET')) {
            throw 'Invalid release domain schema metadata.'
        }
        return [string]$value.domainSchema
    } catch {
        throw [System.IO.InvalidDataException]::new(
            'Release domain schema metadata is invalid.', $_.Exception)
    }
}

function Get-ProductionReleaseDomainSchema {
    param([Parameter(Mandatory)][string]$SourceTree)
    $gate = Join-Path $SourceTree `
        'website\src\main\java\dev\christopherbell\configuration\mongo\migration\V015RequireDomainCollectionSchema.java'
    if (Test-Path -LiteralPath $gate -PathType Leaf) { return 'TARGET' }
    return 'LEGACY'
}

function Resolve-OriginMainRelease {
    param($Config)
    $fetchArguments = Get-TrustedGitArguments $Config.repositoryPath @('fetch','--prune',$Config.remote,$Config.branch)
    Invoke-CheckedProcess -FilePath 'git.exe' -ArgumentList $fetchArguments -WorkingDirectory $Config.repositoryPath | Out-Null
    $resolveArguments = Get-TrustedGitArguments $Config.repositoryPath @('rev-parse',"$($Config.remote)/$($Config.branch)")
    $sha = (Invoke-CheckedProcess -FilePath 'git.exe' -ArgumentList $resolveArguments -WorkingDirectory $Config.repositoryPath).Trim()
    if ($sha -notmatch '^[0-9a-f]{40}$') { throw 'Fetched origin/main did not resolve to a full Git SHA.' }
    return $sha
}

function Get-ProductionReleaseWorktreePath {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]$Config,
        [Parameter(Mandatory)]
        [ValidatePattern('^[0-9a-f]{40}$')]
        [string]$Sha
    )

    $root = [IO.Path]::GetFullPath((Join-Path $Config.programDataRoot 'worktrees'))
    $worktree = [IO.Path]::GetFullPath((Join-Path $root $Sha))
    $parent = [IO.Path]::GetDirectoryName($worktree)
    if (-not [string]::Equals($parent,$root,[StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path -Leaf $worktree) -cne $Sha) {
        throw 'Production release worktree must be an exact full Git SHA below the worktrees directory.'
    }
    return $worktree
}

function Test-ProductionGitWorktreeRegistered {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]$Config,
        [Parameter(Mandatory)][string]$Worktree
    )

    $arguments = Get-TrustedGitArguments $Config.repositoryPath @('worktree','list','--porcelain')
    $output = Invoke-CheckedProcess 'git.exe' $arguments $Config.repositoryPath
    foreach ($line in $output -split '\r?\n') {
        if (-not $line.StartsWith('worktree ',[StringComparison]::Ordinal)) { continue }
        $registered = [IO.Path]::GetFullPath($line.Substring('worktree '.Length))
        if ([string]::Equals($registered,$Worktree,[StringComparison]::OrdinalIgnoreCase)) {
            return $true
        }
    }
    return $false
}

function Assert-ProductionReleaseWorktreeParent {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]$Config,
        [Parameter(Mandatory)][string]$Worktree
    )

    $root = [IO.Path]::GetFullPath((Join-Path $Config.programDataRoot 'worktrees'))
    $parent = [IO.Path]::GetFullPath((Split-Path -Parent $Worktree))
    if (-not [string]::Equals($parent,$root,[StringComparison]::OrdinalIgnoreCase)) {
        throw 'Production release worktree parent escaped the exact worktrees directory.'
    }
    Assert-ProductionPathNotReparse -Path $root | Out-Null
}

function Remove-UnregisteredProductionReleaseWorktree {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]$Config,
        [Parameter(Mandatory)][string]$Worktree
    )

    Assert-ProductionReleaseWorktreeParent -Config $Config -Worktree $Worktree
    if (Test-ProductionGitWorktreeRegistered -Config $Config -Worktree $Worktree) {
        throw "Production release worktree is already registered; refusing automatic deletion: $Worktree"
    }
    if (-not (Test-Path -LiteralPath $Worktree)) { return }
    Assert-ProductionReleaseWorktreeParent -Config $Config -Worktree $Worktree
    Assert-ProductionTreeNotReparse -Path $Worktree
    Remove-Item -LiteralPath $Worktree -Recurse -Force
    if (Test-Path -LiteralPath $Worktree) {
        throw "Stale production release worktree cleanup did not remove the exact target: $Worktree"
    }
}

function Remove-OwnedProductionReleaseWorktree {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]$Config,
        [Parameter(Mandatory)][string]$Worktree
    )

    Assert-ProductionReleaseWorktreeParent -Config $Config -Worktree $Worktree
    if (Test-ProductionGitWorktreeRegistered -Config $Config -Worktree $Worktree) {
        $arguments = Get-TrustedGitArguments $Config.repositoryPath @(
            'worktree','remove','--force',$Worktree)
        try {
            Invoke-CheckedProcess 'git.exe' $arguments $Config.repositoryPath | Out-Null
        } catch {
            $removeFailure = $_.Exception
            if (Test-ProductionGitWorktreeRegistered -Config $Config -Worktree $Worktree) {
                throw $removeFailure
            }
        }
    }
    if (Test-Path -LiteralPath $Worktree) {
        Assert-ProductionReleaseWorktreeParent -Config $Config -Worktree $Worktree
        Assert-ProductionTreeNotReparse -Path $Worktree
        Remove-Item -LiteralPath $Worktree -Recurse -Force
        if (Test-Path -LiteralPath $Worktree) {
            throw "Owned production release worktree cleanup did not remove the exact target: $Worktree"
        }
    }
}

function New-ReleaseFromOriginMain {
    param(
        $Config,
        [Parameter(Mandatory)]
        [ValidatePattern('^[0-9a-f]{40}$')]
        [string]$Sha
    )
    Assert-ProductionFixedRootBoundary `
        -Config $Config `
        -FixedRoot $script:FixedProductionRoot | Out-Null
    $worktree = Get-ProductionReleaseWorktreePath -Config $Config -Sha $Sha
    $release = Join-Path $Config.programDataRoot "releases\$Sha"
    $staging = "$release.staging"
    if (Test-Path -LiteralPath $release -PathType Container) { return $release }
    New-Item -ItemType Directory -Force (Split-Path -Parent $worktree),(Split-Path -Parent $release) | Out-Null
    Assert-ProductionReleaseWorktreeParent -Config $Config -Worktree $worktree
    $addAttempted = $false
    $addSucceeded = $false
    $operationFailure = $null
    try {
        Remove-UnregisteredProductionReleaseWorktree -Config $Config -Worktree $worktree
        $addAttempted = $true
        $addArguments = Get-TrustedGitArguments $Config.repositoryPath @('worktree','add','--detach',$worktree,$Sha)
        Invoke-CheckedProcess 'git.exe' $addArguments $Config.repositoryPath | Out-Null
        $addSucceeded = $true
        $socketTempDirectory = (Join-Path $env:SystemRoot 'Temp').Replace('\','/')
        $javaToolOptions = @(
            $env:JAVA_TOOL_OPTIONS
            "-Djdk.net.unixdomain.tmpdir=$socketTempDirectory"
        ) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        $environment = @{
            GRADLE_USER_HOME = Join-Path $Config.programDataRoot 'gradle-home'
            NODE_EXE = $Config.nodeExe
            CHRISTOPHERBELL_PRODUCTION_DEPLOYMENT = '1'
            JAVA_TOOL_OPTIONS = $javaToolOptions -join ' '
        }
        Invoke-CheckedProcess (Join-Path $worktree 'gradlew.bat') @('--no-daemon',':website:build') $worktree $environment | Out-Null
        $jars = @(Get-ChildItem (Join-Path $worktree 'website\build\libs') -Filter '*.jar' | Where-Object Name -NotLike '*-plain.jar')
        if ($jars.Count -ne 1) { throw "Expected one executable boot JAR, found $($jars.Count)." }
        if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
        New-Item -ItemType Directory -Force $staging | Out-Null
        Copy-Item -LiteralPath $jars[0].FullName -Destination (Join-Path $staging 'app.jar')
        $musicSchema = if (Test-Path -LiteralPath (Join-Path $worktree `
                'website\src\main\java\dev\christopherbell\configuration\mongo\migration\V014ConsolidateMusicRuntimeState.java') `
                -PathType Leaf) { 'TARGET' } else { 'LEGACY' }
        $domainSchema = Get-ProductionReleaseDomainSchema -SourceTree $worktree
        [ordered]@{
            sha=$Sha
            source="$($Config.remote)/$($Config.branch)"
            builtAt=(Get-Date).ToUniversalTime().ToString('o')
            musicSchema=$musicSchema
            domainSchema=$domainSchema
        } |
            ConvertTo-Json | Set-Content (Join-Path $staging 'release.json') -Encoding utf8
        Move-Item -LiteralPath $staging -Destination $release
        return $release
    } catch {
        $operationFailure = $_.Exception
    } finally {
        $cleanupFailures = [Collections.Generic.List[Exception]]::new()
        if (Test-Path -LiteralPath $staging) {
            try {
                Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction Stop
            } catch {
                [void]$cleanupFailures.Add($_.Exception)
            }
        }
        if ($addAttempted) {
            try {
                if ($addSucceeded) {
                    Remove-OwnedProductionReleaseWorktree -Config $Config -Worktree $worktree
                } else {
                    Remove-UnregisteredProductionReleaseWorktree -Config $Config -Worktree $worktree
                }
            } catch {
                [void]$cleanupFailures.Add($_.Exception)
            }
        }
        try {
            $pruneArguments = Get-TrustedGitArguments $Config.repositoryPath @('worktree','prune')
            Invoke-CheckedProcess 'git.exe' $pruneArguments $Config.repositoryPath | Out-Null
        } catch {
            [void]$cleanupFailures.Add($_.Exception)
        }
        if ($operationFailure -and $cleanupFailures.Count -gt 0) {
            $failures = [Collections.Generic.List[Exception]]::new()
            [void]$failures.Add($operationFailure)
            foreach ($failure in $cleanupFailures) { [void]$failures.Add($failure) }
            throw [AggregateException]::new(
                'Production release creation failed and cleanup did not complete.',
                [Exception[]]$failures.ToArray())
        }
        if ($operationFailure) { throw $operationFailure }
        if ($cleanupFailures.Count -eq 1) { throw $cleanupFailures[0] }
        if ($cleanupFailures.Count -gt 1) {
            throw [AggregateException]::new(
                'Production release cleanup did not complete.',
                [Exception[]]$cleanupFailures.ToArray())
        }
    }
}

function Complete-ProductionCandidateProcessSetup {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][Diagnostics.Process]$Process,
        [Parameter(Mandatory)][string]$CandidateLogPath,
        [scriptblock]$CreateLogWriter = {
            param($path)
            [ChristopherBell.Production.BoundedProcessLog]::new($path)
        }
    )

    $processId = $Process.Id
    try {
        $Process | Add-Member -MemberType NoteProperty -Name CandidateProcessLogPath `
            -Value $CandidateLogPath
        $logWriter = & $CreateLogWriter $CandidateLogPath
        $logWriter.Attach($Process)
        $Process | Add-Member -MemberType NoteProperty -Name CandidateProcessLogWriter `
            -Value $logWriter
        return $Process
    } catch {
        $setupFailure = $_.Exception
        $cleanupFailures = [Collections.Generic.List[Exception]]::new()
        $processExited = $false
        try {
            $processExited = $Process.HasExited
        } catch {
            $cleanupFailures.Add($_.Exception)
        }
        if (-not $processExited) {
            try {
                $Process.Kill($true)
            } catch {
                $cleanupFailures.Add($_.Exception)
            }
        }
        try {
            $processExited = $Process.HasExited
            if (-not $processExited) {
                $processExited = $Process.WaitForExit(5000)
            }
        } catch {
            $cleanupFailures.Add($_.Exception)
        }
        if (-not $processExited) {
            $cleanupFailures.Add([TimeoutException]::new(
                "Candidate process $processId remained alive after bounded setup cleanup."))
        }
        try {
            $Process.Dispose()
        } catch {
            $cleanupFailures.Add($_.Exception)
        }

        if ($cleanupFailures.Count -gt 0) {
            $failures = [Collections.Generic.List[Exception]]::new()
            $failures.Add($setupFailure)
            foreach ($cleanupFailure in $cleanupFailures) {
                $failures.Add($cleanupFailure)
            }
            $survivingProcess = if ($processExited) {
                'No candidate process remains.'
            } else {
                "Candidate process $processId may still be running."
            }
            throw [AggregateException]::new(
                "Candidate process setup failed and cleanup was incomplete. $survivingProcess",
                [Exception[]]$failures.ToArray())
        }
        throw
    }
}

function Start-ProductionJar {
    param($Config, [Parameter(Mandatory)][string]$Release, [int]$Port, [string]$Profiles, [hashtable]$AdditionalEnvironment = @{})
    Assert-ProductionFixedRootBoundary `
        -Config $Config `
        -FixedRoot $script:FixedProductionRoot | Out-Null
    $release = Assert-ReleasePath $Config $Release
    $jar = Join-Path $release 'app.jar'
    if (-not (Test-Path -LiteralPath $jar -PathType Leaf)) { throw "Missing release JAR: $jar" }
    $environment = Read-ProductionEnvironment (Join-Path $Config.programDataRoot 'config\app.env')
    foreach ($entry in $AdditionalEnvironment.GetEnumerator()) {
        if ($entry.Key -cne 'CANDIDATE_PROCESS_LOG_PATH') {
            $environment[$entry.Key] = [string]$entry.Value
        }
    }
    $releaseCommit = Split-Path -Leaf $release
    if ($releaseCommit -notmatch '^[0-9a-f]{40}$') {
        throw 'Production release directory must use a full Git SHA.'
    }
    $environment.GIT_COMMIT = $releaseCommit
    $arguments = @(
        '-Xrs',
        '--enable-native-access=ALL-UNNAMED',
        '-jar',
        $jar,
        "--spring.profiles.active=$Profiles",
        "--server.port=$Port"
    )
    $start = New-ProductionProcessStartInfo `
        -FilePath $Config.javaExe `
        -ArgumentList $arguments `
        -WorkingDirectory $release `
        -Environment $environment `
        -RedirectStandardOutput `
        -RedirectStandardError
    $candidateLogPath = [string]$AdditionalEnvironment['CANDIDATE_PROCESS_LOG_PATH']
    if ([string]::IsNullOrWhiteSpace($candidateLogPath)) {
        throw 'Candidate process log path is required.'
    }
    $process = [Diagnostics.Process]::Start($start)
    return Complete-ProductionCandidateProcessSetup `
        -Process $process `
        -CandidateLogPath $candidateLogPath
}

function Test-ProductionEndpoints {
    param($Config, [int]$Port)
    for ($index = 0; $index -lt $script:ProductionSmokePaths.Count; $index++) {
        $path = $script:ProductionSmokePaths[$index]
        $timeout = if ($index -eq 0 -or $path -eq '/actuator/health/readiness') {
            [timespan]::FromMinutes(3)
        } else {
            [timespan]::FromSeconds(30)
        }
        Wait-HttpStatus `
            -Uri "http://127.0.0.1:$Port$path" `
            -ExpectedStatus 200 `
            -Timeout $timeout | Out-Null
    }
    $body = @{ email=$Config.smokeAccountEmail; password='deployment-smoke-intentionally-invalid' } | ConvertTo-Json
    $response = Invoke-ProductionWebRequest `
        -Uri "http://127.0.0.1:$Port/api/accounts/2024-12-15/login" `
        -Method Post `
        -ContentType 'application/json' `
        -Body $body `
        -TimeoutSec 15
    if ([int]$response.StatusCode -ne 401) { throw "Smoke login expected HTTP 401, received $($response.StatusCode)." }
    if ([string]$response.Content -match 'RESOURCE_NOT_FOUND') { throw 'Smoke account was not found in the configured production database.' }
}

function Test-ProductionPublicEndpoints {
    param($Config)
    $checkCount = 0
    foreach ($publicUrl in @($Config.publicUrls)) {
        $baseUri = [uri]$publicUrl
        foreach ($path in $script:ProductionSmokePaths) {
            $uri = [uri]::new($baseUri, $path.TrimStart('/'))
            Wait-HttpStatus `
                -Uri $uri `
                -ExpectedStatus 200 `
                -Timeout ([timespan]::FromSeconds(30)) | Out-Null
            $checkCount++
        }
    }
    return $checkCount
}

function Assert-ProductionCandidatePortUnused {
    param([Parameter(Mandatory)][ValidateRange(1,65535)][int]$Port)
    $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop |
        Where-Object { [int]$_.LocalPort -eq $Port })
    if ($listeners.Count -ne 0) {
        throw "Candidate port $Port is occupied before candidate start."
    }
}

function Get-ProductionCandidateProcessIdentity {
    param([Parameter(Mandatory)]$Process)
    $Process.Refresh()
    if ($Process.HasExited) { throw 'The candidate process exited before validation.' }
    [pscustomobject][ordered]@{
        pid = [int]$Process.Id
        startTimeUtcTicks = [long]$Process.StartTime.ToUniversalTime().Ticks
    }
}

function Assert-ProductionCandidateProcessOwnsListener {
    param(
        [Parameter(Mandatory)][ValidateRange(1,65535)][int]$Port,
        [Parameter(Mandatory)]$Identity
    )
    $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop |
        Where-Object { [int]$_.LocalPort -eq $Port })
    if ($listeners.Count -ne 1 -or
        [int]$listeners[0].OwningProcess -ne [int]$Identity.pid) {
        throw 'The candidate listener is not owned by the spawned candidate process.'
    }
    $process = Get-Process -Id ([int]$Identity.pid) -ErrorAction Stop
    if ($process.HasExited -or
        [long]$process.StartTime.ToUniversalTime().Ticks -ne
            [long]$Identity.startTimeUtcTicks) {
        throw 'The candidate process identity changed during validation.'
    }
}

function Wait-ProductionCandidateOwnedListener {
    param(
        [Parameter(Mandatory)][ValidateRange(1,65535)][int]$Port,
        [Parameter(Mandatory)]$Identity,
        [ValidateRange(1,300)][int]$TimeoutSeconds = 180
    )
    $watch = [Diagnostics.Stopwatch]::StartNew()
    do {
        try {
            $process = Get-Process -Id ([int]$Identity.pid) -ErrorAction Stop
        } catch {
            if ($_.FullyQualifiedErrorId -like 'NoProcessFoundForGivenId,*') {
                throw "Candidate process $([int]$Identity.pid) exited before binding."
            }
            throw
        }
        if (-not $process) {
            throw "Candidate process $([int]$Identity.pid) exited before binding."
        }
        if ($process.HasExited -or
            [long]$process.StartTime.ToUniversalTime().Ticks -ne
                [long]$Identity.startTimeUtcTicks) {
            throw 'The candidate process exited or changed identity before binding.'
        }
        $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop |
            Where-Object { [int]$_.LocalPort -eq $Port })
        if ($listeners.Count -gt 0) {
            Assert-ProductionCandidateProcessOwnsListener -Port $Port -Identity $Identity
            return $Identity
        }
        Invoke-ProductionHeartbeatIfDue
        Start-Sleep -Milliseconds 100
    } while ($watch.Elapsed.TotalSeconds -lt $TimeoutSeconds)
    throw 'The candidate process did not bind its configured port in time.'
}

function Test-CandidateRelease {
    param(
        $Config,
        [Parameter(Mandatory)][string]$Release,
        [string]$Database,
        [hashtable]$AdditionalEnvironment = @{}
    )
    $environment = @{
        COMMAND_CENTER_SENSOR_LIBRARIES_ENABLED = 'false'
    }
    foreach ($name in $AdditionalEnvironment.Keys) {
        $environment[$name] = $AdditionalEnvironment[$name]
    }
    $environment.APP_DISK_FEATURES_BACKEND_ENABLED = 'false'
    $environment.APP_DISK_FEATURES_FRONTEND_ENABLED = 'false'
    if (-not [string]::IsNullOrWhiteSpace($Database)) {
        $environment.SPRING_MONGODB_DATABASE = $Database
    }
    Assert-ProductionCandidatePortUnused -Port ([int]$Config.candidatePort)
    $logsRoot = Join-Path $Config.programDataRoot 'logs'
    Assert-ProductionPathNotReparse -Path $logsRoot | Out-Null
    $candidateLogsRoot = Join-Path $logsRoot 'candidate'
    if (Test-Path -LiteralPath $candidateLogsRoot -PathType Container) {
        Assert-ProtectedProductionPath -Path $candidateLogsRoot | Out-Null
    } else {
        New-Item -ItemType Directory -Path $candidateLogsRoot -ErrorAction Stop | Out-Null
        Protect-ProductionPath -Path $candidateLogsRoot | Out-Null
    }
    Assert-ProtectedProductionPath -Path $candidateLogsRoot | Out-Null
    $candidateLogPath = Join-Path $candidateLogsRoot ("candidate-{0}.out.log" -f [guid]::NewGuid().ToString('N'))
    $candidateApplicationLogPath = Join-Path $candidateLogsRoot ("candidate-{0}.app.log" -f [guid]::NewGuid().ToString('N'))
    New-Item -ItemType File -Path $candidateLogPath -ErrorAction Stop | Out-Null
    $environment.LOGGING_FILE_NAME = $candidateApplicationLogPath
    $environment.LOGGING_LOGBACK_ROLLINGPOLICY_MAX_FILE_SIZE = '64KB'
    $environment.LOGGING_LOGBACK_ROLLINGPOLICY_MAX_HISTORY = '1'
    $environment.LOGGING_LOGBACK_ROLLINGPOLICY_TOTAL_SIZE_CAP = '64KB'
    $environment.CANDIDATE_PROCESS_LOG_PATH = $candidateLogPath
    $process = Start-ProductionJar -Config $Config -Release $Release -Port $Config.candidatePort -Profiles 'prod,deploy-smoke' -AdditionalEnvironment $environment
    $identity = $null
    $candidateValidated = $false
    $processOutputDrained = $false
    $candidateCleanupFailed = $false
    $candidateFailure = $null
    $exitDetails = $null
    try {
        $identity = Get-ProductionCandidateProcessIdentity -Process $process
        $null = Wait-ProductionCandidateOwnedListener `
            -Port ([int]$Config.candidatePort) -Identity $identity
        Test-ProductionEndpoints -Config $Config -Port $Config.candidatePort
        Assert-ProductionCandidateProcessOwnsListener `
            -Port ([int]$Config.candidatePort) -Identity $identity
        $candidateValidated = $true
    } catch {
        $process.Refresh()
        $exitDetails = if ($process.HasExited) {
            "candidate process $($process.Id) exited with code $($process.ExitCode)"
        } else {
            "candidate process $($process.Id) failed validation"
        }
        $candidateFailure = $_.Exception
    } finally {
        $process.Refresh()
        if (-not $process.HasExited) {
            $current = Get-Process -Id $process.Id -ErrorAction SilentlyContinue
            if ($current -and $identity -and
                [long]$current.StartTime.ToUniversalTime().Ticks -eq
                    [long]$identity.startTimeUtcTicks) {
                Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
            }
        }
        $processOutputDrained = [bool]$process.WaitForExit(10000)
        if ($processOutputDrained) {
            $process.WaitForExit() | Out-Null
        } else {
            $process.Refresh()
            if ($process.HasExited) {
                $process.WaitForExit() | Out-Null
                $processOutputDrained = $true
            }
        }
        if (-not $processOutputDrained) {
            $candidateCleanupFailed = $true
        }
        if ($candidateValidated -and $processOutputDrained) {
            Remove-Item -LiteralPath $candidateLogPath -Force -ErrorAction SilentlyContinue
            $applicationLogPrefix = [IO.Path]::GetFileName($candidateApplicationLogPath)
            Get-ChildItem -LiteralPath $candidateLogsRoot -File -Filter "$applicationLogPrefix*" `
                -ErrorAction SilentlyContinue |
                Remove-Item -Force -ErrorAction SilentlyContinue
        }
    }
    if ($null -ne $candidateFailure -or $candidateCleanupFailed) {
        $captureDetails = ''
        $cleanupDetails = if ($candidateCleanupFailed) {
            " Candidate process $($process.Id) did not exit within the bounded cleanup wait; deployment cannot continue."
        } else {
            ''
        }
        $failureDetails = if ($null -ne $candidateFailure) {
            "Production candidate validation failed: $exitDetails."
        } else {
            'Production candidate cleanup failed.'
        }
        if ($process.PSObject.Properties['CandidateProcessLogWriter']) {
            try {
                if ($process.CandidateProcessLogWriter.CaptureFailed) {
                    $captureDetails = ' Candidate process output capture failed; its log may be incomplete.'
                } elseif ($process.CandidateProcessLogWriter.OutputTruncated) {
                    $captureDetails = ' Candidate process output log reached the 64 KiB limit and is incomplete.'
                } elseif (-not $processOutputDrained) {
                    $captureDetails = ' Candidate process output capture status could not be confirmed.'
                }
            } catch {
                $captureDetails = ' Candidate process output capture status could not be confirmed.'
            }
        }
        throw [InvalidOperationException]::new(
            "$failureDetails$cleanupDetails Candidate output log: $candidateLogPath; application log: $candidateApplicationLogPath.$captureDetails",
            $candidateFailure)
    }
}

function Assert-CandidateDatabaseName {
    param([Parameter(Mandatory)][string]$Database)
    if ($Database -notmatch $script:CandidateDatabasePattern) {
        throw 'Invalid candidate database name.'
    }
    return $Database
}

function New-CandidateDatabaseName {
    param([Parameter(Mandatory)][string]$Sha)
    if ($Sha -notmatch '^[0-9a-f]{40}$') {
        throw 'Candidate database release must use a full Git SHA.'
    }
    $nonce = [guid]::NewGuid().ToString('N').Substring(0, 24)
    return Assert-CandidateDatabaseName "cbell_candidate_$($Sha.Substring(0, 12))_$nonce"
}

function Restore-CandidateDatabaseFromBackup {
    param(
        $Config,
        [Parameter(Mandatory)][string]$Archive,
        [Parameter(Mandatory)][string]$Database
    )
    $database = Assert-CandidateDatabaseName $Database
    $arguments = @(
        '--uri=mongodb://127.0.0.1:27017'
        "--archive=$Archive"
        '--gzip'
        '--drop'
        '--nsFrom=christopherbell.*'
        "--nsTo=$database.*"
    )
    Invoke-CheckedProcess `
        -FilePath (Join-Path $Config.mongoToolsPath 'mongorestore.exe') `
        -ArgumentList $arguments `
        -WorkingDirectory $Config.repositoryPath | Out-Null
}

function Remove-CandidateDatabase {
    param($Config, [Parameter(Mandatory)][string]$Database)
    $database = Assert-CandidateDatabaseName $Database
    $cleanupScript = @'
const candidateDatabase = process.env.CBELL_CANDIDATE_DATABASE;
if (!/^cbell_candidate_[0-9a-f]{12}_[0-9a-f]{24}$/.test(candidateDatabase)) {
  throw new Error('Invalid candidate database name.');
}
const result = db.getSiblingDB(candidateDatabase).dropDatabase();
if (!result.ok) {
  throw new Error('Candidate database cleanup failed.');
}
'@
    Invoke-CheckedProcess `
        -FilePath $Config.mongoShellExe `
        -ArgumentList @(
            '--quiet'
            'mongodb://127.0.0.1:27017/admin'
            '--eval'
            $cleanupScript
        ) `
        -WorkingDirectory $Config.repositoryPath `
        -Environment @{ CBELL_CANDIDATE_DATABASE = $database } | Out-Null
}

function Invoke-CandidateReleaseValidation {
    param(
        $Config,
        [Parameter(Mandatory)][string]$Release,
        [Parameter(Mandatory)][string]$Sha
    )
    $database = New-CandidateDatabaseName -Sha $Sha
    $validationFailure = $null
    $cleanupFailure = $null
    try {
        $archive = New-ProductionBackup
        Restore-CandidateDatabaseFromBackup `
            -Config $Config -Archive $archive -Database $database
        Test-CandidateRelease -Config $Config -Release $Release -Database $database
    } catch {
        $validationFailure = $_.Exception
    } finally {
        try {
            Remove-CandidateDatabase -Config $Config -Database $database
        } catch {
            $cleanupFailure = $_.Exception
        }
    }

    if ($validationFailure -and $cleanupFailure) {
        throw [System.AggregateException]::new(
            'Candidate validation and exact database cleanup both failed.',
            [System.Exception[]]@($validationFailure, $cleanupFailure))
    }
    if ($cleanupFailure) { throw $cleanupFailure }
    if ($validationFailure) { throw $validationFailure }
}

function Invoke-BoundedCheckedProcess {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$ArgumentList = @(),
        [ValidateRange(1,60000)]
        [int]$TimeoutMilliseconds = 5000
    )

    $start = New-ProductionProcessStartInfo `
        -FilePath $FilePath `
        -ArgumentList $ArgumentList `
        -RedirectStandardOutput `
        -RedirectStandardError

    $process = $null
    try {
        $process = [Diagnostics.Process]::Start($start)
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit($TimeoutMilliseconds)) {
            $timeoutFailure = [System.TimeoutException]::new(
                "$([IO.Path]::GetFileName($FilePath)) did not exit within $TimeoutMilliseconds milliseconds.")
            try {
                $killTree = $process.GetType().GetMethod(
                    'Kill',[type[]]@([bool]))
                if ($null -ne $killTree) { $process.Kill($true) }
                else { $process.Kill() }
            } catch {
                throw [System.AggregateException]::new(
                    'A checked process timed out and could not be terminated.',
                    [System.Exception[]]@($timeoutFailure, $_.Exception))
            }
            [void]$process.WaitForExit(1000)
            throw $timeoutFailure
        }

        $stdout = $stdoutTask.GetAwaiter().GetResult()
        [void]$stderrTask.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0) {
            throw "$([IO.Path]::GetFileName($FilePath)) exited with code $($process.ExitCode)."
        }
        return $stdout
    } finally {
        if ($null -ne $process) { $process.Dispose() }
    }
}

function Assert-ProductionWebsiteRecoveryPolicy {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('Suspended','Normal')]
        [string]$Policy,
        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$QueryOutput
    )

    $resetLabelMatches = [regex]::Matches(
        $QueryOutput,
        '(?im)^[ \t]*RESET_PERIOD[ \t]*\(in seconds\)[ \t]*:')
    $resetMatches = [regex]::Matches(
        $QueryOutput,
        '(?im)^[ \t]*RESET_PERIOD[ \t]*\(in seconds\)[ \t]*:[ \t]*(?<Seconds>\d+)[ \t]*\r?$')
    $hasSingleResetField = $resetLabelMatches.Count -eq 1 -and $resetMatches.Count -eq 1
    $resetPeriodSeconds = if ($hasSingleResetField) {
        [int]$resetMatches[0].Groups['Seconds'].Value
    } else {
        $null
    }
    $failureActionFieldMatches = [regex]::Matches(
        $QueryOutput,
        '(?im)^[ \t]*FAILURE_ACTIONS[ \t]*:[ \t]*(?<Value>[^\r\n]*)\r?$')
    $failureActionFieldCount = $failureActionFieldMatches.Count
    $actionMatches = [regex]::Matches(
        $QueryOutput,
        '(?im)^[ \t]*(?:(?<Label>FAILURE_ACTIONS)[ \t]*:[ \t]*)?(?<Action>RESTART|REBOOT|RUN COMMAND)[ \t]*--[ \t]*Delay[ \t]*=[ \t]*(?<Delay>\d+)[ \t]*milliseconds\.[ \t]*\r?$')
    $actualActions = @(
        $actionMatches | ForEach-Object {
            "$($_.Groups['Action'].Value):$($_.Groups['Delay'].Value)"
        }
    )
    $delayLineCount = [regex]::Matches(
        $QueryOutput,
        '(?im)--[ \t]*Delay[ \t]*=').Count

    $expectedResetPeriodSeconds = if ($Policy -eq 'Suspended') { 0 } else { 3600 }
    $matchesExpectedPolicy = if ($Policy -eq 'Suspended') {
        $hasSingleResetField -and
            $failureActionFieldCount -eq 0 -and
            $resetPeriodSeconds -eq $expectedResetPeriodSeconds -and
            $delayLineCount -eq 0 -and
            $actualActions.Count -eq 0
    } else {
        $hasSingleResetField -and
            $failureActionFieldCount -eq 1 -and
            $resetPeriodSeconds -eq $expectedResetPeriodSeconds -and
            $delayLineCount -eq 2 -and
            $actualActions.Count -eq 2 -and
            $actionMatches[0].Groups['Label'].Success -and
            -not $actionMatches[1].Groups['Label'].Success -and
            $actualActions[0] -eq 'RESTART:10000' -and
            $actualActions[1] -eq 'RESTART:30000'
    }
    if (-not $matchesExpectedPolicy) {
        $actualReset = if ($null -eq $resetPeriodSeconds) {
            'unavailable'
        } else {
            [string]$resetPeriodSeconds
        }
        $actualActionSummary = if ($actualActions.Count -eq 0) {
            'none'
        } else {
            $actualActions -join ', '
        }
        $expectedActions = if ($Policy -eq 'Suspended') {
            'none'
        } else {
            'RESTART:10000, RESTART:30000'
        }
        throw [System.InvalidOperationException]::new(
            "$Policy recovery policy verification failed. Expected reset period $expectedResetPeriodSeconds seconds and actions $expectedActions; received reset period $actualReset and actions $actualActionSummary.")
    }
}

function Set-ProductionWebsiteRecoveryPolicy {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('Suspended','Normal')]
        [string]$Policy,
        [ValidateRange(1,60000)]
        [int]$RecoveryCommandTimeoutMilliseconds = 5000
    )

    $actions = if ($Policy -eq 'Normal') {
        'restart/10000/restart/30000'
    } else {
        ''
    }
    $resetPeriodSeconds = if ($Policy -eq 'Normal') { 3600 } else { 0 }
    $phase = if ($Policy -eq 'Normal') { 'restore' } else { 'suspend' }
    try {
        Invoke-BoundedCheckedProcess -FilePath 'sc.exe' -ArgumentList @(
            'failure',
            'ChristopherBellDev',
            'reset=',
            [string]$resetPeriodSeconds,
            'actions=',
            $actions
        ) -TimeoutMilliseconds $RecoveryCommandTimeoutMilliseconds | Out-Null
    } catch {
        throw [System.InvalidOperationException]::new(
            "Failed to $phase website service recovery during mutation: $($_.Exception.Message)",
            $_.Exception)
    }

    $verificationPhase = if ($Policy -eq 'Normal') { 'restored' } else { 'suspended' }
    try {
        $queryOutput = Invoke-BoundedCheckedProcess `
            -FilePath 'sc.exe' `
            -ArgumentList @('qfailure','ChristopherBellDev') `
            -TimeoutMilliseconds $RecoveryCommandTimeoutMilliseconds
    } catch {
        throw [System.InvalidOperationException]::new(
            "Failed to verify $verificationPhase website service recovery: $($_.Exception.Message)",
            $_.Exception)
    }
    Assert-ProductionWebsiteRecoveryPolicy -Policy $Policy -QueryOutput $queryOutput
}

function Assert-ProductionWebsiteStopped {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateRange(1,65535)]
        [int]$ProductionPort,
        [ValidateRange(1,300)]
        [int]$ServiceTimeoutSeconds = 30,
        [ValidateRange(1,60000)]
        [int]$PortTimeoutMilliseconds = 10000
    )

    try {
        $service = Get-Service -Name 'ChristopherBellDev' -ErrorAction Stop
        $service.WaitForStatus(
            [System.ServiceProcess.ServiceControllerStatus]::Stopped,
            [timespan]::FromSeconds($ServiceTimeoutSeconds))
        $service.Refresh()
    } catch {
        throw [System.InvalidOperationException]::new(
            "ChristopherBellDev did not reach Stopped within $ServiceTimeoutSeconds seconds.",
            $_.Exception)
    }
    if ([string]$service.Status -ne 'Stopped') {
        throw "ChristopherBellDev did not reach Stopped within $ServiceTimeoutSeconds seconds."
    }

    $watch = [Diagnostics.Stopwatch]::StartNew()
    do {
        try {
            $listeners = @(
                Get-NetTCPConnection -State Listen -ErrorAction Stop |
                    Where-Object LocalPort -eq $ProductionPort
            )
        } catch {
            throw [System.InvalidOperationException]::new(
                "Failed to inspect production port $ProductionPort.",
                $_.Exception)
        }
        if ($listeners.Count -eq 0) { return }
        if ($watch.ElapsedMilliseconds -ge $PortTimeoutMilliseconds) { break }
        $remaining = $PortTimeoutMilliseconds - [int]$watch.ElapsedMilliseconds
        Start-Sleep -Milliseconds ([Math]::Max(1, [Math]::Min(250, $remaining)))
    } while ($true)

    throw "Production port $ProductionPort remained open after ChristopherBellDev stopped."
}

function Stop-ProductionWebsiteService {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateRange(1,65535)]
        [int]$ProductionPort,
        [ValidateRange(1,300)]
        [int]$ServiceTimeoutSeconds = 30,
        [ValidateRange(1,60000)]
        [int]$PortTimeoutMilliseconds = 10000,
        [ValidateRange(1,60000)]
        [int]$RecoveryCommandTimeoutMilliseconds = 5000,
        [switch]$KeepRecoverySuspended
    )

    $operationFailure = $null
    $restoreFailure = $null
    $suspensionAttempted = $false
    try {
        $suspensionAttempted = $true
        try {
            Set-ProductionWebsiteRecoveryPolicy `
                -Policy Suspended `
                -RecoveryCommandTimeoutMilliseconds $RecoveryCommandTimeoutMilliseconds
        } catch {
            $operationFailure = $_.Exception
        }

        if ($null -eq $operationFailure) {
            $stopFailure = $null
            try {
                Stop-Service -Name 'ChristopherBellDev' -ErrorAction Stop
            } catch {
                $stopFailure = $_.Exception
            }

            try {
                Assert-ProductionWebsiteStopped `
                    -ProductionPort $ProductionPort `
                    -ServiceTimeoutSeconds $ServiceTimeoutSeconds `
                    -PortTimeoutMilliseconds $PortTimeoutMilliseconds
            } catch {
                $stateFailure = $_.Exception
                $operationFailure = if ($stopFailure) {
                    [System.AggregateException]::new(
                        'Website service stop request and postcondition verification failed.',
                        [System.Exception[]]@($stopFailure, $stateFailure))
                } else {
                    $stateFailure
                }
            }
        }
    } finally {
        if ($suspensionAttempted -and -not $KeepRecoverySuspended) {
            try {
                Set-ProductionWebsiteRecoveryPolicy `
                    -Policy Normal `
                    -RecoveryCommandTimeoutMilliseconds $RecoveryCommandTimeoutMilliseconds
            } catch {
                $restoreFailure = $_.Exception
            }
        }
    }

    if ($restoreFailure) {
        if ($operationFailure) {
            throw [System.AggregateException]::new(
                'Website service stop and recovery restoration both failed.',
                [System.Exception[]]@($operationFailure, $restoreFailure))
        }
        throw $restoreFailure
    }
    if ($operationFailure) { throw $operationFailure }
}

function Switch-ProductionRelease {
    param(
        $Config,
        [Parameter(Mandatory)][string]$Release,
        [ValidateSet('TARGET_ACTIVE','TARGET_CUTOVER_IN_PROGRESS','LEGACY_ACTIVE_RECONCILIATION_REQUIRED')]
        [string]$AuthorizationMarkerState,
        [ValidateSet('TARGET_CUTOVER','TARGET_DEPLOY','TARGET_RECONCILIATION','LEGACY_ROLLBACK','LEGACY_RESTORE')]
        [string]$AuthorizationPurpose,
        [ValidatePattern('^$|^[0-9a-f]{40}$')][string]$AuthorizationRelease = '',
        [switch]$KeepRecoverySuspended,
        [switch]$WriterAlreadyStopped
    )
    Assert-ProductionFixedRootBoundary `
        -Config $Config `
        -FixedRoot $script:FixedProductionRoot | Out-Null
    $release = Assert-ReleasePath $Config $Release
    $currentPath = Join-Path $Config.programDataRoot 'current'
    $previousPath = Join-Path $Config.programDataRoot 'previous'
    $old = Get-JunctionTarget $currentPath
    if ($WriterAlreadyStopped) {
        Assert-ProductionWebsiteStopped -ProductionPort $Config.productionPort
    } else {
        Stop-ProductionWebsiteService -ProductionPort $Config.productionPort `
            -KeepRecoverySuspended:$KeepRecoverySuspended
    }
    $liveMigrationStarted = $false
    try {
        if ($old) { Set-AtomicJunction $Config $previousPath $old }
        Set-AtomicJunction $Config $currentPath $release
        $liveMigrationStarted = $true
        $authorization = $null
        if ($AuthorizationPurpose) {
            $authorization = Grant-CoordinatedProductionWriterStart -Config $Config `
                -MarkerState $AuthorizationMarkerState `
                -Release $AuthorizationRelease `
                -Purpose $AuthorizationPurpose
        }
        $startFailure = $null
        try {
            Start-Service ChristopherBellDev
            Test-ProductionEndpoints -Config $Config -Port $Config.productionPort
            Test-ProductionPublicEndpoints -Config $Config | Out-Null
        } catch {
            $startFailure = $_.Exception
        } finally {
            if ($authorization) {
                try {
                    Revoke-CoordinatedProductionWriterStart `
                        -Config $Config -Authorization $authorization
                } catch {
                    if ($startFailure) {
                        throw [System.AggregateException]::new(
                            'Writer start and pending authorization cleanup both failed.',
                            [System.Exception[]]@($startFailure, $_.Exception))
                    }
                    throw
                }
            }
        }
        if ($startFailure) { throw $startFailure }
    } catch {
        $deploymentFailure = $_.Exception
        if ($liveMigrationStarted) {
            $stopFailure = $null
            try {
                Stop-ProductionWebsiteService -ProductionPort $Config.productionPort `
                    -KeepRecoverySuspended:$KeepRecoverySuspended
            } catch {
                $stopFailure = $_.Exception
            }
            if ($stopFailure) {
                throw [System.AggregateException]::new(
                    'Forward-only production migration/cutover failed after the live migration boundary and the website stop postcondition could not be confirmed. Do not restart the prior binary; repair forward with operator intervention.',
                    [System.Exception[]]@($deploymentFailure, $stopFailure))
            }
            throw [System.InvalidOperationException]::new(
                'Forward-only production migration/cutover failed after the live migration boundary. The website is stopped and unready. Repair the live data or deploy a compatible forward release; do not restart the prior binary.',
                $deploymentFailure)
        }
        if ($old) {
            try {
                Stop-ProductionWebsiteService -ProductionPort $Config.productionPort `
                    -KeepRecoverySuspended:$KeepRecoverySuspended
                Set-AtomicJunction $Config $currentPath $old
                Start-Service ChristopherBellDev
                Test-ProductionEndpoints -Config $Config -Port $Config.productionPort
                Test-ProductionPublicEndpoints -Config $Config | Out-Null
            } catch {
                throw [System.AggregateException]::new(
                    'Production deployment and automatic rollback both failed.',
                    [System.Exception[]]@($deploymentFailure, $_.Exception))
            }
        }
        throw $deploymentFailure
    }
}

function Remove-ExpiredReleases {
    param($Config)
    $protected = @(
        Get-JunctionTarget (Join-Path $Config.programDataRoot 'current')
        Get-JunctionTarget (Join-Path $Config.programDataRoot 'previous')
    ) | Where-Object { $_ }
    $direction = Read-ProductionMusicSchemaDirection -Config $Config
    $protectedReleaseNames = @()
    if ($direction) {
        $protected += Join-Path $Config.programDataRoot "releases\$($direction.targetRelease)"
        $protected += Join-Path $Config.programDataRoot "releases\$($direction.legacyRelease)"
        $protectedReleaseNames = @(
            [string]$direction.targetRelease,
            [string]$direction.legacyRelease)
    }
    $releases = @(Get-ChildItem (Join-Path $Config.programDataRoot 'releases') -Directory -ErrorAction Stop | Sort-Object LastWriteTimeUtc -Descending)
    $kept = 0
    foreach ($release in $releases) {
        if ($protected -contains $release.FullName -or
            $protectedReleaseNames -ccontains $release.Name -or
            $kept -lt [int]$Config.releaseRetention) { $kept++; continue }
        Assert-ReleasePath $Config $release.FullName | Out-Null
        Remove-Item -LiteralPath $release.FullName -Recurse -Force
    }
}

function Switch-ProductionReleaseAfterMusicReconciliation {
    param(
        [Parameter(Mandatory)]$Config,
        [Parameter(Mandatory)][string]$Release,
        [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Sha,
        [Parameter(Mandatory)]$Direction
    )
    Assert-ProductionFixedRootBoundary `
        -Config $Config `
        -FixedRoot $script:FixedProductionRoot | Out-Null
    $release = Assert-ReleasePath $Config $Release
    $currentPath = Join-Path $Config.programDataRoot 'current'
    $previousPath = Join-Path $Config.programDataRoot 'previous'
    $old = Get-JunctionTarget $currentPath
    if (-not $old -or (Split-Path -Leaf $old) -cne [string]$Direction.legacyRelease) {
        throw 'The active release does not match the legacy Music schema-direction marker.'
    }

    Ensure-ProductionWriterStartGuardUnderHeldLock -Config $Config | Out-Null
    $copy = $null
    try {
        $copy = Invoke-ProductionMusicRuntimeReconciliationNoLock -Config $Config
        Set-AtomicJunction $Config $previousPath $old
        Set-AtomicJunction $Config $currentPath $release
        Write-ProductionMusicSchemaDirection `
            -Config $Config `
            -State TARGET_ACTIVE `
            -TargetRelease $Sha `
            -LegacyRelease ([string]$Direction.legacyRelease)
        Start-Service ChristopherBellDev
        Test-ProductionEndpoints -Config $Config -Port $Config.productionPort
        Test-ProductionPublicEndpoints -Config $Config | Out-Null
        Set-ProductionWebsiteRecoveryPolicy -Policy Normal
    } catch {
        $deploymentFailure = $_.Exception
        if ($copy -and $copy.backup) {
            $deploymentFailure = [System.InvalidOperationException]::new(
                "Music runtime reconciliation deployment failed; retained backup: $($copy.backup)",
                $deploymentFailure)
        }
        try {
            Stop-ProductionWebsiteService -ProductionPort $Config.productionPort -KeepRecoverySuspended
        } catch {
            throw [System.AggregateException]::new(
                'Music runtime reconciliation deployment failed and the writer stop postcondition also failed.',
                [System.Exception[]]@($deploymentFailure, $_.Exception))
        }
        throw [System.InvalidOperationException]::new(
            'Music runtime reconciliation deployment failed; the writer remains stopped.',
            $deploymentFailure)
    }
}

function Restore-ProductionTargetReleaseAfterFailure {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]$Config,
        [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')]
        [string]$CandidateSha,
        [Parameter(Mandatory)]$OriginalMusicDirection,
        $OriginalDomainDirection
    )

    if ([string]$OriginalMusicDirection.state -cne 'TARGET_ACTIVE') {
        throw 'Target-compatible release restoration requires TARGET_ACTIVE Music direction.'
    }
    Write-Verbose 'Target-release restoration: validating the current and previous release identities.'
    $priorSha = if ($OriginalMusicDirection.PSObject.Properties['version'] -and
        [int]$OriginalMusicDirection.version -eq 2) {
        [string]$OriginalMusicDirection.currentRelease
    } else {
        [string]$OriginalMusicDirection.targetRelease
    }
    if ($priorSha -cnotmatch '^[0-9a-f]{40}$' -or $priorSha -ceq $CandidateSha) {
        throw 'Target-compatible release restoration has an invalid prior release identity.'
    }

    $currentPath = Join-Path $Config.programDataRoot 'current'
    $previousPath = Join-Path $Config.programDataRoot 'previous'
    $current = Get-JunctionTarget $currentPath
    $previous = Get-JunctionTarget $previousPath
    if (-not $current -or (Split-Path -Leaf $current) -cne $CandidateSha -or
        -not $previous -or (Split-Path -Leaf $previous) -cne $priorSha) {
        throw 'Target-compatible release restoration refused unexpected current or previous release identities.'
    }

    $freshMusicDirection = Read-ProductionMusicSchemaDirection -Config $Config
    $freshDomainDirection = Read-ProductionDomainSchemaDirection -Config $Config
    if (-not $freshMusicDirection -or
        [string]$freshMusicDirection.state -cne 'TARGET_ACTIVE') {
        throw 'Target-compatible release restoration refused changed Music schema direction.'
    }
    if ($OriginalMusicDirection.PSObject.Properties['version'] -and
        [int]$OriginalMusicDirection.version -eq 2) {
        foreach ($name in @('targetRelease','legacyRelease','manifestDigest',
                'evidenceDigest','backupIdentity','legacyDropped')) {
            if ($freshMusicDirection.$name -cne $OriginalMusicDirection.$name) {
                throw 'Target-compatible release restoration refused changed domain cutover identity.'
            }
        }
        if ([string]$freshMusicDirection.currentRelease -cnotin @($priorSha,$CandidateSha) -or
            -not $freshDomainDirection -or
            [string]$freshDomainDirection.currentRelease -cne [string]$freshMusicDirection.currentRelease) {
            throw 'Target-compatible release restoration refused changed domain release identity.'
        }
    } else {
        if ($OriginalDomainDirection -or $freshDomainDirection -or
            [string]$freshMusicDirection.legacyRelease -cne [string]$OriginalMusicDirection.legacyRelease -or
            [string]$freshMusicDirection.targetRelease -cnotin @($priorSha,$CandidateSha)) {
            throw 'Target-compatible release restoration refused changed schema direction.'
        }
    }

    foreach ($release in @(@{ Path=$current; Sha=$CandidateSha },@{ Path=$previous; Sha=$priorSha })) {
        Assert-ReleasePath $Config $release.Path | Out-Null
        $musicSchema = Read-ProductionReleaseMusicSchema -Release $release.Path -Sha $release.Sha
        $domainSchema = Read-ProductionReleaseDomainSchema `
            -Release $release.Path -Sha $release.Sha
        if ($musicSchema -cne 'TARGET' -or
            $domainSchema -cne $(if ($OriginalDomainDirection) { 'TARGET' } else { 'LEGACY' })) {
            throw 'Target-compatible release restoration requires matching release schemas.'
        }
    }
    Write-Verbose 'Target-release restoration: both releases have verified compatible schemas.'

    Write-Verbose 'Target-release restoration: suspending service recovery and stopping the writer.'
    Stop-ProductionWebsiteService -ProductionPort $Config.productionPort `
        -KeepRecoverySuspended
    Write-Verbose 'Target-release restoration: service is stopped with recovery suspended.'
    if ($OriginalMusicDirection.PSObject.Properties['version'] -and
        [int]$OriginalMusicDirection.version -eq 2) {
        if ([string]$freshMusicDirection.currentRelease -cne $priorSha) {
            $marker = @{
                Config = $Config
                State = 'TARGET_ACTIVE'
                TargetRelease = [string]$OriginalMusicDirection.targetRelease
                CurrentRelease = $priorSha
                LegacyRelease = [string]$OriginalMusicDirection.legacyRelease
                EvidenceDigest = [string]$OriginalMusicDirection.evidenceDigest
                BackupIdentity = [string]$OriginalMusicDirection.backupIdentity
                LegacyDropped = [bool]$OriginalMusicDirection.legacyDropped
            }
            Write-ProductionDomainSchemaDirection @marker | Out-Null
        }
    } else {
        if ([string]$freshMusicDirection.targetRelease -cne $priorSha) {
            Write-ProductionMusicSchemaDirection `
                -Config $Config `
                -State TARGET_ACTIVE `
                -TargetRelease $priorSha `
                -LegacyRelease ([string]$OriginalMusicDirection.legacyRelease) | Out-Null
        }
    }
    Write-Verbose 'Target-release restoration: schema marker matches the prior release.'
    Write-Verbose 'Target-release restoration: switching to and verifying the prior release.'
    Switch-ProductionRelease $Config $previous `
        -AuthorizationMarkerState TARGET_ACTIVE `
        -AuthorizationPurpose TARGET_DEPLOY `
        -AuthorizationRelease $priorSha `
        -KeepRecoverySuspended `
        -WriterAlreadyStopped
    Write-Verbose 'Target-release restoration: local and public endpoint checks passed.'
    Set-ProductionWebsiteRecoveryPolicy -Policy Normal
    Write-Verbose 'Target-release restoration: normal service recovery is restored.'
}

function Invoke-ProductionTargetReleaseDeployment {
    param(
        [Parameter(Mandatory)]$Config,
        [Parameter(Mandatory)][string]$Release,
        [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Sha,
        [Parameter(Mandatory)]$Direction,
        $DomainDirection
    )

    try {
        Ensure-ProductionWriterStartGuardUnderHeldLock -Config $Config | Out-Null
        Switch-ProductionRelease $Config $Release `
            -AuthorizationMarkerState TARGET_ACTIVE `
            -AuthorizationPurpose TARGET_DEPLOY `
            -AuthorizationRelease $Sha `
            -KeepRecoverySuspended `
            -WriterAlreadyStopped
        if ($Direction.PSObject.Properties['version'] -and
            [int]$Direction.version -eq 2) {
            Write-ProductionDomainSchemaDirection `
                -Config $Config `
                -State TARGET_ACTIVE `
                -TargetRelease ([string]$Direction.targetRelease) `
                -CurrentRelease $Sha `
                -LegacyRelease ([string]$Direction.legacyRelease) `
                -EvidenceDigest ([string]$Direction.evidenceDigest) `
                -BackupIdentity ([string]$Direction.backupIdentity) `
                -LegacyDropped ([bool]$Direction.legacyDropped) | Out-Null
        } else {
            Write-ProductionMusicSchemaDirection `
                -Config $Config `
                -State TARGET_ACTIVE `
                -TargetRelease $Sha `
                -LegacyRelease ([string]$Direction.legacyRelease)
        }
        Set-ProductionWebsiteRecoveryPolicy -Policy Normal
    } catch {
        $failure = $_.Exception
        $rollbackFailure = $null
        try {
            Restore-ProductionTargetReleaseAfterFailure `
                -Config $Config `
                -CandidateSha $Sha `
                -OriginalMusicDirection $Direction `
                -OriginalDomainDirection $DomainDirection
        } catch {
            $rollbackFailure = $_.Exception
        }
        if ($rollbackFailure) {
            try {
                Stop-ProductionWebsiteService -ProductionPort $Config.productionPort `
                    -KeepRecoverySuspended
            } catch {
                throw [System.AggregateException]::new(
                    'Target deployment and prior-release restoration failed, and the writer stop postcondition also failed.',
                    [System.Exception[]]@($failure, $rollbackFailure, $_.Exception))
            }
            throw [System.InvalidOperationException]::new(
                'Target deployment and prior-release restoration failed; the writer remains stopped.',
                [System.AggregateException]::new(
                    'Candidate deployment and guarded prior-release restoration both failed.',
                    [System.Exception[]]@($failure, $rollbackFailure)))
        }
        throw [System.InvalidOperationException]::new(
            'Target deployment failed; the prior target-compatible release was restored.',
            $failure)
    }
}

function Invoke-ProductionDeploy {
    [CmdletBinding()]
    param(
        [switch]$WhatIf,
        [switch]$MusicSchemaCutover,
        [switch]$Automatic,
        [scriptblock]$HeartbeatCallback,
        [ValidateRange(1,3600)][int]$HeartbeatIntervalSeconds = 60
    )
    $config = Read-ProductionConfig (
        Join-Path $script:FixedProductionRoot 'config\deploy.json')
    $guard = Enter-ProductionFixedRootDeploymentLock `
        -Config $config `
        -FixedRoot $script:FixedProductionRoot `
        -EnterLockAction {
            param($LockPath)
            Enter-DeploymentLock -LockPath $LockPath
        }
    $lock = $guard.Lock
    try {
        Set-ProductionHeartbeat `
            -HeartbeatCallback $HeartbeatCallback `
            -HeartbeatIntervalSeconds $HeartbeatIntervalSeconds
        $domainDirection = Read-ProductionDomainSchemaDirection -Config $config
        $direction = Read-ProductionMusicSchemaDirection -Config $config
        if ($domainDirection -and
            [string]$domainDirection.state -eq 'ROLLBACK_IN_PROGRESS') {
            throw ('Deploy is blocked because domain collection rollback is in progress. ' +
                'Keep ChristopherBellDev stopped with recovery suspended and resume ' +
                'mongo-consolidation-rollback under deploy.lock.')
        }
        if ($domainDirection -and
            [string]$domainDirection.state -eq 'LEGACY_ACTIVE_RECONCILIATION_REQUIRED') {
            throw ('Deploy is blocked because guarded domain collection rollback left the ' +
                'legacy schema active. Use mongo-consolidate for a new guarded cutover.')
        }
        if (-not $direction) {
            try {
                $migrationActive = Get-ProductionMusicMigrationActivationNoLock -Config $config
            } catch {
                throw [System.InvalidOperationException]::new(
                    'Deploy is blocked because the Music schema-direction marker is absent and migration activation is unknown.',
                    $_.Exception)
            }
            if ($migrationActive) {
                throw ('Deploy is blocked because the Music schema-direction marker is absent after ' +
                    'migration activation. Restore the protected marker before retrying.')
            }
            if ($Automatic) {
                throw ('Automatic deployment is blocked because the Music schema-direction marker is absent. ' +
                    'Run the protected first-cutover deploy interactively.')
            }
        }
        if ($direction -and
            [string]$direction.state -eq 'TARGET_CUTOVER_IN_PROGRESS') {
            throw ('Deploy is blocked because the first Music schema cutover is incomplete. ' +
                'Keep the writer stopped and complete bounded recovery under deploy.lock.')
        }
        if ($MusicSchemaCutover -and $direction) {
            throw 'First Music schema cutover requires an absent schema-direction marker.'
        }
        if ($Automatic -and $direction -and
            [string]$direction.state -eq 'LEGACY_ACTIVE_RECONCILIATION_REQUIRED') {
            throw ('Automatic deployment is blocked while legacy Music runtime state requires reconciliation. ' +
                'Run the protected deploy command interactively.')
        }
        $legacyRelease = if ($MusicSchemaCutover) {
            Get-JunctionTarget (Join-Path $config.programDataRoot 'current')
        } else { $null }
        if ($MusicSchemaCutover) {
            if (-not $legacyRelease) {
                throw 'First Music schema cutover requires an active legacy release.'
            }
            Assert-ReleasePath $config $legacyRelease | Out-Null
            if ((Split-Path -Leaf $legacyRelease) -notmatch '^[0-9a-f]{40}$') {
                throw 'First Music schema cutover legacy release identity is invalid.'
            }
            $legacyMetadataPath = Join-Path $legacyRelease 'release.json'
            $legacyMetadata = if (Test-Path -LiteralPath $legacyMetadataPath -PathType Leaf) {
                Get-Content -LiteralPath $legacyMetadataPath -Raw | ConvertFrom-Json
            } else { $null }
            if ($legacyMetadata -and
                $legacyMetadata.PSObject.Properties.Name -ccontains 'musicSchema' -and
                [string]$legacyMetadata.musicSchema -cne 'LEGACY') {
                throw 'First Music schema cutover requires a proven legacy active release.'
            }
        } elseif ($direction -and [string]$direction.state -eq 'TARGET_ACTIVE') {
            $active = Get-JunctionTarget (Join-Path $config.programDataRoot 'current')
            $expectedActive = if ($direction.PSObject.Properties['version'] -and
                [int]$direction.version -eq 2) {
                [string]$direction.currentRelease
            } else { [string]$direction.targetRelease }
            if (-not $active -or (Split-Path -Leaf $active) -cne $expectedActive) {
                throw 'The active release does not match the target Music schema-direction marker.'
            }
        }
        $sha = Resolve-OriginMainRelease $config
        if ($WhatIf) { Write-Output "Would deploy $($config.remote)/$($config.branch) at $sha"; return }
        $release = New-ReleaseFromOriginMain $config $sha
        $releaseMusicSchema = Read-ProductionReleaseMusicSchema -Release $release -Sha $sha
        $releaseDomainSchema = Read-ProductionReleaseDomainSchema `
            -Release $release -Sha $sha
        if (-not $domainDirection -and $releaseDomainSchema -eq 'TARGET') {
            throw ('A target domain-schema release requires the guarded ' +
                'mongo-consolidate command. Automatic and ordinary deploy cannot initiate cutover.')
        }
        if ($domainDirection -and $releaseDomainSchema -ne 'TARGET') {
            throw 'An active domain-schema marker requires an exact target-schema release.'
        }
        if (-not $direction -and -not $MusicSchemaCutover) {
            if ($releaseMusicSchema -cne 'LEGACY') {
                throw ('A target-schema release requires the protected first-cutover path with ' +
                    '-MusicSchemaCutover.')
            }
        } elseif ($releaseMusicSchema -cne 'TARGET') {
            throw 'Schema-sensitive deploy requires an exact target-schema release.'
        }
        Invoke-CandidateReleaseValidation -Config $config -Release $release -Sha $sha
        Install-SharedFolderRuntime -ProductionRoot $config.programDataRoot -Configuration $config
        if ($direction -and [string]$direction.state -eq 'LEGACY_ACTIVE_RECONCILIATION_REQUIRED') {
            Switch-ProductionReleaseAfterMusicReconciliation `
                -Config $config `
                -Release $release `
                -Sha $sha `
                -Direction $direction
        } else {
            if ($MusicSchemaCutover) {
                $legacySha = Split-Path -Leaf $legacyRelease
                Ensure-ProductionWriterStartGuardUnderHeldLock -Config $config | Out-Null
                Write-ProductionMusicSchemaDirection `
                    -Config $config `
                    -State TARGET_CUTOVER_IN_PROGRESS `
                    -TargetRelease $sha `
                    -LegacyRelease $legacySha
                try {
                    Switch-ProductionRelease $config $release `
                        -AuthorizationMarkerState TARGET_CUTOVER_IN_PROGRESS `
                        -AuthorizationPurpose TARGET_CUTOVER `
                        -AuthorizationRelease $sha `
                        -KeepRecoverySuspended `
                        -WriterAlreadyStopped
                    Write-ProductionMusicSchemaDirection `
                        -Config $config `
                        -State TARGET_ACTIVE `
                        -TargetRelease $sha `
                        -LegacyRelease $legacySha
                    Set-ProductionWebsiteRecoveryPolicy -Policy Normal
                } catch {
                    $cutoverFailure = $_.Exception
                    try {
                        Stop-ProductionWebsiteService -ProductionPort $config.productionPort `
                            -KeepRecoverySuspended
                    } catch {
                        throw [System.AggregateException]::new(
                            'First Music schema cutover failed and the writer stop postcondition also failed.',
                            [System.Exception[]]@($cutoverFailure, $_.Exception))
                    }
                    throw [System.InvalidOperationException]::new(
                        'First Music schema cutover failed; the writer remains stopped and direction is pending.',
                        $cutoverFailure)
                }
            } elseif ($direction -and [string]$direction.state -eq 'TARGET_ACTIVE') {
                Invoke-ProductionTargetReleaseDeployment `
                    -Config $config `
                    -Release $release `
                    -Sha $sha `
                    -Direction $direction `
                    -DomainDirection $domainDirection
            } else {
                Switch-ProductionRelease $config $release
            }
        }
        Remove-ExpiredReleases $config
    } finally {
        Set-ProductionHeartbeat -HeartbeatCallback $null
        $lock.Dispose()
    }
}

function Confirm-ProductionMusicTargetActive {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')]
        [string]$TargetRelease,
        [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')]
        [string]$LegacyRelease,
        [Parameter(Mandatory)][switch]$MigrationVerified
    )
    if (-not $MigrationVerified) {
        throw 'Target schema-direction initialization requires explicit verified migration confirmation.'
    }
    $config = Read-ProductionConfig (
        Join-Path $script:FixedProductionRoot 'config\deploy.json')
    $guard = Enter-ProductionFixedRootDeploymentLock `
        -Config $config `
        -FixedRoot $script:FixedProductionRoot `
        -EnterLockAction {
            param($LockPath)
            Enter-DeploymentLock -LockPath $LockPath
        }
    $lock = $guard.Lock
    try {
        $existing = Read-ProductionMusicSchemaDirection -Config $config
        if (-not $existing) {
            throw 'Target schema direction cannot be confirmed without a protected marker.'
        }
        if ([string]$existing.state -eq 'LEGACY_ACTIVE_RECONCILIATION_REQUIRED') {
            throw 'Target schema direction cannot be confirmed while legacy reconciliation is required.'
        }
        if ([string]$existing.targetRelease -cne $TargetRelease -or
            [string]$existing.legacyRelease -cne $LegacyRelease) {
            throw 'Target schema-direction confirmation does not match the protected marker.'
        }
        $current = Get-JunctionTarget (Join-Path $config.programDataRoot 'current')
        $previous = Get-JunctionTarget (Join-Path $config.programDataRoot 'previous')
        if (-not $current -or -not $previous -or
            (Split-Path -Leaf $current) -cne $TargetRelease -or
            (Split-Path -Leaf $previous) -cne $LegacyRelease) {
            throw 'Target schema-direction release identity does not match active junctions.'
        }
        $resuming = [string]$existing.state -eq 'TARGET_CUTOVER_IN_PROGRESS'
        try {
            if ($resuming) {
                Ensure-ProductionWriterStartGuardUnderHeldLock -Config $config | Out-Null
                $authorization = Grant-CoordinatedProductionWriterStart -Config $config `
                    -MarkerState TARGET_CUTOVER_IN_PROGRESS `
                    -Release $TargetRelease `
                    -Purpose TARGET_CUTOVER
                $startFailure = $null
                try {
                    Start-Service ChristopherBellDev
                    Test-ProductionEndpoints -Config $config -Port $config.productionPort
                    Test-ProductionPublicEndpoints -Config $config | Out-Null
                } catch {
                    $startFailure = $_.Exception
                } finally {
                    if ($authorization) {
                        try {
                            Revoke-CoordinatedProductionWriterStart `
                                -Config $config -Authorization $authorization
                        } catch {
                            if ($startFailure) {
                                throw [System.AggregateException]::new(
                                    'Pending cutover start and authorization cleanup both failed.',
                                    [System.Exception[]]@($startFailure, $_.Exception))
                            }
                            throw
                        }
                    }
                }
                if ($startFailure) { throw $startFailure }
            } else {
                Test-ProductionEndpoints -Config $config -Port $config.productionPort
                Test-ProductionPublicEndpoints -Config $config | Out-Null
            }
            Write-ProductionMusicSchemaDirection `
                -Config $config `
                -State TARGET_ACTIVE `
                -TargetRelease $TargetRelease `
                -LegacyRelease $LegacyRelease
            Set-ProductionWebsiteRecoveryPolicy -Policy Normal
        } catch {
            $confirmationFailure = $_.Exception
            if ($resuming) {
                try {
                    Stop-ProductionWebsiteService -ProductionPort $config.productionPort `
                        -KeepRecoverySuspended
                } catch {
                    throw [System.AggregateException]::new(
                        'Pending Music cutover confirmation failed and the writer stop postcondition also failed.',
                        [System.Exception[]]@($confirmationFailure, $_.Exception))
                }
                throw [System.InvalidOperationException]::new(
                    'Pending Music cutover confirmation failed; the writer remains stopped.',
                    $confirmationFailure)
            }
            throw $confirmationFailure
        }
    } finally {
        $lock.Dispose()
    }
}

Export-ModuleMember -Function Invoke-ProductionDeploy,Resolve-OriginMainRelease,`
    New-ReleaseFromOriginMain,Start-ProductionJar,Test-ProductionEndpoints,`
    Test-ProductionPublicEndpoints,Test-CandidateRelease,New-CandidateDatabaseName,`
    Restore-CandidateDatabaseFromBackup,Remove-CandidateDatabase,`
    Stop-ProductionWebsiteService,Set-ProductionWebsiteRecoveryPolicy,`
    Ensure-ProductionWriterStartGuardUnderHeldLock,`
    Set-ProductionWebsiteStartupType,Switch-ProductionRelease,`
    Switch-ProductionReleaseAfterMusicReconciliation,Remove-ExpiredReleases,`
    Confirm-ProductionMusicTargetActive
