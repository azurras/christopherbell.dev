#Requires -Version 7.4
param(
    [string]$HomeDirectory = (Join-Path $env:LOCALAPPDATA 'ChristopherBell\release'),
    [switch]$Rollback,
    [switch]$CompatibilityVerified
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$PSNativeCommandUseErrorActionPreference = $true

$settings = Get-Content -Raw (Join-Path $HomeDirectory host.json) | ConvertFrom-Json
$ip = @(Get-NetNeighbor -AddressFamily IPv4 -LinkLayerAddress $settings.mac |
    Where-Object State -In Reachable,Stale,Delay,Probe,Permanent | Select-Object -ExpandProperty IPAddress -Unique)
if ($ip.Count -ne 1) { throw 'Cannot identify a unique guest address' }
$ssh = @('-T','-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes',
    '-o',"HostKeyAlias=$($settings.alias)",'-o',"UserKnownHostsFile=$($settings.knownHosts)",
    '-i',$settings.key,"$($settings.user)@$($ip[0])")
$arguments = @()
if ($Rollback) {
    if (!$CompatibilityVerified) { throw 'Verify schema and file compatibility before rollback' }
    $arguments += 'rollback-compatible'
}
ssh.exe @ssh sudo -n /opt/cbell/release.sh @arguments
