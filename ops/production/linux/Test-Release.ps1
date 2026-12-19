#Requires -Version 7.4
# Exercise only the optional shortcut. Never open an SSH session in a unit test.
$ErrorActionPreference = 'Stop'
function Get-NetNeighbor { [pscustomobject]@{ State = 'Permanent'; IPAddress = '127.0.0.1' } }
function ssh.exe { $args -join ' ' }
$folder = [IO.Directory]::CreateTempSubdirectory('cbell-proof-')
try {
    '{"mac":"fixture","user":"operator","alias":"guest","key":"test","knownHosts":"known"}' |
        Set-Content (Join-Path $folder host.json)
    $launcher = Join-Path $PSScriptRoot Deploy.ps1
    $command = & $launcher -HomeDirectory $folder.FullName
    if (!$command.EndsWith('operator@127.0.0.1 sudo -n /opt/cbell/release.sh')) { throw 'Wrong host command' }
    try {
        & $launcher -HomeDirectory $folder.FullName -Rollback
        throw 'Accepted unconfirmed rollback'
    } catch {
        if ($_.Exception.Message -notlike 'Verify schema*') { throw }
    }
    'Shortcut invokes only the guest command and refuses unconfirmed rollback.'
} finally {
    $folder.Delete($true)
}
