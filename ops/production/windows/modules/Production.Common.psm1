Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:ProductionHeartbeat = $null

function Test-ProductionAbsolutePath {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)

    if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
    return $Path -cmatch '^[A-Za-z]:[\\/]' -or
        $Path -cmatch '^\\\\[^\\/]+[\\/][^\\/]+'
}

function Read-ProductionConfig {
    [CmdletBinding()]
    param([string]$Path = 'C:\ProgramData\christopherbell.dev\config\deploy.json')

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Missing deploy config: $Path"
    }
    $config = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    foreach ($name in 'repositoryPath','remote','branch','programDataRoot','javaExe','nodeExe','mongoToolsPath','mongoShellExe','cloudflaredExe','backupRoot','publicUrl','smokeAccountEmail') {
        if (-not ($config.PSObject.Properties.Name -contains $name) -or
            [string]::IsNullOrWhiteSpace([string]$config.$name)) {
            throw "Missing deploy config value: $name"
        }
    }
    $publicUrlsProperty = $config.PSObject.Properties['publicUrls']
    if (-not $publicUrlsProperty) {
        $canonicalRoot = $null
        $isCanonicalRoot = [uri]::TryCreate(
            [string]$config.publicUrl,
            [UriKind]::Absolute,
            [ref]$canonicalRoot) -and
            $canonicalRoot.Scheme -eq 'https' -and
            $canonicalRoot.AbsolutePath -eq '/' -and
            [string]::IsNullOrEmpty($canonicalRoot.Query) -and
            [string]::IsNullOrEmpty($canonicalRoot.Fragment) -and
            $canonicalRoot.Host.StartsWith('www.', [StringComparison]::OrdinalIgnoreCase)
        if ($isCanonicalRoot) {
            $apexRoot = [UriBuilder]::new($canonicalRoot)
            $apexRoot.Host = $canonicalRoot.Host.Substring(4)
            $config | Add-Member -MemberType NoteProperty -Name 'publicUrls' -Value @(
                $apexRoot.Uri.AbsoluteUri,
                $canonicalRoot.AbsoluteUri
            )
            $publicUrlsProperty = $config.PSObject.Properties['publicUrls']
        }
    }
    $publicUrls = @()
    if ($publicUrlsProperty) { $publicUrls = @($publicUrlsProperty.Value) }
    if ($publicUrls.Count -lt 2) {
        throw 'publicUrls must contain at least two unique absolute HTTPS roots.'
    }
    $normalizedPublicUrls = [Collections.Generic.HashSet[string]]::new(
        [StringComparer]::OrdinalIgnoreCase)
    foreach ($publicUrl in $publicUrls) {
        $parsedPublicUrl = $null
        if (-not [uri]::TryCreate([string]$publicUrl, [UriKind]::Absolute, [ref]$parsedPublicUrl) -or
            $parsedPublicUrl.Scheme -ne 'https' -or
            $parsedPublicUrl.AbsolutePath -ne '/' -or
            -not [string]::IsNullOrEmpty($parsedPublicUrl.Query) -or
            -not [string]::IsNullOrEmpty($parsedPublicUrl.Fragment)) {
            throw 'publicUrls entries must be absolute HTTPS roots without query strings or fragments.'
        }
        if (-not $normalizedPublicUrls.Add($parsedPublicUrl.AbsoluteUri)) {
            throw 'publicUrls entries must be unique.'
        }
    }
    $canonicalPublicUrl = $null
    if (-not [uri]::TryCreate([string]$config.publicUrl, [UriKind]::Absolute, [ref]$canonicalPublicUrl) -or
        -not $normalizedPublicUrls.Contains($canonicalPublicUrl.AbsoluteUri)) {
        throw 'publicUrl must be an absolute URL included in publicUrls.'
    }
    foreach ($name in 'candidatePort','productionPort') {
        $port = [int]$config.$name
        if ($port -lt 1 -or $port -gt 65535) { throw "$name must be between 1 and 65535." }
    }
    $sensorProperty = $config.PSObject.Properties['sensorLibrariesEnabled']
    if (-not $sensorProperty -or $sensorProperty.Value -isnot [bool]) {
        throw 'sensorLibrariesEnabled must be a Boolean.'
    }
    if ([int]$config.candidatePort -eq [int]$config.productionPort) {
        throw 'Candidate and production ports must differ.'
    }
    if ([int]$config.releaseRetention -lt 2) { throw 'releaseRetention must be at least 2.' }
    if ([int]$config.autoDeployPollSeconds -lt 15) { throw 'autoDeployPollSeconds must be at least 15.' }
    if ([int]$config.autoDeployFailureBackoffSeconds -lt [int]$config.autoDeployPollSeconds) {
        throw 'autoDeployFailureBackoffSeconds must not be shorter than the poll interval.'
    }
    if ([string]$config.smokeAccountEmail -eq 'operator@example.com') {
        throw 'smokeAccountEmail must be configured for a real production account.'
    }
    foreach ($name in 'repositoryPath','javaExe','nodeExe','mongoToolsPath','mongoShellExe','cloudflaredExe','backupRoot') {
        if (-not (Test-Path -LiteralPath $config.$name)) { throw "Configured path does not exist: $name" }
    }
    return $config
}

function ConvertTo-NativeProcessArgument {
    [CmdletBinding()]
    param([AllowEmptyString()][Parameter(Mandatory)][string]$Argument)

    if ($Argument.Length -eq 0) { return '""' }
    if ($Argument -notmatch '[\s"]') { return $Argument }

    $escaped = [Text.StringBuilder]::new()
    [void]$escaped.Append('"')
    $backslashCount = 0
    foreach ($character in $Argument.ToCharArray()) {
        if ($character -eq [char]'\') {
            $backslashCount++
            continue
        }
        if ($character -eq [char]'"') {
            [void]$escaped.Append([char]'\', (2 * $backslashCount) + 1)
            [void]$escaped.Append('"')
            $backslashCount = 0
            continue
        }
        if ($backslashCount -gt 0) {
            [void]$escaped.Append([char]'\', $backslashCount)
            $backslashCount = 0
        }
        [void]$escaped.Append($character)
    }
    if ($backslashCount -gt 0) {
        [void]$escaped.Append([char]'\', 2 * $backslashCount)
    }
    [void]$escaped.Append('"')
    return $escaped.ToString()
}

function New-ProductionProcessStartInfo {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$ArgumentList = @(),
        [string]$WorkingDirectory = (Get-Location).Path,
        [hashtable]$Environment = @{},
        [switch]$RedirectStandardOutput,
        [switch]$RedirectStandardError,
        [switch]$CreateNoWindow
    )

    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $FilePath
    $start.WorkingDirectory = $WorkingDirectory
    $start.UseShellExecute = $false
    $start.RedirectStandardOutput = $RedirectStandardOutput
    $start.RedirectStandardError = $RedirectStandardError
    $start.CreateNoWindow = $CreateNoWindow
    $escapedArguments = @(
        $ArgumentList | ForEach-Object { ConvertTo-NativeProcessArgument -Argument $_ }
    )
    $start.Arguments = [string]::Join(' ', $escapedArguments)
    foreach ($entry in $Environment.GetEnumerator()) {
        $start.EnvironmentVariables[$entry.Key] = [string]$entry.Value
    }
    return $start
}

function Invoke-CheckedProcess {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$ArgumentList = @(),
        [string]$WorkingDirectory = (Get-Location).Path,
        [hashtable]$Environment = @{},
        [switch]$IncludeSafeFailureLines
    )
    $start = New-ProductionProcessStartInfo `
        -FilePath $FilePath `
        -ArgumentList $ArgumentList `
        -WorkingDirectory $WorkingDirectory `
        -Environment $Environment `
        -RedirectStandardOutput `
        -RedirectStandardError
    $process = [Diagnostics.Process]::Start($start)
    $stdoutTask = $process.StandardOutput.ReadToEndAsync()
    $stderrTask = $process.StandardError.ReadToEndAsync()
    if ($script:ProductionHeartbeat) {
        while (-not $process.WaitForExit(1000)) {
            Invoke-ProductionHeartbeatIfDue
        }
    } else {
        $process.WaitForExit()
    }
    $stdout = $stdoutTask.GetAwaiter().GetResult()
    $stderr = $stderrTask.GetAwaiter().GetResult()
    if ($process.ExitCode -ne 0) {
        $failure = "$([IO.Path]::GetFileName($FilePath)) exited with code $($process.ExitCode)."
        if ($IncludeSafeFailureLines) {
            $failureDetails = @($stderr -split '\r?\n' | Where-Object {
                $_ -cmatch '^(failureType=[A-Za-z_$][A-Za-z0-9_.$]{0,255}|sqlState=[0-9A-Z]{5})$'
            } | Select-Object -First 8)
            if ($failureDetails.Count -gt 0) {
                throw "$failure`n$($failureDetails -join "`n")"
            }
        }
        throw $failure
    }
    return $stdout
}

function Set-ProductionHeartbeat {
    [CmdletBinding()]
    param(
        [scriptblock]$HeartbeatCallback,
        [ValidateRange(1,3600)][int]$HeartbeatIntervalSeconds = 60
    )
    if (-not $HeartbeatCallback) {
        $script:ProductionHeartbeat = $null
        return
    }
    $script:ProductionHeartbeat = [pscustomobject]@{
        Callback = $HeartbeatCallback
        IntervalSeconds = $HeartbeatIntervalSeconds
        Stopwatch = [Diagnostics.Stopwatch]::StartNew()
    }
}

function Invoke-ProductionHeartbeatIfDue {
    [CmdletBinding()]
    param()
    $heartbeat = $script:ProductionHeartbeat
    if (-not $heartbeat -or
        $heartbeat.Stopwatch.Elapsed.TotalSeconds -lt $heartbeat.IntervalSeconds) {
        return
    }
    $heartbeat.Stopwatch.Restart()
    try { & $heartbeat.Callback | Out-Null } catch { }
}

function Get-NativeMongoDumpArguments {
    param([Parameter(Mandatory)][string]$Archive)
    @('--uri=mongodb://127.0.0.1:27017','--db=christopherbell',"--archive=$Archive",'--gzip')
}

function Get-NativeMongoRestoreDryRunArguments {
    param([Parameter(Mandatory)][string]$Archive)
    @('--uri=mongodb://127.0.0.1:27017',"--archive=$Archive",'--gzip','--dryRun')
}

function New-ProductionBackup {
    $config = Read-ProductionConfig
    New-Item -ItemType Directory -Force $config.backupRoot | Out-Null
    $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
    $archive = Join-Path $config.backupRoot "christopherbell-native-$stamp.archive.gz"
    Invoke-CheckedProcess `
        (Join-Path $config.mongoToolsPath 'mongodump.exe') `
        (Get-NativeMongoDumpArguments $archive) `
        $config.repositoryPath | Out-Null
    if (-not (Test-Path -LiteralPath $archive -PathType Leaf) -or
        (Get-Item -LiteralPath $archive).Length -eq 0) {
        throw 'mongodump failed or created an empty archive.'
    }
    Invoke-CheckedProcess `
        (Join-Path $config.mongoToolsPath 'mongorestore.exe') `
        (Get-NativeMongoRestoreDryRunArguments $archive) `
        $config.repositoryPath | Out-Null
    [ordered]@{
        archive = $archive
        sha256 = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
        createdAt = (Get-Date).ToUniversalTime().ToString('o')
    } | ConvertTo-Json | Set-Content -LiteralPath "$archive.sha256.json" -Encoding utf8
    return $archive
}

function Enter-DeploymentLock {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$LockPath,
        [ValidateRange(0,300)][int]$WaitTimeoutSeconds = 0,
        [ValidateRange(10,5000)][int]$RetryIntervalMilliseconds = 250
    )
    $lockDirectory = Split-Path -Parent $LockPath
    if (-not (Test-Path -LiteralPath $lockDirectory -PathType Container)) {
        throw "Missing deployment lock directory: $lockDirectory"
    }
    Assert-ProductionPathNotReparse -Path $lockDirectory | Out-Null
    if (Test-Path -LiteralPath $LockPath) {
        Assert-ProductionPathNotReparse -Path $LockPath | Out-Null
    }
    $waitTimer = [Diagnostics.Stopwatch]::StartNew()
    $timeoutMilliseconds = [long]$WaitTimeoutSeconds * 1000
    while ($true) {
        try { return [IO.File]::Open($LockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
        catch [IO.IOException] {
            $win32Error = [int]$_.Exception.HResult -band 0xffff
            if ($win32Error -notin 32,33) { throw }
            if ($WaitTimeoutSeconds -eq 0) {
                throw 'Another production operation is already running.'
            }
            $remainingMilliseconds = $timeoutMilliseconds - $waitTimer.ElapsedMilliseconds
            if ($remainingMilliseconds -le 0) {
                throw "Another production operation is still running after waiting $WaitTimeoutSeconds seconds. Retry when it finishes."
            }
            $sleepMilliseconds = [int][Math]::Min(
                $RetryIntervalMilliseconds, $remainingMilliseconds)
            Start-Sleep -Milliseconds $sleepMilliseconds
        }
    }
}

function New-ProtectedProductionAcl {
    [CmdletBinding()]
    param([switch]$Directory)

    $acl = if ($Directory) {
        [Security.AccessControl.DirectorySecurity]::new()
    } else {
        [Security.AccessControl.FileSecurity]::new()
    }
    $administrators = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    $system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    $inheritance = if ($Directory) {
        [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
    } else {
        [Security.AccessControl.InheritanceFlags]::None
    }
    $propagation = [Security.AccessControl.PropagationFlags]::None
    $allow = [Security.AccessControl.AccessControlType]::Allow

    $acl.SetAccessRuleProtection($true, $false)
    $acl.SetOwner($administrators)
    foreach ($identity in $system,$administrators) {
        $rule = [Security.AccessControl.FileSystemAccessRule]::new(
            $identity,
            [Security.AccessControl.FileSystemRights]::FullControl,
            $inheritance,
            $propagation,
            $allow)
        [void]$acl.AddAccessRule($rule)
    }
    return $acl
}

function Assert-ProductionPathNotReparse {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)

    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Protected production path must not contain a reparse point: $Path"
    }
    return $item
}

function Assert-ProductionTreeNotReparse {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)

    Assert-ProductionPathNotReparse -Path $Path | Out-Null
    foreach ($item in Get-ChildItem -LiteralPath $Path -Force -Recurse -ErrorAction Stop) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Protected production tree must not contain a reparse point: $($item.FullName)"
        }
    }
}

function Assert-ProtectedProductionPath {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)

    Assert-ProductionPathNotReparse -Path $Path | Out-Null
    $acl = Get-Acl -LiteralPath $Path -ErrorAction Stop
    if (-not $acl.AreAccessRulesProtected) {
        throw "Protected production path must disable ACL inheritance: $Path"
    }
    $allowed = @('S-1-5-18','S-1-5-32-544')
    $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    if ($allowed -notcontains $owner) {
        throw "Protected production path has an untrusted owner: $Path"
    }
    $rules = @($acl.GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier]))
    if ($rules.Count -ne 2) {
        throw "Protected production path must have exactly two privileged ACL entries: $Path"
    }
    foreach ($rule in $rules) {
        $identity = $rule.IdentityReference.Value
        $fullControl = [Security.AccessControl.FileSystemRights]::FullControl
        if ($allowed -notcontains $identity -or
            $rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
            ($rule.FileSystemRights -band $fullControl) -ne $fullControl) {
            throw "Protected production path grants access outside SYSTEM and Administrators: $Path"
        }
    }
}

function Protect-ProductionPath {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)

    $item = Assert-ProductionPathNotReparse -Path $Path
    $acl = New-ProtectedProductionAcl -Directory:$item.PSIsContainer
    Set-Acl -LiteralPath $Path -AclObject $acl -ErrorAction Stop
    Assert-ProtectedProductionPath -Path $Path
}

function Protect-ProductionTree {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)

    Assert-ProductionTreeNotReparse -Path $Path
    Protect-ProductionPath -Path $Path
    foreach ($item in Get-ChildItem -LiteralPath $Path -Force -Recurse -ErrorAction Stop) {
        Protect-ProductionPath -Path $item.FullName
    }
    Assert-ProtectedProductionTree -Path $Path
}

function Assert-ProtectedProductionTree {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)

    Assert-ProductionTreeNotReparse -Path $Path
    Assert-ProtectedProductionPath -Path $Path
    foreach ($item in Get-ChildItem -LiteralPath $Path -Force -Recurse -ErrorAction Stop) {
        Assert-ProtectedProductionPath -Path $item.FullName
    }
}

function Invoke-ProductionWebRequest {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][uri]$Uri,
        [ValidateSet('Get','Post')][string]$Method = 'Get',
        [string]$ContentType,
        [string]$Body,
        [ValidateRange(1,300)][int]$TimeoutSec = 15,
        [hashtable]$Headers
    )

    $parameters = @{
        Uri = $Uri
        Method = $Method
        TimeoutSec = $TimeoutSec
        UseBasicParsing = $true
    }
    if (-not [string]::IsNullOrEmpty($ContentType)) {
        $parameters.ContentType = $ContentType
    }
    if ($PSBoundParameters.ContainsKey('Body')) { $parameters.Body = $Body }
    if ($PSBoundParameters.ContainsKey('Headers')) { $parameters.Headers = $Headers }

    try {
        return Invoke-WebRequest @parameters
    } catch {
        $errorDetailsProperty = $_.PSObject.Properties['ErrorDetails']
        $errorContent = if ($errorDetailsProperty -and $errorDetailsProperty.Value) {
            [string]$errorDetailsProperty.Value
        } else { '' }
        $responseProperty = $_.Exception.PSObject.Properties['Response']
        if (-not $responseProperty -or $null -eq $responseProperty.Value) { throw }
        $response = $responseProperty.Value
        try {
            $contentProperty = $response.PSObject.Properties['Content']
            $content = if ($contentProperty -and $contentProperty.Value -is [string]) {
                [string]$contentProperty.Value
            } elseif ($contentProperty -and $contentProperty.Value -and
                $contentProperty.Value.PSObject.Methods['ReadAsStringAsync']) {
                try {
                    $contentProperty.Value.ReadAsStringAsync().GetAwaiter().GetResult()
                } catch {
                    $errorContent
                }
            } elseif ($response.PSObject.Methods['GetResponseStream']) {
                $stream = $response.GetResponseStream()
                if ($null -eq $stream) { '' } else {
                    $reader = [IO.StreamReader]::new($stream)
                    try { $reader.ReadToEnd() } finally { $reader.Dispose() }
                }
            } else { $errorContent }
            if ([string]::IsNullOrEmpty([string]$content)) { $content = $errorContent }
            return [pscustomobject]@{
                StatusCode = [int]$response.StatusCode
                Content = [string]$content
            }
        } finally {
            if ($response -is [IDisposable]) { $response.Dispose() }
        }
    }
}

function Wait-HttpStatus {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][uri]$Uri,
        [Parameter(Mandatory)][int]$ExpectedStatus,
        [timespan]$Timeout = [timespan]::FromSeconds(60)
    )
    $deadline = [DateTime]::UtcNow + $Timeout
    do {
        Invoke-ProductionHeartbeatIfDue
        try {
            $response = Invoke-ProductionWebRequest -Uri $Uri -TimeoutSec 5
            if ([int]$response.StatusCode -eq $ExpectedStatus) { return $response }
        } catch { }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Timed out waiting for HTTP $ExpectedStatus from $Uri."
}

function Read-ProductionEnvironment {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing environment file: $Path" }
    $required = @('APP_JWT_SECRET','SPRING_MONGODB_URI')
    $optional = @('APP_MAIL_ENABLED','RESEND_API_KEY','APP_MAIL_FROM','APP_SHARED_FOLDER_ENABLED',
        'CLIENT_IP_TRUSTED_PROXIES',
        'APP_DISK_FEATURES_BACKEND_ENABLED', 'APP_DISK_FEATURES_FRONTEND_ENABLED',
        'APP_MUSIC_ENABLED', 'APP_SHARED_FOLDER_ROOT',
        'APP_SHARED_FOLDER_SYSTEM_ROOT', 'APP_MUSIC_ROOT',
        'APP_MUSIC_ARTWORK_CACHE_ROOT', 'APP_MUSIC_MEDIA_TOOLS_ROOT',
        'APP_MUSIC_METADATA_PRIVATE_ROOT')
    $allowed = @($required) + @($optional)
    $values = @{}
    foreach ($line in Get-Content -LiteralPath $Path) {
        if ([string]::IsNullOrWhiteSpace($line) -or $line.TrimStart().StartsWith('#')) { continue }
        if ($line -notmatch '^([A-Z0-9_]+)=(.*)$') { throw 'Invalid app.env line.' }
        if ($allowed -notcontains $Matches[1]) { throw "Unsupported app.env key: $($Matches[1])" }
        $values[$Matches[1]] = $Matches[2]
    }
    $violations = @()
    foreach ($requiredKey in $required) {
        if (-not $values.ContainsKey($requiredKey) -or
            [string]::IsNullOrWhiteSpace($values[$requiredKey])) {
            $violations += "$requiredKey is required"
        }
    }
    $mailEnabled = if ($values.ContainsKey('APP_MAIL_ENABLED') -and
        $values.APP_MAIL_ENABLED -in @('true','false')) {
        $values.APP_MAIL_ENABLED
    } else { 'true' }
    foreach ($booleanKey in @('APP_MAIL_ENABLED','APP_SHARED_FOLDER_ENABLED',
        'APP_DISK_FEATURES_BACKEND_ENABLED','APP_DISK_FEATURES_FRONTEND_ENABLED','APP_MUSIC_ENABLED')) {
        if ($values.ContainsKey($booleanKey) -and $values[$booleanKey] -notin @('true','false')) {
            $violations += "$booleanKey must be a Boolean"
        }
    }
    if ($values['APP_DISK_FEATURES_BACKEND_ENABLED'] -eq 'true' -and
        ($values['APP_SHARED_FOLDER_ENABLED'] -eq 'true' -or $values['APP_MUSIC_ENABLED'] -eq 'true')) {
        foreach ($rootKey in @('APP_SHARED_FOLDER_ROOT','APP_SHARED_FOLDER_SYSTEM_ROOT')) {
            if (-not $values[$rootKey]) {
                $violations += "$rootKey is required when disk-backed features are enabled"
            }
        }
    }
    foreach ($rootKey in @('APP_SHARED_FOLDER_ROOT','APP_SHARED_FOLDER_SYSTEM_ROOT','APP_MUSIC_ROOT',
        'APP_MUSIC_ARTWORK_CACHE_ROOT','APP_MUSIC_MEDIA_TOOLS_ROOT','APP_MUSIC_METADATA_PRIVATE_ROOT')) {
        if ($values.ContainsKey($rootKey) -and
            (-not $values[$rootKey] -or -not (Test-ProductionAbsolutePath $values[$rootKey]))) {
            $violations += "$rootKey must be an absolute path"
        }
    }
    if ($mailEnabled -eq 'true') {
        foreach ($mailKey in @('APP_MAIL_FROM','RESEND_API_KEY')) {
            if (-not $values.ContainsKey($mailKey) -or
                [string]::IsNullOrWhiteSpace($values[$mailKey])) {
                $violations += "$mailKey is required when mail is enabled"
            }
        }
    }
    if ($values.ContainsKey('APP_JWT_SECRET') -and
        ($values.APP_JWT_SECRET -match '^replace-with-' -or $values.APP_JWT_SECRET.Length -lt 32)) {
        $violations += 'APP_JWT_SECRET must be a non-placeholder value of at least 32 characters'
    }
    if ($mailEnabled -eq 'true' -and $values.ContainsKey('RESEND_API_KEY') -and
        $values.RESEND_API_KEY -eq 're_your_resend_api_key') {
        $violations += 'RESEND_API_KEY must be a non-placeholder value'
    }
    if ($mailEnabled -eq 'true' -and $values.ContainsKey('APP_MAIL_FROM') -and
        $values.APP_MAIL_FROM -eq 'noreply@your-verified-domain.com') {
        $violations += 'APP_MAIL_FROM must be a non-placeholder value'
    }
    if ($violations.Count -gt 0) {
        throw "Invalid app.env configuration: $($violations -join '; ')"
    }
    return $values
}

function Assert-ReleasePath {
    param($Config, [Parameter(Mandatory)][string]$Path)
    $root = [IO.Path]::GetFullPath((Join-Path $Config.programDataRoot 'releases'))
    $candidate = [IO.Path]::GetFullPath($Path)
    if (-not $candidate.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Release path must remain below the releases directory.'
    }
    return $candidate
}

function Get-JunctionTarget {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    $item = Get-Item -LiteralPath $Path -Force
    if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "$Path is not a junction." }
    return [IO.Path]::GetFullPath([string]$item.Target)
}

function Set-AtomicJunction {
    param($Config, [Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][string]$Target)
    $safeTarget = Assert-ReleasePath $Config $Target
    if (-not (Test-Path -LiteralPath $safeTarget -PathType Container)) { throw "Release does not exist: $safeTarget" }
    $temporary = "$Path.next"
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    New-Item -ItemType Junction -Path $temporary -Target $safeTarget | Out-Null
    if (Test-Path -LiteralPath $Path) {
        $old = "$Path.old"
        if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Force }
        Move-Item -LiteralPath $Path -Destination $old
        Move-Item -LiteralPath $temporary -Destination $Path
        Remove-Item -LiteralPath $old -Force
    } else { Move-Item -LiteralPath $temporary -Destination $Path }
}

function Get-TrustedGitArguments {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$RepositoryPath,
        [Parameter(Mandatory)][string[]]$ArgumentList
    )
    $safeDirectory = [IO.Path]::GetFullPath($RepositoryPath).Replace('\','/')
    return @('-c',"safe.directory=$safeDirectory",'-C',$RepositoryPath) + $ArgumentList
}

function Show-ProductionHelp {
    @'
Usage: prod.cmd <command> [-WhatIf]

Commands: install, deploy, status, logs, restart, releases, rollback, backup,
          mongo-inventory, mongo-consolidation-preview, mongo-consolidate,
          mongo-consolidation-rollback, verify-startup, uninstall,
          auto-install, auto-deploy, auto-status, auto-remove, sensor-install,
          sensor-status, sensor-enable, sensor-disable, github-token-install,
          diagnostics

auto-status and diagnostics run without administrator rights. Agents request
restart, backup, verify-startup, redeploy or rollback through ops/requests/
files merged to main; see ops/requests/README.md.
mongo-consolidation-preview is read-only. mongo-consolidate requires
-ConfirmDomainCollectionCutover. mongo-consolidation-rollback requires
-ConfirmDomainCollectionRollback. Automatic deployment never supplies either switch.
github-token-install requires -GitHubTokenPath and stores a verified token so
automatic deployment records Production deployments in GitHub.
'@ | Write-Output
}

Export-ModuleMember -Function Test-ProductionAbsolutePath,Read-ProductionConfig,New-ProductionProcessStartInfo,Invoke-CheckedProcess,Set-ProductionHeartbeat,Invoke-ProductionHeartbeatIfDue,Get-NativeMongoDumpArguments,Get-NativeMongoRestoreDryRunArguments,New-ProductionBackup,Enter-DeploymentLock,New-ProtectedProductionAcl,Assert-ProductionPathNotReparse,Assert-ProductionTreeNotReparse,Assert-ProtectedProductionPath,Protect-ProductionPath,Protect-ProductionTree,Assert-ProtectedProductionTree,Invoke-ProductionWebRequest,Wait-HttpStatus,Read-ProductionEnvironment,Assert-ReleasePath,Get-JunctionTarget,Set-AtomicJunction,Get-TrustedGitArguments,Show-ProductionHelp
