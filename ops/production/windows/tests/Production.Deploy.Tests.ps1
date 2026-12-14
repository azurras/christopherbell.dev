Import-Module (Join-Path $PSScriptRoot '..\modules\Production.Common.psm1') -Global -Force
Import-Module (Join-Path $PSScriptRoot '..\modules\Production.WriterStart.psm1') -Global -Force
Import-Module (Join-Path $PSScriptRoot '..\modules\Production.Install.psm1') -Global -Force
Import-Module (Join-Path $PSScriptRoot '..\modules\Production.MusicRuntime.psm1') -Global -Force
Import-Module (Join-Path $PSScriptRoot '..\modules\Production.SharedFolder.psm1') -Global -Force
Import-Module (Join-Path $PSScriptRoot '..\modules\Production.Deploy.psm1') -Force

Describe 'native Windows deployment' {
    InModuleScope Production.Deploy {
        BeforeEach {
            New-Item -ItemType Directory -Path (Join-Path $TestDrive 'logs') `
                -Force | Out-Null
            Mock Assert-ProductionFixedRootBoundary {
                [pscustomobject]@{ Root='C:\ProgramData\christopherbell.dev' }
            }
            Mock Enter-ProductionFixedRootDeploymentLock {
                [pscustomobject]@{
                    Lock = Enter-DeploymentLock `
                        -LockPath 'C:\ProgramData\christopherbell.dev\locks\deploy.lock'
                }
            }
            Mock Read-ProductionMusicSchemaDirection {
                [pscustomobject]@{ state='TARGET_ACTIVE'; targetRelease=$target; legacyRelease=$legacy }
            }
            Mock Read-ProductionReleaseMusicSchema { 'TARGET' }
            Mock Read-ProductionDomainSchemaDirection { $null }
            Mock Read-ProductionReleaseDomainSchema { 'LEGACY' }
            Mock Ensure-ProductionWriterStartGuardUnderHeldLock { }
            Mock Revoke-CoordinatedProductionWriterStart { }
        }
        BeforeAll {
            $script:ensureGuardImplementation =
                (Get-Command Ensure-ProductionWriterStartGuardUnderHeldLock).ScriptBlock
            function Get-TestExceptionMessages {
                param([System.Exception]$Exception)

                $messages = @($Exception.Message)
                if ($Exception -is [System.AggregateException]) {
                    $messages += @(
                        $Exception.Flatten().InnerExceptions |
                            ForEach-Object { $_.Message }
                    )
                } elseif ($null -ne $Exception.InnerException) {
                    $messages += $Exception.InnerException.Message
                }
                return $messages
            }

            function New-ServiceStateStub {
                param(
                    [string]$Status = 'Stopped',
                    [switch]$WaitFails
                )
                $service = [pscustomobject]@{
                    Status = $Status
                    WaitFails = [bool]$WaitFails
                }
                $service | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value {
                    param($ExpectedStatus, $Timeout)
                    $null = $ExpectedStatus
                    $null = $Timeout
                    if ($this.WaitFails) {
                        throw [System.TimeoutException]::new('simulated service wait timeout')
                    }
                    $this.Status = 'Stopped'
                }
                $service | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
                return $service
            }

            function New-RecoveryPolicyQueryOutput {
                param(
                    [ValidateSet('Suspended','Normal')]
                    [string]$Policy,
                    [Nullable[int]]$ResetPeriodSeconds
                )

                $effectiveResetPeriodSeconds = if ($null -ne $ResetPeriodSeconds) {
                    [int]$ResetPeriodSeconds
                } elseif ($Policy -eq 'Suspended') {
                    0
                } else {
                    3600
                }
                $failureActions = if ($Policy -eq 'Normal') {
                    @(
                        'FAILURE_ACTIONS              : RESTART -- Delay = 10000 milliseconds.',
                        '                               RESTART -- Delay = 30000 milliseconds.'
                    )
                } else {
                    @()
                }
                return @(
                    '[SC] QueryServiceConfig2 SUCCESS',
                    '',
                    'SERVICE_NAME: ChristopherBellDev',
                    "        RESET_PERIOD (in seconds)    : $effectiveResetPeriodSeconds",
                    '        REBOOT_MESSAGE               :',
                    '        COMMAND_LINE                 :'
                ) + $failureActions -join [Environment]::NewLine
            }

            function Invoke-RecoveryCommandDouble {
                param($FilePath, $ArgumentList, $TimeoutMilliseconds)
                $null = $FilePath
                $null = $TimeoutMilliseconds
                $command = [string]$ArgumentList[0]
                if ($command -eq 'failure') {
                    $policy = if ([string]::IsNullOrEmpty([string]$ArgumentList[-1])) {
                        'Suspended'
                    } else {
                        'Normal'
                    }
                    [void]$script:recoveryCommands.Add("failure:$($ArgumentList[-1])")
                    $mode = if ($policy -eq 'Suspended') {
                        $script:suspendedRecoveryMode
                    } else {
                        $script:normalRecoveryMode
                    }
                    if ($mode -eq 'MutationFailure') {
                        throw "simulated $($policy.ToLowerInvariant()) mutation failure"
                    }
                    if ($mode -eq 'MutationTimeout') {
                        throw [System.TimeoutException]::new(
                            "simulated $($policy.ToLowerInvariant()) mutation timeout")
                    }
                    $script:configuredRecoveryPolicy = $policy
                    $script:configuredRecoveryResetPeriodSeconds = [int]$ArgumentList[3]
                    return ''
                }
                if ($command -eq 'qfailure') {
                    [void]$script:recoveryCommands.Add('qfailure')
                    $mode = if ($script:configuredRecoveryPolicy -eq 'Suspended') {
                        $script:suspendedRecoveryMode
                    } else {
                        $script:normalRecoveryMode
                    }
                    if ($mode -eq 'QueryFailure') {
                        throw "simulated $($script:configuredRecoveryPolicy.ToLowerInvariant()) query failure"
                    }
                    if ($mode -eq 'QueryTimeout') {
                        throw [System.TimeoutException]::new(
                            "simulated $($script:configuredRecoveryPolicy.ToLowerInvariant()) query timeout")
                    }
                    if ($mode -eq 'Mismatch') {
                        $oppositePolicy = if ($script:configuredRecoveryPolicy -eq 'Normal') {
                            'Suspended'
                        } else {
                            'Normal'
                        }
                        return New-RecoveryPolicyQueryOutput -Policy $oppositePolicy
                    }
                    if ($mode -eq 'ResetMismatch') {
                        return New-RecoveryPolicyQueryOutput `
                            -Policy $script:configuredRecoveryPolicy `
                            -ResetPeriodSeconds 42
                    }
                    if ($mode -eq 'DuplicateReset') {
                        return @(
                            New-RecoveryPolicyQueryOutput `
                                -Policy $script:configuredRecoveryPolicy `
                                -ResetPeriodSeconds $script:configuredRecoveryResetPeriodSeconds
                            '        RESET_PERIOD (in seconds)    : 42'
                        ) -join [Environment]::NewLine
                    }
                    if ($mode -eq 'DuplicateFailureActions') {
                        return @(
                            New-RecoveryPolicyQueryOutput `
                                -Policy $script:configuredRecoveryPolicy `
                                -ResetPeriodSeconds $script:configuredRecoveryResetPeriodSeconds
                            '        FAILURE_ACTIONS              : RESUME'
                        ) -join [Environment]::NewLine
                    }
                    return New-RecoveryPolicyQueryOutput `
                        -Policy $script:configuredRecoveryPolicy `
                        -ResetPeriodSeconds $script:configuredRecoveryResetPeriodSeconds
                }
                throw "Unexpected recovery command: $command"
            }
        }

        It 'accepts the Windows-normalized suspended policy with reset period zero' {
            $queryOutput = New-RecoveryPolicyQueryOutput `
                -Policy Suspended -ResetPeriodSeconds 0

            {
                Assert-ProductionWebsiteRecoveryPolicy `
                    -Policy Suspended -QueryOutput $queryOutput
            } | Should -Not -Throw
        }

        It 'rejects a nonzero reset period for suspended recovery' {
            $queryOutput = New-RecoveryPolicyQueryOutput `
                -Policy Suspended -ResetPeriodSeconds 42

            {
                Assert-ProductionWebsiteRecoveryPolicy `
                    -Policy Suspended -QueryOutput $queryOutput
            } | Should -Throw '*Expected reset period 0*received reset period 42*'
        }

        It 'rejects reset period zero for normal recovery' {
            $queryOutput = New-RecoveryPolicyQueryOutput `
                -Policy Normal -ResetPeriodSeconds 0

            {
                Assert-ProductionWebsiteRecoveryPolicy `
                    -Policy Normal -QueryOutput $queryOutput
            } | Should -Throw '*Expected reset period 3600*received reset period 0*'
        }

        It 'accepts one labeled normal restart followed by one unlabeled restart' {
            $queryOutput = New-RecoveryPolicyQueryOutput -Policy Normal

            {
                Assert-ProductionWebsiteRecoveryPolicy `
                    -Policy Normal -QueryOutput $queryOutput
            } | Should -Not -Throw
        }

        It 'rejects an alternate deploy root before lock, marker, database, candidate, junction, or service effects' {
            Mock Read-ProductionConfig {
                [pscustomobject]@{
                    programDataRoot='C:\attacker-controlled-root'
                    productionPort=8080
                }
            }
            Mock Enter-ProductionFixedRootDeploymentLock {
                if ($FixedRoot -cne 'C:\ProgramData\christopherbell.dev') {
                    throw 'trusted fixed-root provenance was not used'
                }
                throw 'Production root boundary is not guarded. Run guarded prod install before retrying.'
            }
            Mock Enter-DeploymentLock { throw 'unsafe config-derived lock was reached' }
            Mock Read-ProductionMusicSchemaDirection { throw 'marker read must not run' }
            Mock New-ProductionBackup { throw 'database effect must not run' }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { throw 'candidate effect must not run' }
            Mock Set-AtomicJunction { throw 'junction effect must not run' }
            Mock Start-Service { throw 'service effect must not run' }

            { Invoke-ProductionDeploy } |
                Should -Throw '*Run guarded prod install before retrying*'

            Should -Invoke Enter-DeploymentLock -Times 0
            Should -Invoke Read-ProductionMusicSchemaDirection -Times 0
            Should -Invoke New-ProductionBackup -Times 0
            Should -Invoke Invoke-CandidateReleaseValidation -Times 0
            Should -Invoke Set-AtomicJunction -Times 0
            Should -Invoke Start-Service -Times 0
        }

        It 'rejects an alternate root before every direct writer start seam' -TestCases @(
            @{
                Seam = 'candidate process'
                Invoke = {
                    Start-ProductionJar `
                        -Config $config `
                        -Release 'C:\attacker-controlled\releases\0123456789abcdef0123456789abcdef01234567' `
                        -Port 8081 `
                        -Profiles 'prod'
                }
            }
            @{
                Seam = 'release switch'
                Invoke = {
                    Switch-ProductionRelease `
                        -Config $config `
                        -Release 'C:\attacker-controlled\releases\0123456789abcdef0123456789abcdef01234567'
                }
            }
            @{
                Seam = 'reconciliation switch'
                Invoke = {
                    Switch-ProductionReleaseAfterMusicReconciliation `
                        -Config $config `
                        -Release 'C:\attacker-controlled\releases\0123456789abcdef0123456789abcdef01234567' `
                        -Sha '0123456789abcdef0123456789abcdef01234567' `
                        -Direction ([pscustomobject]@{
                            legacyRelease = '89abcdef0123456789abcdef0123456789abcdef'
                        })
                }
            }
        ) {
            param($Seam, $Invoke)

            $config = [pscustomobject]@{
                programDataRoot = 'C:\attacker-controlled'
                productionPort = 8080
            }
            Mock Assert-ProductionFixedRootBoundary {
                if ($FixedRoot -cne 'C:\ProgramData\christopherbell.dev') {
                    throw "wrong fixed root reached for $Seam"
                }
                throw ('Production root boundary is not guarded. ' +
                    'Run guarded prod install before retrying.')
            }
            Mock Assert-ReleasePath { throw 'release was reached' }
            Mock Read-ProductionEnvironment { throw 'environment was reached' }
            Mock Get-JunctionTarget { throw 'junction was reached' }
            Mock Set-AtomicJunction { throw 'junction mutation was reached' }
            Mock Invoke-ProductionMusicRuntimeReconciliationNoLock { throw 'database was reached' }
            Mock Start-Service { throw 'service was reached' }

            { & $Invoke } | Should -Throw '*Run guarded prod install before retrying*'
            Should -Invoke Assert-ProductionFixedRootBoundary -Times 1 -Exactly
            Should -Invoke Assert-ReleasePath -Times 0 -Exactly
            Should -Invoke Read-ProductionEnvironment -Times 0 -Exactly
            Should -Invoke Get-JunctionTarget -Times 0 -Exactly
            Should -Invoke Set-AtomicJunction -Times 0 -Exactly
            Should -Invoke Invoke-ProductionMusicRuntimeReconciliationNoLock -Times 0 -Exactly
            Should -Invoke Start-Service -Times 0 -Exactly
        }

        It 'sets and verifies the exact website service startup type' -ForEach @(
            @{ StartupType='Disabled'; ExpectedMode='Disabled' },
            @{ StartupType='Automatic'; ExpectedMode='Auto' }
        ) {
            $script:actualStartMode = if ($StartupType -eq 'Disabled') { 'Auto' } else { 'Disabled' }
            Mock Set-Service {
                $script:actualStartMode = if ($StartupType -eq 'Disabled') { 'Disabled' } else { 'Auto' }
            }
            Mock Get-CimInstance {
                [pscustomobject]@{ Name='ChristopherBellDev'; StartMode=$script:actualStartMode }
            }

            { Set-ProductionWebsiteStartupType -StartupType $StartupType } |
                Should -Not -Throw

            $script:actualStartMode | Should -Be $ExpectedMode
        }

        It 'fails before publication when the Disabled startup type cannot be verified' {
            Mock Set-Service { }
            Mock Get-CimInstance {
                [pscustomobject]@{ Name='ChristopherBellDev'; StartMode='Auto' }
            }

            { Set-ProductionWebsiteStartupType -StartupType Disabled } |
                Should -Throw '*startup type*Disabled*not verified*'
        }

        It 'rejects contradictory duplicate reset-period fields' {
            $queryOutput = @(
                New-RecoveryPolicyQueryOutput -Policy Suspended
                '        RESET_PERIOD (in seconds)    : 42'
            ) -join [Environment]::NewLine

            {
                Assert-ProductionWebsiteRecoveryPolicy `
                    -Policy Suspended -QueryOutput $queryOutput
            } | Should -Throw '*Suspended recovery policy verification failed*'
        }

        It 'rejects an empty failure-actions field for suspended recovery' {
            $queryOutput = @(
                New-RecoveryPolicyQueryOutput -Policy Suspended
                '        FAILURE_ACTIONS              :'
            ) -join [Environment]::NewLine

            {
                Assert-ProductionWebsiteRecoveryPolicy `
                    -Policy Suspended -QueryOutput $queryOutput
            } | Should -Throw '*Suspended recovery policy verification failed*'
        }

        It 'rejects an unrecognized failure-actions field for suspended recovery' {
            $queryOutput = @(
                New-RecoveryPolicyQueryOutput -Policy Suspended
                '        FAILURE_ACTIONS              : RESUME'
            ) -join [Environment]::NewLine

            {
                Assert-ProductionWebsiteRecoveryPolicy `
                    -Policy Suspended -QueryOutput $queryOutput
            } | Should -Throw '*Suspended recovery policy verification failed*'
        }

        It 'allows three minutes for readiness while checking every local public-delivery route' {
            Mock Wait-HttpStatus { 200 }
            Mock Invoke-ProductionWebRequest {
                [pscustomobject]@{ StatusCode = 401; Content = '{"code":"UNAUTHORIZED"}' }
            }
            $configuration = [pscustomobject]@{ smokeAccountEmail = 'admin@example.com' }

            Test-ProductionEndpoints -Config $configuration -Port 8080

            $expectedPaths = @(
                '/', '/blog', '/wfl', '/canes-box-tracker', '/robots.txt', '/sitemap.xml',
                '/favicon.ico', '/actuator/health/liveness', '/actuator/health/readiness',
                '/.well-known/nodeinfo', '/nodeinfo/2.1'
            )
            Should -Invoke Wait-HttpStatus -Times $expectedPaths.Count -Exactly -ParameterFilter {
                ([uri]$Uri).AbsolutePath -in $expectedPaths -and
                    $ExpectedStatus -eq 200
            }
            Should -Invoke Wait-HttpStatus -Times 1 -Exactly -ParameterFilter {
                ([uri]$Uri).AbsolutePath -eq '/' -and $Timeout.TotalSeconds -eq 180
            }
            Should -Invoke Wait-HttpStatus -Times 1 -Exactly -ParameterFilter {
                ([uri]$Uri).AbsolutePath -eq '/actuator/health/readiness' -and
                    $Timeout.TotalSeconds -eq 180
            }
            Should -Invoke Wait-HttpStatus -Times ($expectedPaths.Count - 2) -Exactly -ParameterFilter {
                ([uri]$Uri).AbsolutePath -notin @('/', '/actuator/health/readiness') -and
                    $Timeout.TotalSeconds -eq 30
            }
        }

        It 'exports a public endpoint verifier for every configured hostname' {
            Get-Command Test-ProductionPublicEndpoints -ErrorAction SilentlyContinue |
                Should -Not -BeNullOrEmpty
        }

        It 'checks the complete route matrix for every configured public hostname' {
            Mock Wait-HttpStatus { 200 }
            $configuration = [pscustomobject]@{
                publicUrls = @('https://christopherbell.dev/','https://www.christopherbell.dev/')
            }

            $count = Test-ProductionPublicEndpoints -Config $configuration

            $count | Should -Be 22
            Should -Invoke Wait-HttpStatus -Times 22 -Exactly -ParameterFilter {
                ([uri]$Uri).Scheme -eq 'https' -and
                    ([uri]$Uri).Host -in @('christopherbell.dev','www.christopherbell.dev') -and
                    $ExpectedStatus -eq 200 -and
                    $Timeout.TotalSeconds -eq 30
            }
        }

        It 'binds the production release SHA to the application asset version' {
            $sha = '0123456789abcdef0123456789abcdef01234567'
            $release = Join-Path $TestDrive "releases\$sha"
            $script:capturedEnvironment = $null
            Mock Assert-ReleasePath { $release }
            Mock Test-Path { $true }
            Mock Read-ProductionEnvironment { @{ APP_JWT_SECRET='test' } }
            Mock New-ProductionProcessStartInfo {
                param($FilePath, $ArgumentList, $WorkingDirectory, $Environment)
                $script:capturedEnvironment = $Environment.Clone()
                $start = [Diagnostics.ProcessStartInfo]::new()
                $start.FileName = (Get-Process -Id $PID).Path
                $start.Arguments = '-NoLogo -NoProfile -Command "[Console]::Write((''x'' * 70000))"'
                $start.UseShellExecute = $false
                $start.RedirectStandardOutput = $true
                $start.RedirectStandardError = $true
                return $start
            }
            $configuration = [pscustomobject]@{
                programDataRoot = $TestDrive
                javaExe = (Get-Process -Id $PID).Path
            }

            $candidateProcessLog = Join-Path $TestDrive 'candidate-process.out.log'
            $process = Start-ProductionJar `
                -Config $configuration -Release $release -Port 8081 -Profiles 'prod' `
                -AdditionalEnvironment @{ CANDIDATE_PROCESS_LOG_PATH=$candidateProcessLog }
            $process.WaitForExit(10000) | Out-Null
            $process.WaitForExit() | Out-Null
            $process.CandidateProcessLogPath | Should -Be $candidateProcessLog
            (Get-Item -LiteralPath $candidateProcessLog).Length |
                Should -BeLessOrEqual 65536
            $process.CandidateProcessLogWriter.CaptureFailed | Should -BeFalse
            $process.CandidateProcessLogWriter.OutputTruncated | Should -BeTrue

            $script:capturedEnvironment.GIT_COMMIT | Should -Be $sha
            $script:capturedEnvironment.Contains('CANDIDATE_PROCESS_LOG_PATH') |
                Should -BeFalse
        }

        It 'records bounded process-log write failures without throwing from output callbacks' {
            $failedLogPath = Join-Path $TestDrive 'unwritable-process-log'
            New-Item -ItemType Directory -Path $failedLogPath | Out-Null
            $start = [Diagnostics.ProcessStartInfo]::new()
            $start.FileName = (Get-Process -Id $PID).Path
            $start.Arguments = '-NoLogo -NoProfile -Command "[Console]::Write(''capture failure test'')"'
            $start.UseShellExecute = $false
            $start.RedirectStandardOutput = $true
            $start.RedirectStandardError = $true
            $process = [Diagnostics.Process]::Start($start)
            $writer = [ChristopherBell.Production.BoundedProcessLog]::new($failedLogPath)

            try {
                $writer.Attach($process)
                $process.WaitForExit(10000) | Out-Null
                $process.WaitForExit() | Out-Null

                $writer.CaptureFailed | Should -BeTrue
            } finally {
                if (-not $process.HasExited) {
                    $process.Kill()
                    $process.WaitForExit() | Out-Null
                }
                $process.Dispose()
            }
        }

        It 'stops a started candidate when process-log setup fails' {
            $powerShellPath = (Get-Command pwsh.exe).Source
            $childProcess = Start-Process -FilePath $powerShellPath `
                -ArgumentList @('-NoLogo','-NoProfile','-Command','Start-Sleep -Seconds 10') `
                -PassThru -WindowStyle Hidden
            $childProcessId = $childProcess.Id
            $candidateLogPath = Join-Path $TestDrive 'candidate-process-setup-failure.log'
            $startedAt = [DateTimeOffset]::UtcNow
            $setupFailure = [InvalidOperationException]::new(
                'Simulated process-log setup failure.')
            try {
                $observedFailure = $null
                try {
                    InModuleScope 'Production.Deploy' `
                        -Parameters @{
                            process = $childProcess
                            logPath = $candidateLogPath
                            setupFailure = $setupFailure
                        } {
                        Complete-ProductionCandidateProcessSetup `
                            -Process $process `
                            -CandidateLogPath $logPath `
                            -CreateLogWriter { throw $setupFailure }
                    }
                } catch {
                    $observedFailure = $_.Exception
                }

                [object]::ReferenceEquals($observedFailure, $setupFailure) | Should -BeTrue
                Get-Process -Id $childProcessId -ErrorAction SilentlyContinue |
                    Should -BeNullOrEmpty
                ([DateTimeOffset]::UtcNow - $startedAt).TotalSeconds |
                    Should -BeLessThan 5
            } finally {
                $remainingProcess = Get-Process -Id $childProcessId -ErrorAction SilentlyContinue
                if ($remainingProcess) {
                    Stop-Process -Id $childProcessId -Force
                    Wait-Process -Id $childProcessId -Timeout 3 -ErrorAction SilentlyContinue
                }
                $childProcess.Dispose()
            }
        }

        It 'bounds checked processes that do not exit' {
            $slowPowerShell = (Get-Process -Id $PID).Path
            $watch = [Diagnostics.Stopwatch]::StartNew()

            {
                Invoke-BoundedCheckedProcess `
                    -FilePath $slowPowerShell `
                    -ArgumentList @('-NoProfile','-Command','Start-Sleep -Seconds 10') `
                    -TimeoutMilliseconds 100
            } | Should -Throw '*did not exit within 100 milliseconds*'

            $watch.Elapsed | Should -BeLessThan ([timespan]::FromSeconds(5))
        }

        Context 'controlled website service stop' {
            BeforeEach {
                $script:configuredRecoveryPolicy = 'Normal'
                $script:configuredRecoveryResetPeriodSeconds = 3600
                $script:suspendedRecoveryMode = $null
                $script:normalRecoveryMode = $null
                $script:recoveryCommands = [System.Collections.Generic.List[string]]::new()
                Mock Invoke-BoundedCheckedProcess {
                    param($FilePath, $ArgumentList, $TimeoutMilliseconds)
                    Invoke-RecoveryCommandDouble @PSBoundParameters
                }
                Mock Invoke-CheckedProcess {
                    param($FilePath, $ArgumentList)
                    Invoke-RecoveryCommandDouble @PSBoundParameters
                }
                Mock Stop-Service { throw 'unexpected real stop seam reached' }
                Mock Get-Service { throw 'unexpected real service query seam reached' }
                Mock Get-NetTCPConnection { throw 'unexpected real TCP query seam reached' }
                Mock Start-Service { throw 'unexpected real start seam reached' }
                Mock Set-AtomicJunction { throw 'unexpected real junction seam reached' }
                Mock Test-ProductionEndpoints { throw 'unexpected real endpoint seam reached' }
            }

        It 'accepts the WinSW stop exception only after stopped service and closed port postconditions pass' {
            Mock Stop-Service { throw 'simulated WinSW invalid handle failure' }
            Mock Get-Service { New-ServiceStateStub }
            Mock Get-NetTCPConnection { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080 -PortTimeoutMilliseconds 1
            } | Should -Not -Throw

            ($script:recoveryCommands -join '|') | Should -Be (
                'failure:|qfailure|failure:restart/10000/restart/30000|qfailure')
            Should -Invoke Invoke-BoundedCheckedProcess -Times 4 -Exactly -ParameterFilter {
                $FilePath -eq 'sc.exe' -and $TimeoutMilliseconds -eq 5000
            }
            Should -Invoke Invoke-BoundedCheckedProcess -Times 1 -Exactly -ParameterFilter {
                $ArgumentList[0] -eq 'failure' -and
                $ArgumentList[1] -eq 'ChristopherBellDev' -and
                $ArgumentList[2] -eq 'reset=' -and
                $ArgumentList[3] -eq '0' -and
                $ArgumentList[4] -eq 'actions=' -and
                [string]::IsNullOrEmpty([string]$ArgumentList[5])
            }
            Should -Invoke Invoke-BoundedCheckedProcess -Times 1 -Exactly -ParameterFilter {
                $ArgumentList[0] -eq 'failure' -and
                $ArgumentList[1] -eq 'ChristopherBellDev' -and
                $ArgumentList[2] -eq 'reset=' -and
                $ArgumentList[3] -eq '3600' -and
                $ArgumentList[4] -eq 'actions=' -and
                $ArgumentList[5] -eq 'restart/10000/restart/30000'
            }
            Should -Invoke Invoke-BoundedCheckedProcess -Times 2 -Exactly -ParameterFilter {
                $ArgumentList.Count -eq 2 -and
                $ArgumentList[0] -eq 'qfailure' -and
                $ArgumentList[1] -eq 'ChristopherBellDev'
            }
        }

        It 'preserves stop request and failed postcondition causes in order' {
            Mock Stop-Service { throw 'simulated WinSW invalid handle failure' }
            Mock Get-Service { New-ServiceStateStub -Status Running -WaitFails }

            $failure = try {
                Stop-ProductionWebsiteService -ProductionPort 8080 -ServiceTimeoutSeconds 1
                $null
            } catch {
                $_.Exception
            }

            $failure.GetType().FullName | Should -Be 'System.AggregateException'
            @($failure.InnerExceptions).Count | Should -Be 2
            $failure.InnerExceptions[0].Message | Should -Be 'simulated WinSW invalid handle failure'
            $failure.InnerExceptions[1].Message | Should -Match '^ChristopherBellDev did not reach Stopped'
        }

        It 'fails closed when the production port remains open' {
            Mock Stop-Service { }
            Mock Get-Service { New-ServiceStateStub }
            Mock Get-NetTCPConnection {
                [pscustomobject]@{ LocalPort = 8080; OwningProcess = 42 }
            }
            Mock Start-Sleep { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080 -PortTimeoutMilliseconds 1
            } | Should -Throw '*port 8080 remained open*'
        }

        It 'fails closed when the production port cannot be inspected' {
            Mock Stop-Service { }
            Mock Get-Service { New-ServiceStateStub }
            Mock Get-NetTCPConnection { throw 'simulated TCP inspection failure' }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*inspect production port 8080*'
        }

        It 'restores normal policy and avoids stop when suspension mutation fails' {
            $script:suspendedRecoveryMode = 'MutationFailure'
            Mock Stop-Service { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*suspend website service recovery*mutation*'

            Should -Invoke Stop-Service -Times 0
            ($script:recoveryCommands -join '|') | Should -Be (
                'failure:|failure:restart/10000/restart/30000|qfailure')
        }

        It 'restores normal policy and avoids stop when suspension mutation times out' {
            $script:suspendedRecoveryMode = 'MutationTimeout'
            Mock Stop-Service { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*suspend website service recovery*timeout*'

            Should -Invoke Stop-Service -Times 0
            ($script:recoveryCommands -join '|') | Should -Be (
                'failure:|failure:restart/10000/restart/30000|qfailure')
        }

        It 'restores normal policy and avoids stop when suspension query fails' {
            $script:suspendedRecoveryMode = 'QueryFailure'
            Mock Stop-Service { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*verify suspended website service recovery*'

            Should -Invoke Stop-Service -Times 0
            ($script:recoveryCommands -join '|') | Should -Be (
                'failure:|qfailure|failure:restart/10000/restart/30000|qfailure')
        }

        It 'restores normal policy and avoids stop when suspension query times out' {
            $script:suspendedRecoveryMode = 'QueryTimeout'
            Mock Stop-Service { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*verify suspended website service recovery*timeout*'

            Should -Invoke Stop-Service -Times 0
            ($script:recoveryCommands -join '|') | Should -Be (
                'failure:|qfailure|failure:restart/10000/restart/30000|qfailure')
        }

        It 'restores normal policy and avoids stop when suspended policy verification mismatches' {
            $script:suspendedRecoveryMode = 'Mismatch'
            Mock Stop-Service { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*Suspended recovery policy verification failed*'

            Should -Invoke Stop-Service -Times 0
        }

        It 'restores normal policy and avoids stop for contradictory duplicate reset-period fields' {
            $script:suspendedRecoveryMode = 'DuplicateReset'
            Mock Stop-Service { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*Suspended recovery policy verification failed*'

            Should -Invoke Stop-Service -Times 0
            ($script:recoveryCommands -join '|') | Should -Be (
                'failure:|qfailure|failure:restart/10000/restart/30000|qfailure')
        }

        It 'restores normal policy and avoids stop for duplicate failure-actions fields' {
            $script:suspendedRecoveryMode = 'DuplicateFailureActions'
            Mock Stop-Service { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*Suspended recovery policy verification failed*'

            Should -Invoke Stop-Service -Times 0
            ($script:recoveryCommands -join '|') | Should -Be (
                'failure:|qfailure|failure:restart/10000/restart/30000|qfailure')
        }

        It 'preserves suspension and restoration failures in order' {
            $script:suspendedRecoveryMode = 'MutationFailure'
            $script:normalRecoveryMode = 'MutationFailure'
            Mock Stop-Service { }

            $failure = try {
                Stop-ProductionWebsiteService -ProductionPort 8080
                $null
            } catch {
                $_.Exception
            }

            $failure.GetType().FullName | Should -Be 'System.AggregateException'
            @($failure.InnerExceptions).Count | Should -Be 2
            $failure.InnerExceptions[0].Message | Should -Match '^Failed to suspend website service recovery during mutation'
            $failure.InnerExceptions[1].Message | Should -Match '^Failed to restore website service recovery during mutation'
            Should -Invoke Stop-Service -Times 0
        }

        It 'preserves postcondition and restoration failures in order' {
            $script:normalRecoveryMode = 'MutationFailure'
            Mock Stop-Service { }
            Mock Get-Service { New-ServiceStateStub -Status Running -WaitFails }

            $failure = try {
                Stop-ProductionWebsiteService -ProductionPort 8080 -ServiceTimeoutSeconds 1
                $null
            } catch {
                $_.Exception
            }

            $failure.GetType().FullName | Should -Be 'System.AggregateException'
            @($failure.InnerExceptions).Count | Should -Be 2
            $failure.InnerExceptions[0].Message | Should -Match '^ChristopherBellDev did not reach Stopped'
            $failure.InnerExceptions[1].Message | Should -Match '^Failed to restore website service recovery during mutation'
        }

        It 'fails closed when restored policy query times out' {
            $script:normalRecoveryMode = 'QueryTimeout'
            Mock Stop-Service { }
            Mock Get-Service { New-ServiceStateStub }
            Mock Get-NetTCPConnection { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*verify restored website service recovery*timeout*'
        }

        It 'fails closed when restored policy query fails' {
            $script:normalRecoveryMode = 'QueryFailure'
            Mock Stop-Service { }
            Mock Get-Service { New-ServiceStateStub }
            Mock Get-NetTCPConnection { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*verify restored website service recovery*query failure*'
        }

        It 'fails closed when restored policy mutation times out' {
            $script:normalRecoveryMode = 'MutationTimeout'
            Mock Stop-Service { }
            Mock Get-Service { New-ServiceStateStub }
            Mock Get-NetTCPConnection { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*restore website service recovery*mutation*timeout*'
        }

        It 'fails closed when restored policy verification mismatches' {
            $script:normalRecoveryMode = 'Mismatch'
            Mock Stop-Service { }
            Mock Get-Service { New-ServiceStateStub }
            Mock Get-NetTCPConnection { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*Normal recovery policy verification failed*'
        }

        It 'fails closed when restored policy reset period mismatches' {
            $script:normalRecoveryMode = 'ResetMismatch'
            Mock Stop-Service { }
            Mock Get-Service { New-ServiceStateStub }
            Mock Get-NetTCPConnection { }

            {
                Stop-ProductionWebsiteService -ProductionPort 8080
            } | Should -Throw '*Normal recovery policy verification failed*reset period 3600*'
        }

        It 'blocks junction changes and restart when normal recovery verification fails' {
            $script:normalRecoveryMode = 'Mismatch'
            Mock Assert-ReleasePath { $Path }
            Mock Get-JunctionTarget { 'C:\data\releases\old' }
            Mock Stop-Service { }
            Mock Get-Service { New-ServiceStateStub }
            Mock Get-NetTCPConnection { }
            Mock Set-AtomicJunction { }
            Mock Start-Service { }
            $config = [pscustomobject]@{
                programDataRoot = 'C:\data'
                productionPort = 8080
            }

            {
                Switch-ProductionRelease $config 'C:\data\releases\new'
            } | Should -Throw '*Normal recovery policy verification failed*'

            Should -Invoke Set-AtomicJunction -Times 0
            Should -Invoke Start-Service -Times 0
        }
        }

        It 'resolves fetched remote main instead of the checked out branch' {
            Mock Invoke-CheckedProcess {
                if ($ArgumentList -contains 'rev-parse') { return '0123456789abcdef0123456789abcdef01234567' }
                return ''
            }
            $config = [pscustomobject]@{ repositoryPath='C:\repo'; remote='origin'; branch='main' }
            Resolve-OriginMainRelease $config | Should -Be '0123456789abcdef0123456789abcdef01234567'
            Should -Invoke Invoke-CheckedProcess -ParameterFilter { $ArgumentList -contains 'fetch' }
        }

        It 'finishes exact cleanup when Git unregisters an owned worktree before failing' {
            $root = Join-Path $TestDrive 'partial-worktree-remove'
            $sha = '0123456789abcdef0123456789abcdef01234567'
            $worktree = Join-Path $root "worktrees\$sha"
            $gitWorktree = $worktree.Replace('\','/')
            New-Item -ItemType Directory -Path $worktree -Force | Out-Null
            Set-Content -LiteralPath (Join-Path $worktree 'partial.txt') -Value 'partial'
            $script:worktreeRegistered = $true
            Mock Invoke-CheckedProcess {
                if ($ArgumentList -contains 'list') {
                    if ($script:worktreeRegistered) { return "worktree $gitWorktree`n" }
                    return "worktree A:/repository`n"
                }
                if ($ArgumentList -contains 'remove') {
                    $script:worktreeRegistered = $false
                    throw 'simulated Git removal failure after unregister'
                }
                return ''
            }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
            }

            Remove-OwnedProductionReleaseWorktree -Config $config -Worktree $worktree

            $script:worktreeRegistered | Should -BeFalse
            Test-Path -LiteralPath $worktree | Should -BeFalse
        }

        It 'preserves an owned worktree when failed Git removal leaves it registered' {
            $root = Join-Path $TestDrive 'registered-worktree-remove-failure'
            $sha = '0123456789abcdef0123456789abcdef01234567'
            $worktree = Join-Path $root "worktrees\$sha"
            $gitWorktree = $worktree.Replace('\','/')
            New-Item -ItemType Directory -Path $worktree -Force | Out-Null
            Set-Content -LiteralPath (Join-Path $worktree 'keep.txt') -Value 'keep'
            Mock Invoke-CheckedProcess {
                if ($ArgumentList -contains 'list') { return "worktree $gitWorktree`n" }
                if ($ArgumentList -contains 'remove') { throw 'simulated registered removal failure' }
                return ''
            }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
            }

            { Remove-OwnedProductionReleaseWorktree -Config $config -Worktree $worktree } |
                Should -Throw '*simulated registered removal failure*'

            Test-Path -LiteralPath (Join-Path $worktree 'keep.txt') | Should -BeTrue
        }

        It 'removes only an unregistered stale SHA worktree before retrying a release build' {
            $root = Join-Path $TestDrive 'stale-worktree-retry'
            $sha = '0123456789abcdef0123456789abcdef01234567'
            $worktree = Join-Path $root "worktrees\$sha"
            $unrelated = Join-Path $root 'worktrees\unrelated'
            New-Item -ItemType Directory -Path $worktree,$unrelated -Force | Out-Null
            Set-Content -LiteralPath (Join-Path $worktree 'partial-checkout.txt') -Value 'stale'
            Set-Content -LiteralPath (Join-Path $unrelated 'keep.txt') -Value 'keep'
            $script:staleWorktreeExistedAtAdd = $null
            Mock Invoke-CheckedProcess {
                if ($ArgumentList -contains 'list') { return "worktree A:/repository`n" }
                if ($ArgumentList -contains 'add') {
                    $script:staleWorktreeExistedAtAdd = Test-Path -LiteralPath $worktree
                    throw 'simulated worktree add failure'
                }
                return ''
            }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
                remote = 'origin'
                branch = 'main'
            }

            { New-ReleaseFromOriginMain -Config $config -Sha $sha } |
                Should -Throw '*simulated worktree add failure*'

            $script:staleWorktreeExistedAtAdd | Should -BeFalse
            Test-Path -LiteralPath $worktree | Should -BeFalse
            Test-Path -LiteralPath (Join-Path $unrelated 'keep.txt') | Should -BeTrue
        }

        It 'refuses to delete a worktree that Git still registers' {
            $root = Join-Path $TestDrive 'registered-worktree'
            $sha = '0123456789abcdef0123456789abcdef01234567'
            $worktree = Join-Path $root "worktrees\$sha"
            New-Item -ItemType Directory -Path $worktree -Force | Out-Null
            Set-Content -LiteralPath (Join-Path $worktree 'owned.txt') -Value 'keep'
            $gitWorktree = $worktree.Replace('\','/')
            Mock Invoke-CheckedProcess {
                if ($ArgumentList -contains 'list') { return "worktree $gitWorktree`n" }
                throw 'release build must not start'
            }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
                remote = 'origin'
                branch = 'main'
            }

            $failure = { New-ReleaseFromOriginMain -Config $config -Sha $sha } |
                Should -Throw -PassThru
            (Get-TestExceptionMessages $failure.Exception) -join [Environment]::NewLine |
                Should -Match 'already registered'

            Test-Path -LiteralPath (Join-Path $worktree 'owned.txt') | Should -BeTrue
            Should -Invoke Invoke-CheckedProcess -Times 0 -Exactly -ParameterFilter {
                $ArgumentList -contains 'add'
            }
        }

        It 'removes a partial SHA worktree created by a failed Git add' {
            $root = Join-Path $TestDrive 'partial-worktree-add'
            $sha = '0123456789abcdef0123456789abcdef01234567'
            $worktree = Join-Path $root "worktrees\$sha"
            Mock Invoke-CheckedProcess {
                if ($ArgumentList -contains 'list') { return "worktree A:/repository`n" }
                if ($ArgumentList -contains 'add') {
                    New-Item -ItemType Directory -Path $worktree -Force | Out-Null
                    Set-Content -LiteralPath (Join-Path $worktree 'partial-checkout.txt') -Value 'partial'
                    throw 'simulated partial checkout failure'
                }
                return ''
            }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
                remote = 'origin'
                branch = 'main'
            }

            { New-ReleaseFromOriginMain -Config $config -Sha $sha } |
                Should -Throw '*simulated partial checkout failure*'

            Test-Path -LiteralPath $worktree | Should -BeFalse
        }

        It 'rejects a non-SHA release identity before touching worktree paths' {
            $root = Join-Path $TestDrive 'worktree-boundary'
            $unrelated = Join-Path $root 'outside\keep.txt'
            New-Item -ItemType Directory -Path (Split-Path -Parent $unrelated) -Force | Out-Null
            Set-Content -LiteralPath $unrelated -Value 'keep'
            Mock Invoke-CheckedProcess { throw 'Git must not run' }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
                remote = 'origin'
                branch = 'main'
            }

            { New-ReleaseFromOriginMain -Config $config -Sha '..\outside' } | Should -Throw

            Test-Path -LiteralPath $unrelated | Should -BeTrue
            Should -Invoke Invoke-CheckedProcess -Times 0 -Exactly
        }

        It 'rejects a reparse-point worktree parent without deleting its external target' {
            $root = Join-Path $TestDrive 'worktree-parent-reparse'
            $external = Join-Path $TestDrive 'external-worktree-target'
            $worktrees = Join-Path $root 'worktrees'
            $sha = '0123456789abcdef0123456789abcdef01234567'
            $externalWorktree = Join-Path $external $sha
            New-Item -ItemType Directory -Path $root,$externalWorktree -Force | Out-Null
            $marker = Join-Path $externalWorktree 'keep.txt'
            Set-Content -LiteralPath $marker -Value 'keep'
            New-Item -ItemType Junction -Path $worktrees -Target $external | Out-Null
            Mock Invoke-CheckedProcess { return "worktree A:/repository`n" }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
                remote = 'origin'
                branch = 'main'
            }

            try {
                { New-ReleaseFromOriginMain -Config $config -Sha $sha } |
                    Should -Throw '*reparse*'

                Test-Path -LiteralPath $marker | Should -BeTrue
                Should -Invoke Invoke-CheckedProcess -Times 0 -Exactly -ParameterFilter {
                    $ArgumentList -contains 'add'
                }
            } finally {
                if (Test-Path -LiteralPath $worktrees) {
                    [IO.Directory]::Delete($worktrees, $false)
                }
            }
        }

        It 'does not claim a registered worktree created during a failed Git add' {
            $root = Join-Path $TestDrive 'worktree-add-registration-race'
            $sha = '0123456789abcdef0123456789abcdef01234567'
            $worktree = Join-Path $root "worktrees\$sha"
            $gitWorktree = $worktree.Replace('\','/')
            $script:worktreeListCalls = 0
            Mock Invoke-CheckedProcess {
                if ($ArgumentList -contains 'list') {
                    $script:worktreeListCalls++
                    if ($script:worktreeListCalls -eq 1) { return "worktree A:/repository`n" }
                    return "worktree $gitWorktree`n"
                }
                if ($ArgumentList -contains 'add') {
                    New-Item -ItemType Directory -Path $worktree -Force | Out-Null
                    Set-Content -LiteralPath (Join-Path $worktree 'registered.txt') -Value 'keep'
                    throw 'simulated add failure after external registration'
                }
                throw 'registered worktree must not be removed'
            }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
                remote = 'origin'
                branch = 'main'
            }

            $failure = { New-ReleaseFromOriginMain -Config $config -Sha $sha } |
                Should -Throw -PassThru

            $failureMessages = Get-TestExceptionMessages $failure.Exception
            $failureMessages -join [Environment]::NewLine |
                Should -Match 'simulated add failure after external registration'
            $failureMessages -join [Environment]::NewLine | Should -Match 'already registered'
            Test-Path -LiteralPath (Join-Path $worktree 'registered.txt') | Should -BeTrue
            Should -Invoke Invoke-CheckedProcess -Times 0 -Exactly -ParameterFilter {
                $ArgumentList -contains 'remove'
            }
        }

        It 'publishes a release and removes only the successfully added worktree' {
            $root = Join-Path $TestDrive 'successful-worktree-build'
            $sha = '0123456789abcdef0123456789abcdef01234567'
            $worktree = Join-Path $root "worktrees\$sha"
            $release = Join-Path $root "releases\$sha"
            $gitWorktree = $worktree.Replace('\','/')
            $script:worktreeRegistered = $false
            Mock Get-ProductionReleaseDomainSchema { 'LEGACY' }
            Mock Invoke-CheckedProcess {
                if ($ArgumentList -contains 'list') {
                    if ($script:worktreeRegistered) { return "worktree $gitWorktree`n" }
                    return "worktree A:/repository`n"
                }
                if ($ArgumentList -contains 'add') {
                    $script:worktreeRegistered = $true
                    New-Item -ItemType Directory -Path (Join-Path $worktree 'website\build\libs') -Force |
                        Out-Null
                    Set-Content -LiteralPath (Join-Path $worktree 'gradlew.bat') -Value '@exit /b 0'
                    return ''
                }
                if ($ArgumentList -contains 'remove') {
                    $script:worktreeRegistered = $false
                    Remove-Item -LiteralPath $worktree -Recurse -Force
                    return ''
                }
                if ([IO.Path]::GetFileName($FilePath) -ceq 'gradlew.bat') {
                    $Environment['JAVA_TOOL_OPTIONS'] | Should -Match `
                        "-Djdk\.net\.unixdomain\.tmpdir=$([regex]::Escape(($env:SystemRoot + '/Temp').Replace('\','/')))$"
                    $Environment['JAVA_TOOL_OPTIONS'] | Should -Match '-Ddeployer\.test\.option=preserved'
                    Set-Content -LiteralPath `
                        (Join-Path $worktree 'website\build\libs\website.jar') -Value 'jar'
                    return ''
                }
                return ''
            }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
                remote = 'origin'
                branch = 'main'
                nodeExe = 'C:\node.exe'
            }

            $previousJavaToolOptions = $env:JAVA_TOOL_OPTIONS
            $env:JAVA_TOOL_OPTIONS = '-Ddeployer.test.option=preserved'
            try {
                $result = New-ReleaseFromOriginMain -Config $config -Sha $sha
            }
            finally {
                if ($null -eq $previousJavaToolOptions) {
                    Remove-Item Env:JAVA_TOOL_OPTIONS -ErrorAction SilentlyContinue
                }
                else {
                    $env:JAVA_TOOL_OPTIONS = $previousJavaToolOptions
                }
            }

            $result | Should -Be $release
            Test-Path -LiteralPath (Join-Path $release 'app.jar') | Should -BeTrue
            Test-Path -LiteralPath $worktree | Should -BeFalse
            $script:worktreeRegistered | Should -BeFalse
        }

        It 'preserves both release-build and owned-worktree cleanup failures' {
            $root = Join-Path $TestDrive 'worktree-cleanup-failure'
            $sha = '0123456789abcdef0123456789abcdef01234567'
            Mock Remove-OwnedProductionReleaseWorktree { throw 'simulated owned cleanup failure' }
            Mock Invoke-CheckedProcess {
                if ($ArgumentList -contains 'list') { return "worktree A:/repository`n" }
                if ($ArgumentList -contains 'add') { return '' }
                if ([IO.Path]::GetFileName($FilePath) -ceq 'gradlew.bat') {
                    throw 'simulated release build failure'
                }
                return ''
            }
            $config = [pscustomobject]@{
                programDataRoot = $root
                repositoryPath = 'A:\repository'
                remote = 'origin'
                branch = 'main'
                nodeExe = 'C:\node.exe'
            }

            $failure = { New-ReleaseFromOriginMain -Config $config -Sha $sha } |
                Should -Throw -PassThru

            $failureMessages = Get-TestExceptionMessages $failure.Exception
            $failureMessages -join [Environment]::NewLine | Should -Match 'simulated release build failure'
            $failureMessages -join [Environment]::NewLine | Should -Match 'simulated owned cleanup failure'
        }

        It 'stops the old writer before the new release can start against live data' {
            Mock Assert-ReleasePath { $Path }
            Mock Get-JunctionTarget { 'C:\data\releases\old' }
            $script:cutoverEvents = [System.Collections.Generic.List[string]]::new()
            Mock Stop-ProductionWebsiteService {
                [void]$script:cutoverEvents.Add('stop-old-writer')
            }
            Mock Set-AtomicJunction {
                [void]$script:cutoverEvents.Add("junction:$Target")
            }
            Mock Start-Service {
                [void]$script:cutoverEvents.Add('start-new-release')
            }
            Mock Test-ProductionEndpoints { }
            Mock Test-ProductionPublicEndpoints { 22 }
            $config = [pscustomobject]@{
                programDataRoot = 'C:\data'
                productionPort = 8080
            }

            Switch-ProductionRelease $config 'C:\data\releases\new'

            $script:cutoverEvents | Should -Be @(
                'stop-old-writer',
                'junction:C:\data\releases\old',
                'junction:C:\data\releases\new',
                'start-new-release'
            )
        }

        It 'leaves the new release selected and never restarts the old binary after live migration begins' {
            Mock Assert-ReleasePath { $Path }
            Mock Get-JunctionTarget { 'C:\data\releases\old' }
            Mock Stop-ProductionWebsiteService { }
            Mock Start-Service { }
            Mock Set-AtomicJunction { }
            Mock Test-ProductionEndpoints { throw 'deployment verification failed' }
            Mock Test-ProductionPublicEndpoints { 22 }
            $config = [pscustomobject]@{
                programDataRoot = 'C:\data'
                productionPort = 8080
            }

            $failure = try {
                Switch-ProductionRelease $config 'C:\data\releases\new'
                $null
            } catch {
                $_.Exception
            }

            $failure.Message | Should -Match '^Forward-only production migration/cutover failed after the live migration boundary\.'
            $failure.Message | Should -Match 'stopped and unready'
            $failure.InnerException.Message | Should -Be 'deployment verification failed'
            Should -Invoke Start-Service -Times 1 -Exactly
            Should -Invoke Stop-ProductionWebsiteService -Times 2 -Exactly
            Should -Invoke Set-AtomicJunction -Times 0 -Exactly -ParameterFilter {
                $Path -eq 'C:\data\current' -and $Target -eq 'C:\data\releases\old'
            }
        }

        It 'overrides the candidate database for migration validation' {
            $process = [pscustomobject]@{ Id=1234; HasExited=$true }
            $process | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { param($milliseconds) $true }
            $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
            Mock Start-ProductionJar { $process }
            Mock Test-ProductionEndpoints {}
            Mock Assert-ProductionCandidatePortUnused { }
            Mock Get-ProductionCandidateProcessIdentity {
                [pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }
            }
            Mock Wait-ProductionCandidateOwnedListener { [pscustomobject]@{} }
            Mock Assert-ProductionCandidateProcessOwnsListener { }
            Mock Assert-ProtectedProductionPath {
                New-Item -ItemType Directory -Path $Path -Force | Out-Null
            }
            Mock Protect-ProductionPath { }
            $config = [pscustomobject]@{ programDataRoot=$TestDrive; candidatePort=8081 }
            Test-CandidateRelease $config 'C:\data\releases\new' 'christopherbell_restore_check'
            Should -Invoke Start-ProductionJar -ParameterFilter { $AdditionalEnvironment.SPRING_MONGODB_DATABASE -eq 'christopherbell_restore_check' }
        }

        It 'forces native sensor libraries off in deployment candidates' {
            $process = [pscustomobject]@{ Id=1234; HasExited=$true }
            $process | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {
                param($milliseconds) $true
            }
            $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
            Mock Start-ProductionJar { $process }
            Mock Test-ProductionEndpoints {}
            Mock Assert-ProductionCandidatePortUnused { }
            Mock Get-ProductionCandidateProcessIdentity {
                [pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }
            }
            Mock Wait-ProductionCandidateOwnedListener { [pscustomobject]@{} }
            Mock Assert-ProductionCandidateProcessOwnsListener { }
            Mock Assert-ProtectedProductionPath { }
            Mock Protect-ProductionPath { }
            $config = [pscustomobject]@{ programDataRoot=$TestDrive; candidatePort=8081 }

            Test-CandidateRelease $config 'C:\data\releases\new' 'restore_check'

            Should -Invoke Start-ProductionJar -Times 1 -Exactly -ParameterFilter {
                $AdditionalEnvironment.COMMAND_CENTER_SENSOR_LIBRARIES_ENABLED -eq 'false' -and
                $AdditionalEnvironment.SPRING_MONGODB_DATABASE -eq 'restore_check'
            }
        }

        It 'rejects an occupied candidate port before starting a process' {
            Mock Assert-ProductionCandidatePortUnused { throw 'candidate port is occupied' }
            Mock Start-ProductionJar { throw 'candidate must not start' }
            Mock Assert-ProtectedProductionPath { }
            Mock Protect-ProductionPath { }
            $config = [pscustomobject]@{ programDataRoot=$TestDrive; candidatePort = 8081 }

            { Test-CandidateRelease $config 'C:\data\releases\new' 'restore_check' } |
                Should -Throw '*candidate port is occupied*'

            Should -Invoke Start-ProductionJar -Times 0
        }

        It 'surfaces candidate process inspection failures before querying listeners' {
            Mock Get-Process {
                Write-Error -Message 'simulated process inspection failure' `
                    -ErrorId 'ProcessInspectionDenied' `
                    -Category PermissionDenied `
                    -TargetObject 1234
            }
            Mock Get-NetTCPConnection {
                throw 'Listener inspection must not run after process query failure.'
            }

            {
                Wait-ProductionCandidateOwnedListener `
                    -Port 8081 `
                    -Identity ([pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }) `
                    -TimeoutSeconds 1
            } | Should -Throw '*simulated process inspection failure*'

            Should -Invoke Get-NetTCPConnection -Times 0 -Exactly
        }

        It 'maps the native missing-process query result to the exited-before-binding message' {
            Mock Get-Process {
                Write-Error -Message 'Cannot find a process with the process identifier 1234.' `
                    -ErrorId 'NoProcessFoundForGivenId,Microsoft.PowerShell.Commands.GetProcessCommand' `
                    -Category ObjectNotFound `
                    -TargetObject 1234
            }
            Mock Get-NetTCPConnection {
                throw 'Listener inspection must not run after the candidate exits.'
            }

            {
                Wait-ProductionCandidateOwnedListener `
                    -Port 8081 `
                    -Identity ([pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }) `
                    -TimeoutSeconds 1
            } | Should -Throw '*Candidate process 1234 exited before binding*'

            Should -Invoke Get-NetTCPConnection -Times 0 -Exactly
        }

        It 'preserves the exited-before-binding result when the candidate process is absent' {
            Mock Get-Process { $null }
            Mock Get-NetTCPConnection {
                throw 'Listener inspection must not run after the candidate exits.'
            }

            {
                Wait-ProductionCandidateOwnedListener `
                    -Port 8081 `
                    -Identity ([pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }) `
                    -TimeoutSeconds 1
            } | Should -Throw '*Candidate process 1234 exited before binding*'

            Should -Invoke Get-NetTCPConnection -Times 0 -Exactly
        }

        It 'binds endpoint checks to the spawned candidate PID and start time throughout' {
            $events = [Collections.Generic.List[string]]::new()
            $process = [pscustomobject]@{ Id=1234; HasExited=$false }
            $process | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {
                param($milliseconds) $true
            }
            $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
            Mock Assert-ProductionCandidatePortUnused { [void]$events.Add('unused') }
            Mock Start-ProductionJar { [void]$events.Add('start'); $process }
            Mock Get-ProductionCandidateProcessIdentity {
                [pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }
            }
            Mock Wait-ProductionCandidateOwnedListener {
                [void]$events.Add('owned-before')
                [pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }
            }
            Mock Test-ProductionEndpoints { [void]$events.Add('endpoints') }
            Mock Assert-ProductionCandidateProcessOwnsListener {
                [void]$events.Add('owned-after')
                $process.HasExited = $true
            }
            Mock Stop-Process { $process.HasExited = $true }
            Mock Assert-ProtectedProductionPath { }
            Mock Protect-ProductionPath { }
            $config = [pscustomobject]@{ programDataRoot=$TestDrive; candidatePort = 8081 }

            Test-CandidateRelease $config 'C:\data\releases\new' 'restore_check'

            $events | Should -Be @(
                'unused','start','owned-before','endpoints','owned-after')
        }

        It 'rejects a candidate process that exits before identity capture' {
            $process = [pscustomobject]@{ Id=1234; HasExited=$true }
            $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }

            { Get-ProductionCandidateProcessIdentity -Process $process } |
                Should -Throw '*exited*'
        }

        It 'retains a bounded protected startup log and reports candidate exit code' {
            $script:candidateLogPath = $null
            $script:verifiedCandidateLogRoot = $null
            $process = [pscustomobject]@{ Id=1234; HasExited=$true; ExitCode=23 }
            $process | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {
                param($milliseconds) $true
            }
            $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
            Mock Assert-ProtectedProductionPath {
                $script:verifiedCandidateLogRoot = $Path
                New-Item -ItemType Directory -Path $Path -Force | Out-Null
            }
            Mock Protect-ProductionPath { }
            Mock Assert-ProductionCandidatePortUnused { }
            Mock Start-ProductionJar {
                $script:candidateLogPath = $AdditionalEnvironment.LOGGING_FILE_NAME
                $script:candidateProcessLogPath = $AdditionalEnvironment.CANDIDATE_PROCESS_LOG_PATH
                New-Item -ItemType Directory -Force (Split-Path $script:candidateLogPath) |
                    Out-Null
                Set-Content -LiteralPath $script:candidateLogPath -Value @(
                    'APPLICATION FAILED TO START'
                    'java.lang.IllegalStateException: startup unavailable'
                )
                Set-Content -LiteralPath $script:candidateProcessLogPath -Value @(
                    'Application run failed'
                    'java.lang.IllegalStateException: startup unavailable'
                )
                $process | Add-Member -MemberType NoteProperty `
                    -Name CandidateProcessLogPath -Value $script:candidateProcessLogPath
                $process
            }
            Mock Get-ProductionCandidateProcessIdentity {
                [pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }
            }
            Mock Wait-ProductionCandidateOwnedListener {
                throw 'Cannot find a process with the process identifier 1234.'
            }
            $config = [pscustomobject]@{
                programDataRoot=$TestDrive
                candidatePort=8081
            }

            $failure = try {
                Test-CandidateRelease $config 'C:\data\releases\new' 'private-test-db'
                $null
            } catch {
                $_.Exception
            }

            $failure.Message | Should -Match 'candidate process 1234 exited with code 23'
            $failure.Message | Should -Match ([regex]::Escape($script:candidateProcessLogPath))
            $failure.Message | Should -Match ([regex]::Escape($script:candidateLogPath))
            $script:verifiedCandidateLogRoot | Should -Be (Join-Path (Join-Path $TestDrive 'logs') 'candidate')
            $failure.Message | Should -Not -Match 'private-test-db'
            $script:candidateProcessLogPath | Should -Not -BeNullOrEmpty
            Test-Path -LiteralPath $script:candidateProcessLogPath | Should -BeTrue
            (Get-Item -LiteralPath $script:candidateProcessLogPath).Length |
                Should -BeLessOrEqual 65536
        }

        It 'reports candidate output-log capture failure after draining callbacks' {
            $script:candidateLogWriter = $null
            $script:candidateCaptureState = $null
            $script:candidateProcess = $null
            Mock Assert-ProtectedProductionPath {
                New-Item -ItemType Directory -Path $Path -Force | Out-Null
            }
            Mock Protect-ProductionPath { }
            Mock Assert-ProductionCandidatePortUnused { }
            Mock Start-ProductionJar {
                $script:candidateLogPath = $AdditionalEnvironment.LOGGING_FILE_NAME
                $script:candidateProcessLogPath = $AdditionalEnvironment.CANDIDATE_PROCESS_LOG_PATH
                New-Item -ItemType Directory -Force (Split-Path $script:candidateLogPath) |
                    Out-Null
                Set-Content -LiteralPath $script:candidateLogPath -Value 'startup failed'
                Set-Content -LiteralPath $script:candidateProcessLogPath -Value 'partial output'
                $script:candidateProcess | Add-Member -MemberType NoteProperty `
                    -Name CandidateProcessLogPath -Value $script:candidateProcessLogPath
                $script:candidateProcess | Add-Member -MemberType NoteProperty `
                    -Name CandidateProcessLogWriter -Value $script:candidateLogWriter
                $script:candidateProcess
            }
            Mock Get-ProductionCandidateProcessIdentity {
                [pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }
            }
            Mock Wait-ProductionCandidateOwnedListener {
                throw [System.InvalidOperationException]::new('simulated candidate listener failure')
            }
            $config = [pscustomobject]@{
                programDataRoot=$TestDrive
                candidatePort=8081
            }

            foreach ($scenario in @(
                [pscustomobject]@{
                    CaptureFailed=$true
                    OutputTruncated=$false
                    Expected='Candidate process output capture failed'
                }
                [pscustomobject]@{
                    CaptureFailed=$false
                    OutputTruncated=$true
                    Expected='Candidate process output log reached the 64 KiB limit'
                }
            )) {
                $script:candidateLogWriter = [pscustomobject]@{
                    CaptureFailed = $false
                    OutputTruncated = $false
                }
                $script:candidateCaptureState = $scenario
                $script:candidateProcess = [pscustomobject]@{
                    Id=1234
                    HasExited=$true
                    ExitCode=23
                }
                $script:candidateProcess | Add-Member -MemberType ScriptMethod `
                    -Name WaitForExit -Value {
                        param($milliseconds)
                        $null = $milliseconds
                        $script:candidateLogWriter.CaptureFailed =
                            $script:candidateCaptureState.CaptureFailed
                        $script:candidateLogWriter.OutputTruncated =
                            $script:candidateCaptureState.OutputTruncated
                        $true
                    }
                $script:candidateProcess | Add-Member -MemberType ScriptMethod `
                    -Name Refresh -Value { }

                $failure = try {
                    Test-CandidateRelease $config 'C:\data\releases\new' 'private-test-db'
                    $null
                } catch {
                    $_.Exception
                }

                $failure | Should -Not -BeNull
                $failure.Message | Should -Match 'candidate process 1234 exited with code 23'
                $failure.Message | Should -Match $scenario.Expected
                $failure.InnerException.Message | Should -Be 'simulated candidate listener failure'
                $failure.Message | Should -Not -Match 'private-test-db'
            }

            Should -Invoke Wait-ProductionCandidateOwnedListener -Times 2 -Exactly
        }

        It 'fails candidate validation when the process survives forced cleanup' {
            $processStartTime = [datetime]::Now
            $process = [pscustomobject]@{ Id=1234; HasExited=$false; ExitCode=$null }
            $process | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {
                param($milliseconds) $false
            }
            $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
            Mock Assert-ProtectedProductionPath {
                New-Item -ItemType Directory -Path $Path -Force | Out-Null
            }
            Mock Protect-ProductionPath { }
            Mock Assert-ProductionCandidatePortUnused { }
            Mock Start-ProductionJar {
                $script:candidateLogPath = $AdditionalEnvironment.LOGGING_FILE_NAME
                $script:candidateProcessLogPath = $AdditionalEnvironment.CANDIDATE_PROCESS_LOG_PATH
                New-Item -ItemType Directory -Force (Split-Path $script:candidateLogPath) |
                    Out-Null
                Set-Content -LiteralPath $script:candidateLogPath -Value 'startup output'
                Set-Content -LiteralPath $script:candidateProcessLogPath -Value 'candidate output'
                $process | Add-Member -MemberType NoteProperty `
                    -Name CandidateProcessLogPath -Value $script:candidateProcessLogPath
                $process | Add-Member -MemberType NoteProperty `
                    -Name CandidateProcessLogWriter -Value ([pscustomobject]@{
                        CaptureFailed=$false
                        OutputTruncated=$false
                    })
                $process
            }
            Mock Get-ProductionCandidateProcessIdentity {
                [pscustomobject]@{
                    pid=1234
                    startTimeUtcTicks=$processStartTime.ToUniversalTime().Ticks
                }
            }
            Mock Wait-ProductionCandidateOwnedListener {
                [pscustomobject]@{ pid=1234; startTimeUtcTicks=$processStartTime.ToUniversalTime().Ticks }
            }
            Mock Test-ProductionEndpoints { }
            Mock Assert-ProductionCandidateProcessOwnsListener { }
            Mock Get-Process { [pscustomobject]@{ StartTime=$processStartTime } }
            Mock Stop-Process { }
            $config = [pscustomobject]@{
                programDataRoot=$TestDrive
                candidatePort=8081
            }

            $failure = try {
                Test-CandidateRelease $config 'C:\data\releases\new' 'private-test-db'
                $null
            } catch {
                $_.Exception
            }

            $failure | Should -Not -BeNull
            $failure.Message | Should -Match 'candidate process 1234 did not exit'
            $failure.Message | Should -Not -Match 'private-test-db'
            Test-Path -LiteralPath $script:candidateLogPath | Should -BeTrue
            Test-Path -LiteralPath $script:candidateProcessLogPath | Should -BeTrue
            Should -Invoke Stop-Process -Times 1 -Exactly
        }

        It 'rejects a stale listener owned by a different process' {
            Mock Get-NetTCPConnection {
                [pscustomobject]@{ LocalPort=8081; OwningProcess=9999 }
            }

            { Assert-ProductionCandidateProcessOwnsListener `
                    -Port 8081 `
                    -Identity ([pscustomobject]@{ pid=1234; startTimeUtcTicks=99 }) } |
                Should -Throw '*not owned*'
        }

        It 'rejects PID reuse after the candidate binds its listener' {
            $differentStart = [datetime]::UtcNow.AddHours(-1).ToLocalTime()
            Mock Get-NetTCPConnection {
                [pscustomobject]@{ LocalPort=8081; OwningProcess=1234 }
            }
            Mock Get-Process {
                [pscustomobject]@{ HasExited=$false; StartTime=$differentStart }
            }

            { Assert-ProductionCandidateProcessOwnsListener `
                    -Port 8081 `
                    -Identity ([pscustomobject]@{
                        pid=1234
                        startTimeUtcTicks=$differentStart.ToUniversalTime().Ticks + 1
                    }) } | Should -Throw '*identity changed*'
        }

        It 'allows the fixed JNA bridge in deployment candidate JVMs' {
            $deploy = Get-Content (
                Join-Path $PSScriptRoot '..\modules\Production.Deploy.psm1'
            ) -Raw

            $deploy | Should -Match '--enable-native-access=ALL-UNNAMED'
        }

        It 'generates a unique bounded candidate database name that cannot be the live database' {
            $sha = '0123456789abcdef0123456789abcdef01234567'

            $first = New-CandidateDatabaseName -Sha $sha
            $second = New-CandidateDatabaseName -Sha $sha

            $first | Should -Match '^cbell_candidate_0123456789ab_[0-9a-f]{24}$'
            $second | Should -Match '^cbell_candidate_0123456789ab_[0-9a-f]{24}$'
            $first | Should -Not -Be $second
            $first | Should -Not -Be 'christopherbell'
        }

        It 'restores only the production namespace into the exact bounded candidate database' {
            $script:restoreInvocation = $null
            Mock Invoke-CheckedProcess {
                param($FilePath, $ArgumentList, $WorkingDirectory)
                $script:restoreInvocation = [pscustomobject]@{
                    FilePath = $FilePath
                    Arguments = @($ArgumentList)
                    WorkingDirectory = $WorkingDirectory
                }
            }
            $config = [pscustomobject]@{
                mongoToolsPath = 'C:\mongo-tools'
                repositoryPath = 'C:\repo'
            }
            $database = 'cbell_candidate_0123456789ab_0123456789abcdef01234567'

            Restore-CandidateDatabaseFromBackup `
                -Config $config `
                -Archive 'A:\backups\verified.archive.gz' `
                -Database $database

            $script:restoreInvocation.FilePath | Should -Be 'C:\mongo-tools\mongorestore.exe'
            $script:restoreInvocation.WorkingDirectory | Should -Be 'C:\repo'
            $script:restoreInvocation.Arguments | Should -Be @(
                '--uri=mongodb://127.0.0.1:27017',
                '--archive=A:\backups\verified.archive.gz',
                '--gzip',
                '--drop',
                '--nsFrom=christopherbell.*',
                "--nsTo=$database.*"
            )
            $script:restoreInvocation.Arguments | Should -Not -Contain '--nsTo=christopherbell.*'
        }

        It 'drops only the exact generated candidate database through an environment-bound script' {
            $script:cleanupInvocation = $null
            Mock Invoke-CheckedProcess {
                param($FilePath, $ArgumentList, $WorkingDirectory, $Environment)
                $script:cleanupInvocation = [pscustomobject]@{
                    FilePath = $FilePath
                    Arguments = @($ArgumentList)
                    WorkingDirectory = $WorkingDirectory
                    Environment = $Environment.Clone()
                }
            }
            $config = [pscustomobject]@{
                mongoShellExe = 'C:\mongosh\mongosh.exe'
                repositoryPath = 'C:\repo'
            }
            $database = 'cbell_candidate_0123456789ab_0123456789abcdef01234567'

            Remove-CandidateDatabase -Config $config -Database $database

            $script:cleanupInvocation.FilePath | Should -Be 'C:\mongosh\mongosh.exe'
            $script:cleanupInvocation.Environment.CBELL_CANDIDATE_DATABASE | Should -Be $database
            $script:cleanupInvocation.Arguments | Should -Contain '--eval'
            ($script:cleanupInvocation.Arguments -join ' ') | Should -Not -Match [regex]::Escape($database)
            {
                Remove-CandidateDatabase -Config $config -Database 'christopherbell'
            } | Should -Throw '*candidate database name*'
        }

        It 'runs candidate V013 against a verified clone and cleans the same database before cutover' {
            function New-ProductionBackup { throw 'unexpected real backup seam reached' }
            $script:candidateEvents = [System.Collections.Generic.List[string]]::new()
            $script:candidateDatabase = $null
            Mock New-ProductionBackup {
                [void]$script:candidateEvents.Add('backup')
                'A:\backups\verified.archive.gz'
            }
            Mock Restore-CandidateDatabaseFromBackup {
                [void]$script:candidateEvents.Add("restore:$Database")
                $script:candidateDatabase = $Database
            }
            Mock Test-CandidateRelease {
                [void]$script:candidateEvents.Add("candidate:$Database")
            }
            Mock Remove-CandidateDatabase {
                [void]$script:candidateEvents.Add("cleanup:$Database")
            }
            $config = [pscustomobject]@{ }
            $sha = '0123456789abcdef0123456789abcdef01234567'

            Invoke-CandidateReleaseValidation `
                -Config $config -Release 'C:\data\releases\new' -Sha $sha

            $script:candidateDatabase | Should -Match '^cbell_candidate_0123456789ab_[0-9a-f]{24}$'
            $script:candidateEvents | Should -Be @(
                'backup',
                "restore:$($script:candidateDatabase)",
                "candidate:$($script:candidateDatabase)",
                "cleanup:$($script:candidateDatabase)"
            )
            Should -Invoke Test-CandidateRelease -Times 1 -Exactly -ParameterFilter {
                $Database -eq $script:candidateDatabase -and
                $Database -ne 'christopherbell'
            }
        }

        It 'cleans the exact candidate database and preserves validation failure context' {
            function New-ProductionBackup { throw 'unexpected real backup seam reached' }
            $script:failedCandidateDatabase = $null
            Mock New-ProductionBackup { 'A:\backups\verified.archive.gz' }
            Mock Restore-CandidateDatabaseFromBackup {
                $script:failedCandidateDatabase = $Database
            }
            Mock Test-CandidateRelease { throw 'candidate migration failed' }
            Mock Remove-CandidateDatabase { }

            {
                Invoke-CandidateReleaseValidation `
                    -Config ([pscustomobject]@{}) `
                    -Release 'C:\data\releases\new' `
                    -Sha '0123456789abcdef0123456789abcdef01234567'
            } | Should -Throw '*candidate migration failed*'

            Should -Invoke Remove-CandidateDatabase -Times 1 -Exactly -ParameterFilter {
                $Database -eq $script:failedCandidateDatabase
            }
        }

        It 'completes disposable candidate cleanup before stopping the live writer' {
            $lock = [pscustomobject]@{ }
            $lock | Add-Member -MemberType ScriptMethod -Name Dispose -Value { }
            $script:deployEvents = [System.Collections.Generic.List[string]]::new()
            Mock Read-ProductionConfig { [pscustomobject]@{ programDataRoot='C:\data'; remote='origin'; branch='main' } }
            Mock Enter-DeploymentLock { $lock }
            Mock Read-ProductionMusicSchemaDirection {
                [pscustomobject]@{
                    state='TARGET_ACTIVE'
                    targetRelease='1111111111111111111111111111111111111111'
                    legacyRelease='2222222222222222222222222222222222222222'
                }
            }
            Mock Resolve-OriginMainRelease { '0123456789abcdef0123456789abcdef01234567' }
            Mock New-ReleaseFromOriginMain { 'C:\data\releases\new' }
            Mock Get-JunctionTarget { 'C:\data\releases\1111111111111111111111111111111111111111' }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { [void]$script:deployEvents.Add('candidate-cleaned') }
            Mock Switch-ProductionRelease { [void]$script:deployEvents.Add('live-writer-stop-and-cutover') }
            Mock Write-ProductionMusicSchemaDirection { }
            Mock Set-ProductionWebsiteRecoveryPolicy { [void]$script:deployEvents.Add('recovery-normal') }
            Mock Remove-ExpiredReleases { }

            Invoke-ProductionDeploy

            $script:deployEvents | Should -Be @(
                'candidate-cleaned', 'live-writer-stop-and-cutover', 'recovery-normal')
            Should -Invoke Invoke-CandidateReleaseValidation -Times 1 -Exactly -ParameterFilter {
                $Sha -eq '0123456789abcdef0123456789abcdef01234567'
            }
        }

        It 'blocks a target domain release outside the guarded consolidation command' {
            $lock = [IO.MemoryStream]::new()
            Mock Read-ProductionConfig {
                [pscustomobject]@{ programDataRoot='C:\data'; remote='origin'; branch='main' }
            }
            Mock Enter-DeploymentLock { $lock }
            Mock Read-ProductionMusicSchemaDirection {
                [pscustomobject]@{
                    state='TARGET_ACTIVE'; targetRelease='1' * 40; legacyRelease='3' * 40
                }
            }
            Mock Resolve-OriginMainRelease { '2' * 40 }
            Mock New-ReleaseFromOriginMain { 'C:\data\releases\target' }
            Mock Read-ProductionReleaseDomainSchema { 'TARGET' }
            Mock Get-JunctionTarget { 'C:\data\releases\1111111111111111111111111111111111111111' }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { throw 'candidate must not run' }

            { Invoke-ProductionDeploy } | Should -Throw '*mongo-consolidate*'

            Should -Invoke Invoke-CandidateReleaseValidation -Times 0
        }

        It 'blocks a legacy release after the exact domain marker is active' {
            $lock = [IO.MemoryStream]::new()
            Mock Read-ProductionConfig {
                [pscustomobject]@{ programDataRoot='C:\data'; remote='origin'; branch='main' }
            }
            Mock Enter-DeploymentLock { $lock }
            Mock Read-ProductionMusicSchemaDirection {
                [pscustomobject]@{
                    state='TARGET_ACTIVE'; targetRelease='1' * 40; legacyRelease='3' * 40
                }
            }
            Mock Read-ProductionDomainSchemaDirection {
                [pscustomobject]@{
                    state='TARGET_ACTIVE'; targetRelease='1' * 40; legacyRelease='3' * 40
                }
            }
            Mock Resolve-OriginMainRelease { '2' * 40 }
            Mock New-ReleaseFromOriginMain { 'C:\data\releases\legacy' }
            Mock Read-ProductionReleaseDomainSchema { 'LEGACY' }
            Mock Get-JunctionTarget { 'C:\data\releases\1111111111111111111111111111111111111111' }

            { Invoke-ProductionDeploy } | Should -Throw '*exact target-schema release*'
        }

        It 'blocks ordinary and automatic deploy before remote access during domain rollback' `
                -ForEach @(
                    @{ Automatic=$false }
                    @{ Automatic=$true }
                ) {
            $direction = [pscustomobject]@{
                version=2
                state='ROLLBACK_IN_PROGRESS'
                targetRelease='1' * 40
                currentRelease='1' * 40
                legacyRelease='2' * 40
            }
            Mock Read-ProductionConfig {
                [pscustomobject]@{ programDataRoot='C:\data'; remote='origin'; branch='main' }
            }
            Mock Enter-DeploymentLock { [IO.MemoryStream]::new() }
            Mock Read-ProductionDomainSchemaDirection { $direction }
            Mock Read-ProductionMusicSchemaDirection { $direction }
            Mock Resolve-OriginMainRelease { throw 'remote must not be read' }

            { Invoke-ProductionDeploy -Automatic:$Automatic } |
                Should -Throw '*blocked*domain collection rollback*'

            Should -Invoke Resolve-OriginMainRelease -Times 0
        }

        It 'advances only the current release while preserving the bound v2 cutover identity' {
            $cutover = '1' * 40
            $current = '2' * 40
            $next = '3' * 40
            $legacy = '4' * 40
            $direction = [pscustomobject][ordered]@{
                version = 2
                state = 'TARGET_ACTIVE'
                updatedAtEpochMillis = 1
                targetRelease = $cutover
                currentRelease = $current
                legacyRelease = $legacy
                manifestDigest = '576fa007a848780ff8f1e21e4a492f3758ad92ed72d829a75819bdfaf41a9b24'
                evidenceDigest = 'a' * 64
                backupIdentity = 'b' * 64
                legacyDropped = $true
            }
            Mock Read-ProductionConfig {
                [pscustomobject]@{ programDataRoot='C:\data'; remote='origin'; branch='main' }
            }
            Mock Enter-DeploymentLock { [IO.MemoryStream]::new() }
            Mock Read-ProductionDomainSchemaDirection { $direction }
            Mock Read-ProductionMusicSchemaDirection { $direction }
            Mock Get-JunctionTarget { "C:\data\releases\$current" }
            Mock Resolve-OriginMainRelease { $next }
            Mock New-ReleaseFromOriginMain { "C:\data\releases\$next" }
            Mock Read-ProductionReleaseMusicSchema { 'TARGET' }
            Mock Read-ProductionReleaseDomainSchema { 'TARGET' }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { }
            Mock Switch-ProductionRelease { }
            Mock Write-ProductionMusicSchemaDirection { throw 'v2 deploy must not downgrade marker' }
            Mock Write-ProductionDomainSchemaDirection { }
            Mock Set-ProductionWebsiteRecoveryPolicy { }
            Mock Remove-ExpiredReleases { }

            Invoke-ProductionDeploy

            Should -Invoke Write-ProductionDomainSchemaDirection -Times 1 -Exactly `
                -ParameterFilter {
                    $State -eq 'TARGET_ACTIVE' -and
                    $TargetRelease -ceq $cutover -and
                    $CurrentRelease -ceq $next -and
                    $LegacyRelease -ceq $legacy -and
                    $EvidenceDigest -ceq ('a' * 64) -and
                    $BackupIdentity -ceq ('b' * 64) -and
                    $LegacyDropped -eq $true
                }
            Should -Invoke Write-ProductionMusicSchemaDirection -Times 0
        }

        It 'restores the prior target release after readiness or marker publication fails' `
                -ForEach @(
                    @{ Failure = 'readiness' }
                    @{ Failure = 'marker' }
                ) {
            $prior = '1' * 40
            $candidate = '2' * 40
            $legacy = '3' * 40
            $direction = [pscustomobject]@{
                version = 2
                state = 'TARGET_ACTIVE'
                targetRelease = '4' * 40
                currentRelease = $prior
                legacyRelease = $legacy
                manifestDigest = '5' * 64
                evidenceDigest = '6' * 64
                backupIdentity = '7' * 64
                legacyDropped = $true
            }
            $script:deploymentReleaseState = @{
                current = "C:\data\releases\$prior"
                previous = "C:\data\releases\$legacy"
                switches = 0
                events = [Collections.Generic.List[string]]::new()
            }
            $config = [pscustomobject]@{
                programDataRoot='C:\data'; productionPort=8080; remote='origin'; branch='main'
            }
            Mock Read-ProductionConfig { $config }
            Mock Enter-DeploymentLock { [IO.MemoryStream]::new() }
            Mock Read-ProductionDomainSchemaDirection { $direction }
            Mock Read-ProductionMusicSchemaDirection { $direction }
            Mock Get-JunctionTarget {
                if ($Path -like '*\previous') { $script:deploymentReleaseState.previous }
                else { $script:deploymentReleaseState.current }
            }
            Mock Resolve-OriginMainRelease { $candidate }
            Mock New-ReleaseFromOriginMain { "C:\data\releases\$candidate" }
            Mock Read-ProductionReleaseMusicSchema { 'TARGET' }
            Mock Read-ProductionReleaseDomainSchema { 'TARGET' }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { }
            Mock Ensure-ProductionWriterStartGuardUnderHeldLock { }
            Mock Stop-ProductionWebsiteService {
                [void]$script:deploymentReleaseState.events.Add('stop-suspended')
            }
            Mock Switch-ProductionRelease {
                $script:deploymentReleaseState.switches++
                if ($Release -eq "C:\data\releases\$candidate") {
                    $script:deploymentReleaseState.current = $Release
                    $script:deploymentReleaseState.previous = "C:\data\releases\$prior"
                    if ($Failure -eq 'readiness') {
                        throw 'candidate readiness returned HTTP 503'
                    }
                    return
                }
                $script:deploymentReleaseState.current = $Release
                $script:deploymentReleaseState.previous = "C:\data\releases\$candidate"
                [void]$script:deploymentReleaseState.events.Add('restore-and-verify-prior')
            }
            Mock Write-ProductionDomainSchemaDirection {
                if ($Failure -eq 'marker' -and $CurrentRelease -eq $candidate) {
                    throw 'candidate marker publication failed'
                }
                $direction.currentRelease = $CurrentRelease
                [void]$script:deploymentReleaseState.events.Add("marker:$CurrentRelease")
            }
            Mock Set-ProductionWebsiteRecoveryPolicy {
                [void]$script:deploymentReleaseState.events.Add("recovery:$Policy")
            }
            Mock Remove-ExpiredReleases { }

            { Invoke-ProductionDeploy } | Should -Throw '*prior target-compatible release was restored*'

            $script:deploymentReleaseState.current | Should -Be "C:\data\releases\$prior"
            $direction.currentRelease | Should -Be $prior
            $script:deploymentReleaseState.events | Should -Contain 'restore-and-verify-prior'
            $script:deploymentReleaseState.events | Should -Contain "recovery:Normal"
            Should -Invoke Switch-ProductionRelease -Times 1 -Exactly -ParameterFilter {
                $Release -eq "C:\data\releases\$prior" -and
                $AuthorizationMarkerState -eq 'TARGET_ACTIVE' -and
                $AuthorizationPurpose -eq 'TARGET_DEPLOY' -and
                $AuthorizationRelease -eq $prior -and
                $KeepRecoverySuspended -and
                $WriterAlreadyStopped
            }
        }

        It 'keeps recovery suspended for a caller-owned schema transition' {
            $policies = [Collections.Generic.List[string]]::new()
            Mock Set-ProductionWebsiteRecoveryPolicy { [void]$policies.Add($Policy) }
            Mock Stop-Service { }
            Mock Assert-ProductionWebsiteStopped { }

            Stop-ProductionWebsiteService -ProductionPort 8080 `
                -PortTimeoutMilliseconds 1 `
                -KeepRecoverySuspended

            $policies | Should -Be @('Suspended')
        }

        It 'refuses normal deploy before remote access when schema direction is absent' {
            $lock = [IO.MemoryStream]::new()
            Mock Read-ProductionConfig { [pscustomobject]@{ programDataRoot='C:\data' } }
            Mock Enter-DeploymentLock { $lock }
            Mock Read-ProductionMusicSchemaDirection { $null }
            Mock Get-ProductionMusicMigrationActivationNoLock { throw 'unknown' }
            Mock Resolve-OriginMainRelease { throw 'remote must not be read' }

            { Invoke-ProductionDeploy } | Should -Throw '*marker is absent*'

            Should -Invoke Resolve-OriginMainRelease -Times 0
        }

        It 'permits a proven inactive fresh legacy deploy without creating a marker' {
            $legacy = '1111111111111111111111111111111111111111'
            $next = '2222222222222222222222222222222222222222'
            Mock Read-ProductionConfig {
                [pscustomobject]@{ programDataRoot='C:\data'; remote='origin'; branch='main' }
            }
            Mock Enter-DeploymentLock { [IO.MemoryStream]::new() }
            Mock Read-ProductionMusicSchemaDirection { $null }
            Mock Get-ProductionMusicMigrationActivationNoLock { $false }
            Mock Resolve-OriginMainRelease { $next }
            Mock New-ReleaseFromOriginMain { "C:\data\releases\$next" }
            Mock Read-ProductionReleaseMusicSchema { 'LEGACY' }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { }
            Mock Switch-ProductionRelease { }
            Mock Remove-ExpiredReleases { }
            Mock Write-ProductionMusicSchemaDirection { throw 'marker must remain absent' }

            Invoke-ProductionDeploy

            Should -Invoke Switch-ProductionRelease -Times 1
            Should -Invoke Write-ProductionMusicSchemaDirection -Times 0
        }

        It 'holds one deploy lock through legacy reconciliation, switch, marker, start, and health' {
            $events = [System.Collections.Generic.List[string]]::new()
            $lock = [pscustomobject]@{ }
            $lock | Add-Member ScriptMethod Dispose { [void]$events.Add('lock:release') }
            $legacy = '1111111111111111111111111111111111111111'
            $target = '2222222222222222222222222222222222222222'
            $config = [pscustomobject]@{ programDataRoot='C:\data'; productionPort=8443; remote='origin'; branch='main' }
            Mock Read-ProductionConfig { $config }
            Mock Enter-DeploymentLock { [void]$events.Add('lock:acquire'); $lock }
            Mock Read-ProductionMusicSchemaDirection { [pscustomobject]@{ state='LEGACY_ACTIVE_RECONCILIATION_REQUIRED'; targetRelease=$target; legacyRelease=$legacy } }
            Mock Resolve-OriginMainRelease { $target }
            Mock New-ReleaseFromOriginMain { "C:\data\releases\$target" }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { [void]$events.Add('candidate') }
            Mock Assert-ReleasePath { $Release }
            Mock Get-JunctionTarget { "C:\data\releases\$legacy" }
            Mock Ensure-ProductionWriterStartGuardUnderHeldLock {
                [void]$events.Add('stop-and-guard')
            }
            Mock Invoke-ProductionMusicRuntimeReconciliationNoLock { [void]$events.Add('reconcile') }
            Mock Set-AtomicJunction { [void]$events.Add("junction:$([IO.Path]::GetFileName($Path))") }
            Mock Write-ProductionMusicSchemaDirection { [void]$events.Add("marker:$State") }
            Mock Start-Service { [void]$events.Add('start') }
            Mock Test-ProductionEndpoints { [void]$events.Add('health') }
            Mock Test-ProductionPublicEndpoints { [void]$events.Add('public-health') }
            Mock Set-ProductionWebsiteRecoveryPolicy { [void]$events.Add('recovery-normal') }
            Mock Remove-ExpiredReleases { [void]$events.Add('cleanup') }

            Invoke-ProductionDeploy

            $events | Should -Be @(
                'lock:acquire','candidate','stop-and-guard','reconcile','junction:previous','junction:current',
                'marker:TARGET_ACTIVE','start','health','public-health','recovery-normal',
                'cleanup','lock:release')
        }

        It 'keeps the writer stopped and marker legacy when reconciliation fails' {
            $lock = [IO.MemoryStream]::new()
            $legacy = '1111111111111111111111111111111111111111'
            $target = '2222222222222222222222222222222222222222'
            Mock Read-ProductionConfig { [pscustomobject]@{ programDataRoot='C:\data'; productionPort=8443; remote='origin'; branch='main' } }
            Mock Enter-DeploymentLock { $lock }
            Mock Read-ProductionMusicSchemaDirection { [pscustomobject]@{ state='LEGACY_ACTIVE_RECONCILIATION_REQUIRED'; targetRelease=$target; legacyRelease=$legacy } }
            Mock Resolve-OriginMainRelease { $target }
            Mock New-ReleaseFromOriginMain { "C:\data\releases\$target" }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { }
            Mock Assert-ReleasePath { $Release }
            Mock Get-JunctionTarget { "C:\data\releases\$legacy" }
            Mock Stop-ProductionWebsiteService { }
            Mock Invoke-ProductionMusicRuntimeReconciliationNoLock { throw 'reconcile failed' }
            Mock Set-AtomicJunction { }
            Mock Write-ProductionMusicSchemaDirection { }
            Mock Start-Service { }
            Mock Grant-CoordinatedProductionWriterStart { }

            { Invoke-ProductionDeploy } | Should -Throw '*writer remains stopped*'

            Should -Invoke Ensure-ProductionWriterStartGuardUnderHeldLock -Times 1
            Should -Invoke Stop-ProductionWebsiteService -Times 1
            Should -Invoke Set-AtomicJunction -Times 0
            Should -Invoke Write-ProductionMusicSchemaDirection -Times 0
            Should -Invoke Start-Service -Times 0
        }

        It 'rechecks automatic mode under deploy.lock and never reconciles after a legacy race' {
            $legacy = '1111111111111111111111111111111111111111'
            $target = '2222222222222222222222222222222222222222'
            Mock Read-ProductionConfig { [pscustomobject]@{ programDataRoot='C:\data' } }
            Mock Enter-DeploymentLock { [IO.MemoryStream]::new() }
            Mock Read-ProductionMusicSchemaDirection {
                [pscustomobject]@{
                    state='LEGACY_ACTIVE_RECONCILIATION_REQUIRED'
                    targetRelease=$target
                    legacyRelease=$legacy
                }
            }
            Mock Resolve-OriginMainRelease { throw 'remote must not be read' }
            Mock Invoke-ProductionMusicRuntimeReconciliationNoLock { throw 'must not reconcile' }

            { Invoke-ProductionDeploy -Automatic } | Should -Throw '*Automatic deployment is blocked*'
            Should -Invoke Resolve-OriginMainRelease -Times 0
            Should -Invoke Invoke-ProductionMusicRuntimeReconciliationNoLock -Times 0
        }

        It 'protects marker-owned target and legacy releases from expiry cleanup' {
            $root = Join-Path $TestDrive 'retention'
            $releases = Join-Path $root 'releases'
            New-Item -ItemType Directory -Path $releases -Force | Out-Null
            $target = '1' * 40
            $legacy = '2' * 40
            foreach ($name in @($target,$legacy,('3' * 40))) {
                New-Item -ItemType Directory -Path (Join-Path $releases $name) | Out-Null
            }
            $config = [pscustomobject]@{ programDataRoot=$root; releaseRetention=0 }
            Mock Get-JunctionTarget { $null }
            Mock Read-ProductionMusicSchemaDirection {
                [pscustomobject]@{ state='TARGET_ACTIVE'; targetRelease=$target; legacyRelease=$legacy }
            }
            Mock Assert-ReleasePath { $Path }

            Remove-ExpiredReleases -Config $config

            Test-Path (Join-Path $releases $target) | Should -BeTrue
            Test-Path (Join-Path $releases $legacy) | Should -BeTrue
            Test-Path (Join-Path $releases ('3' * 40)) | Should -BeFalse
        }

        It 'surfaces release enumeration failures before reporting cleanup complete' {
            $config = [pscustomobject]@{
                programDataRoot = Join-Path $TestDrive 'retention-query-failure'
                releaseRetention = 0
            }
            Mock Get-JunctionTarget { $null }
            Mock Read-ProductionMusicSchemaDirection { $null }
            Mock Get-ChildItem { Write-Error 'simulated release enumeration failure' } `
                -ParameterFilter { $Path -like '*releases' }
            Mock Remove-Item { }

            { Remove-ExpiredReleases -Config $config } |
                Should -Throw '*simulated release enumeration failure*'

            Should -Invoke Remove-Item -Times 0 -Exactly
        }

        It 'initializes target direction only after explicit verified cutover under deploy lock' {
            $events = [System.Collections.Generic.List[string]]::new()
            $target = '2222222222222222222222222222222222222222'
            $legacy = '1111111111111111111111111111111111111111'
            $lock = [pscustomobject]@{ }
            $lock | Add-Member ScriptMethod Dispose { [void]$events.Add('lock:release') }
            Mock Read-ProductionConfig { [pscustomobject]@{ programDataRoot='C:\data'; productionPort=8443 } }
            Mock Enter-DeploymentLock { [void]$events.Add('lock:acquire'); $lock }
            Mock Read-ProductionMusicSchemaDirection {
                [pscustomobject]@{ state='TARGET_ACTIVE'; targetRelease=$target; legacyRelease=$legacy }
            }
            Mock Get-JunctionTarget {
                if ($Path -like '*previous') { "C:\data\releases\$legacy" }
                else { "C:\data\releases\$target" }
            }
            Mock Test-ProductionEndpoints { [void]$events.Add('health') }
            Mock Test-ProductionPublicEndpoints { [void]$events.Add('public-health') }
            Mock Write-ProductionMusicSchemaDirection { [void]$events.Add("marker:$State") }
            Mock Set-ProductionWebsiteRecoveryPolicy { [void]$events.Add('recovery-normal') }

            Confirm-ProductionMusicTargetActive `
                -TargetRelease $target `
                -LegacyRelease $legacy `
                -MigrationVerified

            $events | Should -Be @(
                'lock:acquire','health','public-health','marker:TARGET_ACTIVE',
                'recovery-normal','lock:release')
        }

        It 'resumes a pending exact target cutover only under lock and stops again on failure' {
            $target = '2222222222222222222222222222222222222222'
            $legacy = '1111111111111111111111111111111111111111'
            Mock Read-ProductionConfig { [pscustomobject]@{ programDataRoot='C:\data'; productionPort=8080 } }
            Mock Enter-DeploymentLock { [IO.MemoryStream]::new() }
            Mock Read-ProductionMusicSchemaDirection {
                [pscustomobject]@{ state='TARGET_CUTOVER_IN_PROGRESS'; targetRelease=$target; legacyRelease=$legacy }
            }
            Mock Get-JunctionTarget {
                if ($Path -like '*previous') { "C:\data\releases\$legacy" }
                else { "C:\data\releases\$target" }
            }
            Mock Start-Service { }
            Mock Grant-CoordinatedProductionWriterStart { }
            Mock Test-ProductionEndpoints { throw 'health failed' }
            Mock Test-ProductionPublicEndpoints { }
            Mock Stop-ProductionWebsiteService { }
            Mock Write-ProductionMusicSchemaDirection { }

            {
                Confirm-ProductionMusicTargetActive `
                    -TargetRelease $target `
                    -LegacyRelease $legacy `
                    -MigrationVerified
            } | Should -Throw '*writer remains stopped*'

            Should -Invoke Start-Service -Times 1
            Should -Invoke Stop-ProductionWebsiteService -Times 1
            Should -Invoke Write-ProductionMusicSchemaDirection -Times 0
        }

        It 'initializes target direction before releasing the first migration cutover lock' {
            $events = [System.Collections.Generic.List[string]]::new()
            $target = '2222222222222222222222222222222222222222'
            $legacy = '1111111111111111111111111111111111111111'
            $lock = [pscustomobject]@{ }
            $lock | Add-Member ScriptMethod Dispose { [void]$events.Add('lock:release') }
            Mock Read-ProductionConfig { [pscustomobject]@{ programDataRoot='C:\data'; remote='origin'; branch='main' } }
            Mock Enter-DeploymentLock { [void]$events.Add('lock:acquire'); $lock }
            Mock Read-ProductionMusicSchemaDirection { $null }
            Mock Get-ProductionMusicMigrationActivationNoLock { $false }
            Mock Assert-ReleasePath { $Path }
            Mock Resolve-OriginMainRelease { $target }
            Mock New-ReleaseFromOriginMain { "C:\data\releases\$target" }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { [void]$events.Add('candidate') }
            Mock Ensure-ProductionWriterStartGuardUnderHeldLock {
                [void]$events.Add('guard-upgrade')
            }
            Mock Switch-ProductionRelease { [void]$events.Add('switch-and-health') }
            Mock Get-JunctionTarget { "C:\data\releases\$legacy" }
            Mock Write-ProductionMusicSchemaDirection { [void]$events.Add("marker:$State") }
            Mock Set-ProductionWebsiteRecoveryPolicy { [void]$events.Add('recovery-normal') }
            Mock Remove-ExpiredReleases { [void]$events.Add('cleanup') }

            Invoke-ProductionDeploy -MusicSchemaCutover

            $events | Should -Be @(
                'lock:acquire','candidate','guard-upgrade','marker:TARGET_CUTOVER_IN_PROGRESS',
                'switch-and-health','marker:TARGET_ACTIVE','recovery-normal',
                'cleanup','lock:release')
        }

        It 'disables a pre-guard service before publication and restores Automatic only after verification' {
            $events = [Collections.Generic.List[string]]::new()
            $config = [pscustomobject]@{ programDataRoot='C:\data'; productionPort=8080 }
            Mock Set-ProductionWebsiteStartupType {
                [void]$events.Add("startup:$StartupType")
            }
            Mock Stop-ProductionWebsiteService {
                if (-not $KeepRecoverySuspended) { throw 'recovery was not suspended' }
                [void]$events.Add('stop-suspended')
            }
            Mock Install-CoordinatedProductionWriterStartGuardBundle {
                [void]$events.Add('bundle-verified')
            }
            Mock Start-Service { throw 'writer must not start during guard upgrade' }

            & $script:ensureGuardImplementation -Config $config

            $events | Should -Be @(
                'startup:Disabled','stop-suspended','bundle-verified','startup:Automatic')
            Should -Invoke Start-Service -Times 0
        }

        It 'publishes the current Manual XML over a compatible base service bundle' {
            $config = [pscustomobject]@{
                programDataRoot = 'C:\data'
                productionPort = 8080
            }
            $expectedWinSw = 'a' * 64
            Mock Get-ProductionWinSwSha256 { $expectedWinSw }
            Mock Publish-ProductionWriterStartGuardBundle { } `
                -ModuleName Production.WriterStart
            Mock Assert-ProductionWebsiteServiceBoundary { }

            Install-CoordinatedProductionWriterStartGuardBundle -Config $config

            Should -Invoke Publish-ProductionWriterStartGuardBundle `
                -Times 1 `
                -Exactly `
                -ModuleName Production.WriterStart `
                -ParameterFilter {
                    $SourceWinSwPath -eq 'C:\data\service\ChristopherBellDev.exe' -and
                    $SourceServiceXmlPath -like '*service\ChristopherBellDev.xml' -and
                    $ExpectedWinSwSha256 -eq $expectedWinSw -and
                    $ExpectedServiceXmlSha256 -match '^[0-9a-f]{64}$'
                }
        }

        It 'refuses a guard upgrade on an unsafe root before changing the service' {
            $config = [pscustomobject]@{
                programDataRoot = 'C:\attacker-controlled'
                productionPort = 8080
            }
            Mock Assert-ProductionFixedRootBoundary {
                throw ('Production root boundary is not guarded. ' +
                    'Run guarded prod install before retrying.')
            }
            Mock Set-ProductionWebsiteStartupType { throw 'startup type was reached' }
            Mock Stop-ProductionWebsiteService { throw 'service stop was reached' }
            Mock Install-CoordinatedProductionWriterStartGuardBundle {
                throw 'publication was reached'
            }

            { & $script:ensureGuardImplementation -Config $config } |
                Should -Throw '*Run guarded prod install before retrying*'
            Should -Invoke Set-ProductionWebsiteStartupType -Times 0 -Exactly
            Should -Invoke Stop-ProductionWebsiteService -Times 0 -Exactly
            Should -Invoke Install-CoordinatedProductionWriterStartGuardBundle -Times 0 -Exactly
        }

        It 'keeps a pre-guard service Disabled across publication failure' -ForEach @(
            @{ Failure='staging failed' },
            @{ Failure='first guard file publication failed' },
            @{ Failure='publisher process died after first file' }
        ) {
            $config = [pscustomobject]@{ programDataRoot='C:\data'; productionPort=8080 }
            $script:startupType = 'Automatic'
            Mock Set-ProductionWebsiteStartupType {
                $script:startupType = $StartupType
            }
            Mock Stop-ProductionWebsiteService { }
            Mock Install-CoordinatedProductionWriterStartGuardBundle {
                throw $Failure
            }
            Mock Start-Service { throw 'writer must not start' }

            { & $script:ensureGuardImplementation -Config $config } |
                Should -Throw "*$Failure*"

            $script:startupType | Should -Be 'Disabled'
            Should -Invoke Stop-ProductionWebsiteService -ParameterFilter {
                $KeepRecoverySuspended
            }
            Should -Invoke Set-ProductionWebsiteStartupType -Times 0 -ParameterFilter {
                $StartupType -eq 'Automatic'
            }
            Should -Invoke Start-Service -Times 0
        }

        It 'does not stop or publish when Disabled startup verification fails' {
            $config = [pscustomobject]@{ programDataRoot='C:\data'; productionPort=8080 }
            Mock Set-ProductionWebsiteStartupType { throw 'Disabled startup type was not verified' }
            Mock Stop-ProductionWebsiteService { throw 'stop must not run' }
            Mock Install-CoordinatedProductionWriterStartGuardBundle {
                throw 'publication must not run'
            }

            { & $script:ensureGuardImplementation -Config $config } |
                Should -Throw '*Disabled startup type was not verified*'

            Should -Invoke Stop-ProductionWebsiteService -Times 0
            Should -Invoke Install-CoordinatedProductionWriterStartGuardBundle -Times 0
        }

        It 're-disables the service when Automatic restoration cannot be verified' {
            $config = [pscustomobject]@{ programDataRoot='C:\data'; productionPort=8080 }
            $script:startupType = 'Automatic'
            Mock Set-ProductionWebsiteStartupType {
                if ($StartupType -eq 'Automatic') {
                    $script:startupType = 'Automatic'
                    throw 'Automatic startup type was not verified'
                }
                $script:startupType = 'Disabled'
            }
            Mock Stop-ProductionWebsiteService { }
            Mock Install-CoordinatedProductionWriterStartGuardBundle { }

            { & $script:ensureGuardImplementation -Config $config } |
                Should -Throw '*Automatic startup type was not verified*'

            $script:startupType | Should -Be 'Disabled'
            Should -Invoke Set-ProductionWebsiteStartupType -Times 2 -ParameterFilter {
                $StartupType -eq 'Disabled'
            }
        }

        It 'stops the target writer and retains pending direction when cutover marker finalization fails' {
            $target = '2222222222222222222222222222222222222222'
            $legacy = '1111111111111111111111111111111111111111'
            Mock Read-ProductionConfig { [pscustomobject]@{ programDataRoot='C:\data'; productionPort=8080; remote='origin'; branch='main' } }
            Mock Enter-DeploymentLock { [IO.MemoryStream]::new() }
            Mock Read-ProductionMusicSchemaDirection { $null }
            Mock Get-ProductionMusicMigrationActivationNoLock { $false }
            Mock Assert-ReleasePath { $Path }
            Mock Get-JunctionTarget { "C:\data\releases\$legacy" }
            Mock Resolve-OriginMainRelease { $target }
            Mock New-ReleaseFromOriginMain { "C:\data\releases\$target" }
            Mock Install-SharedFolderRuntime { }
            Mock Invoke-CandidateReleaseValidation { }
            Mock Switch-ProductionRelease { }
            Mock Write-ProductionMusicSchemaDirection {
                if ($State -eq 'TARGET_ACTIVE') { throw 'final marker failed' }
            }
            Mock Stop-ProductionWebsiteService { }
            Mock Remove-ExpiredReleases { }

            { Invoke-ProductionDeploy -MusicSchemaCutover } | Should -Throw '*writer remains stopped*'

            Should -Invoke Write-ProductionMusicSchemaDirection -Times 1 -ParameterFilter {
                $State -eq 'TARGET_CUTOVER_IN_PROGRESS'
            }
            Should -Invoke Stop-ProductionWebsiteService -Times 1
        }
    }
}
