#Requires -Version 7.4
. "$PSScriptRoot/Deploy.ps1"
$folder = [IO.Directory]::CreateTempSubdirectory('cbell-proof-')
try {
    $data = [Text.Encoding]::UTF8.GetBytes('synthetic checkpoint')
    $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($data)).ToLowerInvariant()
    $header = "backup $($data.Length) $hash"
    $reply = Save-Checkpoint ([IO.MemoryStream]::new($data)) $header $folder.FullName
    if ($reply -cne $hash) { throw 'Wrong acknowledgement' }
    $data[0] = 0
    try {
        Save-Checkpoint ([IO.MemoryStream]::new($data)) $header $folder.FullName
        throw 'Accepted corruption'
    } catch {
        if ($_.Exception.Message -ne 'Checkpoint checksum mismatch') { throw }
    }
    'DPAPI round trip passed. Corruption refused.'
} finally {
    $folder.Delete($true)
}
