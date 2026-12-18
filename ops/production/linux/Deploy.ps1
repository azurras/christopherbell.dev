#Requires -Version 7.4
param(
    [string]$HomeDirectory = (Join-Path $env:LOCALAPPDATA 'ChristopherBell\release'),
    [switch]$Rollback,
    [switch]$CompatibilityVerified
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$PSNativeCommandUseErrorActionPreference = $true

function Read-Reply($Stream) {
    $line = ''
    while (($byte = $Stream.ReadByte()) -ne 10) {
        if ($byte -lt 32 -or $byte -gt 126 -or $line.Length -gt 150) { throw 'Unexpected release reply' }
        $line += [char]$byte
    }
    return $line
}

function Save-Checkpoint($Stream, $Header, $Directory) {
    if ($Header -cnotmatch '^backup ([1-9][0-9]{0,8}) ([0-9a-f]{64})$') { throw 'Invalid backup header' }
    $size = [int]$Matches[1]
    $expected = $Matches[2]
    if ($size -gt 256MB) { throw 'Backup exceeds the DPAPI transfer limit' }
    $data = [byte[]]::new($size)
    $Stream.ReadExactly($data, 0, $size)
    if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($data)) -ne $expected) {
        throw 'Checkpoint checksum mismatch'
    }
    $scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
    $protected = [Security.Cryptography.ProtectedData]::Protect($data, $null, $scope)
    $file = Join-Path $Directory "$(Get-Date -Format yyyyMMdd-HHmmss)-$expected.tgz.dpapi"
    [IO.File]::WriteAllBytes($file, $protected)
    $copy = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file), $null, $scope)
    if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($copy)) -ne $expected) {
        throw 'Checkpoint checksum mismatch'
    }
    Write-Host "Verified encrypted checkpoint $file"
    return $expected
}

function Confirm-PublicRelease($Revision) {
    foreach ($name in 'christopherbell.dev','www.christopherbell.dev') {
        $base = "https://$name/actuator"
        $health = Invoke-RestMethod "$base/health/readiness" -TimeoutSec 15
        $info = Invoke-RestMethod "$base/info" -TimeoutSec 15
        if ($health.status -ne 'UP' -or $info.build.version -cne "0.0.0-dev.$Revision") {
            throw "Unexpected public release at $name"
        }
    }
}

function Get-MainRevision {
    return gh api repos/azurras/christopherbell.dev/commits/main --jq .sha
}

if ($MyInvocation.InvocationName -eq '.') { return }
$settings = Get-Content -Raw (Join-Path $HomeDirectory host.json) | ConvertFrom-Json
$ip = @(Get-NetNeighbor -AddressFamily IPv4 -LinkLayerAddress $settings.mac |
    Where-Object State -In Reachable,Stale,Delay,Probe,Permanent | Select-Object -ExpandProperty IPAddress -Unique)
if ($ip.Count -ne 1) { throw 'Cannot identify a unique guest address' }
$ssh = @('-T','-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes',
    '-o',"HostKeyAlias=$($settings.alias)",'-o',"UserKnownHostsFile=$($settings.knownHosts)",
    '-i',$settings.key,"$($settings.user)@$($ip[0])")
$repo = 'azurras/christopherbell.dev'
if ($Rollback) {
    if (!$CompatibilityVerified) { throw 'Verify schema and file compatibility before rollback' }
    $record = ssh.exe @ssh sudo -n cat /srv/christopherbell/control/previous
    $mode = 'rollback'
} else {
    $mode = 'release'
    $head = Get-MainRevision
    $run = gh api "repos/$repo/actions/workflows/ci.yml/runs?branch=main&head_sha=$head" --jq '[.workflow_runs[] | select(.event=="push" or .event=="workflow_dispatch")] | max_by(.run_number)' | ConvertFrom-Json
    if (!$run -or $run.conclusion -ne 'success' -or $run.head_sha -cne $head) { throw 'Main has no passing current CI run' }
    $directory = [IO.Directory]::CreateTempSubdirectory('cbell-release-')
    try {
        gh run download $run.id -R $repo -n linux-release -D $directory.FullName
        $record = Get-Content -Raw (Join-Path $directory release.txt)
    } finally {
        $directory.Delete($true)
    }
}
if ($record -cnotmatch '^([a-f0-9]{40}) (ghcr\.io/azurras/christopherbell\.dev@sha256:[a-f0-9]{64})\n?$') {
    throw 'Invalid release identity'
}
$revision = $Matches[1]
$image = $Matches[2]
if (!$Rollback -and ($revision -cne $head -or (Get-MainRevision) -cne $head)) { throw 'Main changed' }
$start = [Diagnostics.ProcessStartInfo]::new('ssh.exe')
$start.RedirectStandardInput = $start.RedirectStandardOutput = $true
$start.UseShellExecute = $false
foreach ($arg in ($ssh + @('sudo','-n','timeout','1200','/opt/cbell/release.sh',$revision,$image,$mode))) {
    $start.ArgumentList.Add($arg)
}
$session = [Diagnostics.Process]::Start($start)
try {
    $session.StandardInput.NewLine = [char]10
    $stream = $session.StandardOutput.BaseStream
    $reply = Read-Reply $stream
    if ($reply -ne 'current') {
        $hash = Save-Checkpoint $stream $reply $HomeDirectory
        if (!$Rollback -and (Get-MainRevision) -cne $revision) { throw 'Main changed during backup' }
        $session.StandardInput.WriteLine($hash)
        $session.StandardInput.Flush()
        if ((Read-Reply $stream) -ne 'ready') { throw 'Guest activation failed' }
        Confirm-PublicRelease $revision
        $session.StandardInput.WriteLine($revision)
        $session.StandardInput.Flush()
        if ((Read-Reply $stream) -ne 'complete') { throw 'Guest did not confirm activation' }
    } else {
        Confirm-PublicRelease $revision
    }
    $session.WaitForExit()
    if ($session.ExitCode) { throw "SSH failed with exit $($session.ExitCode)" }
    Write-Host "Verified $revision on both public names"
} finally {
    $session.StandardInput.Close()
    $session.Dispose()
}
