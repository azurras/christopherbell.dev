# christopherbell.dev Linux production runbook

Verified on December 3, 2026. Use this runbook for the live Linux installation. All Windows storage and backups in this procedure use C:. The Windows production services are the retired source.

## Release the website

Use this procedure after installing the launcher. Sections 1 to 9 describe the legacy cutover and manual recovery. Keep the old writer disabled. Do not use the old systemd start command after Compose takes ownership.

1. Install root-owned copies of `ops/production/linux/{backup.sh,release.sh,inventory.js,live.yaml}` and `ops/production/portable/compose.yaml` in `/opt/cbell`. Set mode 0755 on both scripts. Use LF line endings. Keep the existing project and directories in section 2. Keep the original files for recovery. Update installed tools separately after review.
2. Copy `Deploy.ps1` to a private Windows directory under `%LOCALAPPDATA%\ChristopherBell\release`. Create `host.json` there with the guest MAC address in `mac`, SSH account in `user`, pinned alias in `alias`, and absolute identity and known-hosts paths in `key` and `knownHosts`. Verify the MAC and pinned key at the console. Require one matching IPv4 neighbor. Use PowerShell 7.4 or newer and authenticated GitHub CLI.
3. After main CI succeeds, make the website package public in GitHub Packages. Confirm anonymous pull by digest. Create a shortcut to `pwsh.exe -NoProfile -File "<installed path>\Deploy.ps1"`. Run it during a maintenance window. It stops the website for a coordinated backup and container replacement. Confirm the exact SHA on both public names.
4. For the existing tunnel with a 127.0.0.1:8080 origin, place the private TUNNEL_TOKEN in a root-only `tunnel.env` in the project. Start the ingress profile with the command below. Check connector registration, stop Windows Cloudflared and verify both public names. Restore Windows ingress if verification fails. Disable the old forwarding tasks and relay only after verifying a container restart and independent SSH discovery.
5. After a recovery rehearsal and verified release, schedule the shortcut command every five minutes as the same Windows user. Prevent overlapping runs. Disable the schedule for maintenance. Production Watch checks the public routes and deployment lag.

Run Compose as root from the production directory after the first successful switch. Omit the ingress profile until the token is installed.

~~~bash
docker compose -p christopherbell-production --project-directory "$PWD" \
  --env-file control/current.env -f /opt/cbell/compose.yaml -f /opt/cbell/live.yaml \
  --profile ingress up -d --wait --wait-timeout 180
~~~

### Recover a release

Each checkpoint is a gzip tar archive protected with Windows DPAPI CurrentUser. Use the same account and machine to call ProtectedData.Unprotect with CurrentUser. Compare the SHA-256 of the decrypted archive to the filename. Keep plaintext private. The archive includes db.gz, source.json, application files, config and release controls. Restore db.gz as shown in section 7 and compare the inventory before admission. Keep a separately recoverable off-host copy. The launcher rejects compressed checkpoints over 256 MiB. Monitor free space and retain verified recovery points.

A pending marker blocks retries. Inspect the running image, database lock, owner, logs and backup before intervention. If capture failed, check that MongoDB is unlocked. If the new writer never ran, restore the previous environment and held owner together. Start the prior service and verify its revision. After admission, preserve new writes. Resolve the failure and verify the public build before archiving pending. Never clear a hold to bypass a mismatch.

For a previous registry release, confirm schema and file compatibility and stop the schedule. Run the launcher with `-Rollback -CompatibilityVerified`. This also works after failed admission if pending matches the installed container and owner and MongoDB is healthy. Keep pending in place for this check. The launcher targets only the recorded previous digest, takes a new backup and leaves control/paused in place. Remove that pause only after resolving the original failure. The first switch from a local image requires manual legacy recovery. A data restore needs separate authorization.

## 1. Quick checks

Run on Windows in PowerShell.

~~~powershell
$site = 'https://christopherbell.dev'
Invoke-RestMethod "$site/actuator/health/readiness"
(Invoke-RestMethod "$site/actuator/info").build.version
Get-Service ChristopherBellDev,MongoDB,Cloudflared,iphlpsvc |
  Select-Object Name,Status,StartType
netsh interface portproxy show v4tov4
~~~

Expected at cutover. Both public hostnames returned HTTP 200, readiness was UP, and the build contained revision b89095146f7a6e2c97243ae5e18a7d9a06bff0dd. Cloudflared and IP Helper run on Windows. The old Windows website and MongoDB services stay stopped and disabled. The Windows deployment task ChristopherBellAutoDeploy stays disabled.

## 2. Layout and access

| Component | Live location |
| --- | --- |
| Hyper-V VM | ChristopherBell-Linux-Rehearsal on the Windows host |
| Linux operator account | rehearsal, with existing administrative access |
| Linux production directory | /srv/christopherbell |
| Compose project | christopherbell-production, using compose.yaml and website.yaml |
| Linux boot units | christopherbell-website.service and christopherbell-relay.service |
| Database | christopherbell in christopherbell-production-mongo-1, MongoDB 8.3.2 |
| Database files | /srv/christopherbell/data |
| Website secrets and settings | /srv/christopherbell/config |
| Durable owner marker | /srv/christopherbell/control/owner |
| Logs | /srv/christopherbell/logs, Docker logs and the systemd journal |
| App-managed files | /srv/christopherbell/shared, /srv/christopherbell/private, /srv/christopherbell/music |
| Verified cutover backup | C:\ProgramData\christopherbell.dev\migration\linux-handoff-APPROVED_CHECKPOINT |

Public traffic flows through Cloudflare to the Windows Cloudflared connector, Windows 127.0.0.1:8080, the guest's private relay at GUEST_IPV4:18087, Linux loopback port 18085, and the website on port 8080. Windows loopback port 18086 is the private test route. The relay accepts the Windows host address WINDOWS_RELAY_IPV4. Both addresses come from the current Hyper-V network and can change.

Run this PowerShell block on Windows to use the installed SSH identity and pinned host key. Treat the identity file as a credential.

~~~powershell
$ops = Join-Path $env:LOCALAPPDATA 'ChristopherBell\linux-install-media'
Set-Location -LiteralPath $ops
$guest = (Get-Content -Raw -LiteralPath 'rehearsal-current-ip.txt').Trim()
# Replace PINNED_HOST_ALIAS with the alias in the trusted known-hosts file.
$opts = @('-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
          '-o','HostKeyAlias=PINNED_HOST_ALIAS','-o',
          'UserKnownHostsFile=rehearsal_known_hosts','-i','rehearsal_ed25519')
ssh.exe @opts "rehearsal@$guest"
~~~

If the IP file is stale, read the IPv4 address from the VM console or use Administrator PowerShell to run Get-VMNetworkAdapter -VMName 'ChristopherBell-Linux-Rehearsal' and inspect IPAddresses. Update the file after verifying the VM identity. Stop on an SSH host-key mismatch and verify the key at the VM console before updating trust.

## 3. Start, stop, restart and troubleshoot

Run on Linux.

~~~bash
sudo systemctl status docker christopherbell-website christopherbell-relay --no-pager
sudo docker compose -f /srv/christopherbell/compose.yaml \
  -f /srv/christopherbell/website.yaml --profile live ps
sudo journalctl -u christopherbell-website -n 100 --no-pager
sudo journalctl -u christopherbell-relay -n 60 --no-pager
curl -fsS http://127.0.0.1:18085/actuator/health/readiness
curl -fsS http://127.0.0.1:18085/actuator/info
~~~

- Restart only the website with sudo systemctl restart christopherbell-website. This temporarily interrupts requests. Recheck both the guest and public readiness endpoints and compare the build identity.
- Hold website writes for maintenance with sudo systemctl stop christopherbell-website. For a window that may include a reboot, also record the current owner marker value and disable the boot unit before making changes. Confirm the website container is stopped. Keep Windows writers disabled throughout. Start and re-enable only after validating the intended data and owner.
- Start the website with sudo systemctl start christopherbell-website. If the service stays inactive or exits with code 78, check the marker and directory permissions. The marker must contain linux followed by a space and the exact full image revision. Verify actual ownership and image identity before touching it.
- Avoid copying full logs, environment dumps, or database records into chat or tickets. Filter by timestamp and redact user data and credentials.
- For a public 502, check Linux loopback 18085, Windows loopback 18086, Windows loopback 8080, and then the public URL, in that order. The first failing hop indicates where to look.

### Recover after a Hyper-V address change

1. Use the VM console to run ip -4 route show default and ip -4 -brief address show scope global. On Windows, identify the matching vEthernet adapter IP with Get-NetIPAddress -AddressFamily IPv4.
2. On Linux, edit /etc/systemd/system/christopherbell-relay.service using sudoedit. Set bind to the guest address and range to the Windows host address with /32. If guest firewall rules are active, update the TCP 18087 rule to match that single host and remove the old rule after verification. Keep the relay restricted to the host.
3. Run sudo systemctl daemon-reload and sudo systemctl restart christopherbell-relay. Test the guest relay from Windows before updating the local forwards.
4. In Administrator PowerShell use netsh interface portproxy set v4tov4 listenaddress=127.0.0.1 listenport=8080 connectaddress=GUEST_IPV4 connectport=18087. Repeat for listenport=18086. Substitute the verified address. Check the rules and both local routes, followed by public readiness and build identity.

## 4. Connect to MongoDB and find records

Use SSH and run the shell inside the MongoDB container. MongoDB listens only within the website and database network namespace. No host or public MongoDB port is configured.

~~~bash
sudo docker exec -it christopherbell-production-mongo-1 \
  mongosh 'mongodb://127.0.0.1:27017/christopherbell'
~~~

~~~javascript
db.getName()
db.version()
db.getCollectionNames().sort()
db.whatsforlunch.find(
  { _kind: "restaurant" },
  { _id: 1, _kind: 1, schemaVersion: 1 }
).limit(5)
~~~

The 14 physical collections group multiple kinds. For example, posts live in content, restaurant records in whatsforlunch, and Shared Folder records in shared_folder. Find the collection and kind in the repository's docs/operations/mongodb-collection-catalog.md. The app uses the BSON envelope _id, _kind, schemaVersion, and payload. The _id normally holds kind and legacyId. Copy the full existing BSON ID and preserve its types and field order. Preserve Date, ObjectId and integer types with mongosh or canonical Extended JSON.

## 5. Edit a record or a file

Use the website feature or admin workflow whenever it offers the edit. Those paths update validation, dependent records, audit history, and external state. When a direct correction is necessary, identify the owning feature and exact field first, schedule maintenance, stop the website, and take a current verified backup. Keep a protected canonical EJSON before-image with the backup. Avoid editing application_migrations, application_runtime, credentials, sessions, security roles and internal leases as a routine correction.

This template shows a guarded single-field edit. Substitute a verified collection, kind, exact canonical ID, approved payload path, and typed old and new values. The example intentionally uses placeholders. Run the read and the write separately. Inspect the count and current value before executing the update.

~~~javascript
const collection = db.getCollection("REPLACE_WITH_COLLECTION");
const id = EJSON.parse('REPLACE_WITH_CANONICAL_EJSON_ID');
const identity = { _id: id, _kind: "REPLACE_WITH_KIND" };
const field = "payload.REPLACE_WITH_CONFIRMED_FIELD";
const before = collection.findOne(identity);
if (!before) throw Error("Record missing");
print(EJSON.stringify(before, { relaxed: false }));
~~~

~~~javascript
const oldValue = EJSON.parse('REPLACE_WITH_CANONICAL_OLD_VALUE');
const newValue = EJSON.parse('REPLACE_WITH_CANONICAL_NEW_VALUE');
const result = collection.updateOne(
  { ...identity, [field]: { $eq: oldValue, $exists: true } },
  { $set: { [field]: newValue } },
  { upsert: false }
);
if (result.matchedCount !== 1 || result.modifiedCount !== 1) {
  throw Error("Expected one changed row. Inspect the document before taking further action.");
}
print(EJSON.stringify(collection.findOne(identity), { relaxed: false }));
~~~

Keep the exact before and after values in the change record. To reverse a verified one-field change, use the same filter with the new value as the condition and set the original value. If it no longer matches, preserve the intervening change and investigate. For arrays, nested structures, or changes that span records, use the owning application's domain logic or a reviewed repair specific to that case.

Shared Folder and Music file bytes live under the Linux file roots in section 2. MongoDB stores records such as file-related jobs, audits, recycle state and Music catalog metadata. Edit or replace user files via the owning feature. A direct byte replacement can change checksums or file identity and make stored references stale. Do not edit WiredTiger database files with an editor, copy files into the MongoDB data directory, or make changes inside the disposable website container filesystem. For a coordinated file repair, back up the file and relevant records, stop all writers to that file, preserve Linux permissions, and verify that the owning feature can open it afterward.

## 6. Make a current backup

The cutover archive is a one-time checkpoint. It is not current after later writes. Automated Linux backup and off-host recovery are still pending. For coordinated recovery keep the database archive, any enabled persistent file roots, config and key material, Compose and service definitions, image identity, and verification results from the same maintenance window. Protect that bundle as production data.

For a consistent database capture, stop website and other writers. Confirm no direct Mongo clients are writing. In a maintenance window, a MongoDB fsync write lock can enforce quiescence while you collect the archive and inventory. Always unlock, including after failure. A lock blocks writes across that MongoDB instance. Keep the website stopped until it is released.

~~~bash
set -eu
mongo=christopherbell-production-mongo-1
umask 077
backup=$(mktemp -d "$HOME/cbell-backup.XXXXXXXX")
sudo docker exec "$mongo" mongosh --quiet --eval \
  'if (!db.adminCommand({fsync:1,lock:true}).ok) quit(1)'
unlock() {
  sudo docker exec "$mongo" mongosh --quiet --eval \
    'if (!db.adminCommand({fsyncUnlock:1}).ok) quit(1)'
}
trap unlock EXIT
sudo docker exec "$mongo" mongodump --db christopherbell --archive --gzip \
  > "$backup/christopherbell.archive.gz"
test -s "$backup/christopherbell.archive.gz"
sudo docker exec -i "$mongo" mongorestore --archive --gzip --dryRun \
  --nsInclude 'christopherbell.*' < "$backup/christopherbell.archive.gz"
# Capture the inventory from the next section while the lock is still held.
( cd "$backup"; sha256sum christopherbell.archive.gz > archive.sha256 )
unlock
trap - EXIT
printf '%s\n' "$backup"
~~~

For an actual backup, insert the inventory command before unlocking and copy filesystem components while their writers are stopped. Transfer the staged archive using the pinned SSH identity into an administrator-only C: folder outside the VM. Compare SHA-256 after transfer. Encrypt the archive and companion files at rest before deleting plaintext staging. The cutover used Windows DPAPI LocalMachine with administrator-only storage and verified decryption against the SHA-256. That method depends on this Windows installation. A replacement Windows host needs separate recovery material and an independently recoverable encrypted backup. If C: fails, the VM and the C: backup can be lost together.

### Record and compare inventory

Run the same inventory script on the backup source while fenced and on the restore target before starting the website. Use the inventory script in the cutover operator directory named cutover-inventory.js. It reports indexed metadata, options and a canonical BSON-aware document digest per collection without printing documents. Keep the report next to the archive. Use structural JSON comparison so harmless attribute ordering in index metadata does not make the comparison fail. MongoDB field order within a compound index key is semantically meaningful and must be preserved.

~~~bash
sudo docker exec -i christopherbell-production-mongo-1 \
  mongosh --quiet christopherbell --file /dev/stdin \
  < ./cutover-inventory.js > "$backup/inventory.json"
~~~

## 7. Restore from C:

The verified cutover file is final.archive.gz.dpapi inside the cutover directory in section 2. It contains MongoDB data only. Its expected.json is the matching inventory. It predates all Linux production writes. Work first on a private copy with a disposable target.

On the original Windows host in Administrator PowerShell, decrypt into a directory whose ACL grants only SYSTEM and Administrators. Use an existing approved, protected location. This writes a new file and errors if the destination exists.

~~~powershell
Add-Type -AssemblyName System.Security
# Replace APPROVED_CHECKPOINT with the verified recovery directory.
$source = 'C:\ProgramData\christopherbell.dev\migration\linux-handoff-APPROVED_CHECKPOINT'
$dest = Join-Path $source 'recovery-staging.archive.gz'
$protected = [IO.File]::ReadAllBytes((Join-Path $source 'final.archive.gz.dpapi'))
$bytes = [Security.Cryptography.ProtectedData]::Unprotect(
  $protected, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
$stream = [IO.File]::Open($dest, 'CreateNew', 'Write', 'None')
try { $stream.Write($bytes, 0, $bytes.Length) }
finally { $stream.Dispose(); [Array]::Clear($bytes, 0, $bytes.Length) }
Get-FileHash -LiteralPath $dest -Algorithm SHA256
~~~

Record the hash and compare it after SCP into a private Linux staging folder. Transfer expected.json alongside it. Restore into a fresh MongoDB 8.3.2 instance with no production app attached. This procedure is for an already prepared and isolated MongoDB container. Replace RESTORE_CONTAINER with its verified name. The namespace stays christopherbell in the isolated instance. Keep TTL off for the comparison so expired records cannot disappear mid-check.

~~~bash
set -eu
target=RESTORE_CONTAINER
test "$target" != christopherbell-production-mongo-1
archive=./recovery-staging.archive.gz
test "$(sudo docker exec "$target" mongosh --quiet christopherbell \
  --eval 'print(db.getCollectionInfos().length)')" = 0
sudo docker exec "$target" mongosh --quiet --eval \
  'if (!db.adminCommand({setParameter:1,ttlMonitorEnabled:false}).ok) quit(1)'
sudo docker exec -i "$target" mongorestore --archive --gzip \
  --nsInclude 'christopherbell.*' --dryRun --stopOnError < "$archive"
sudo docker exec -i "$target" mongorestore --archive --gzip \
  --nsInclude 'christopherbell.*' --stopOnError --maintainInsertionOrder < "$archive"
sudo docker exec -i "$target" mongosh --quiet christopherbell --file /dev/stdin \
  < ./cutover-inventory.js > actual.json
~~~

Compare the expected and actual collection inventories, counts, digests, options, and index keys and ordering. Confirm all migration records and the original TARGET_ACTIVE state are present. A dry run alone does not verify data. Investigate any difference before promotion. Never recreate migration markers manually. Keep the disposable copy private, and remove exact plaintext staging files when recovery or investigation ends.

For live recovery, obtain explicit approval for the selected recovery point and projected data loss. Stop and hold the Linux writer, retain a fresh backup of the current state where possible, and keep the current database files available as a separate recovery copy. Use a fresh Linux data directory and the exact reviewed MongoDB image and Compose config. Promote only a verified restore with the matching file data, configuration and release. Re-enable TTL, verify the ownership marker, start the Linux website, then check local and public readiness, build identity, sign-in and the affected feature. The Windows MongoDB service must stay disabled. A return to Windows after Linux writes requires a new reverse transfer that preserves those writes.

## 8. Release and recovery status

- Cutover verification matched all 14 MongoDB collections and 115,062 documents. These counts describe the checkpoint, not a current baseline.
- Command Center is disabled on Linux. The remaining Back Office is served by the website.
- Linux website and relay boot units are enabled. Full Windows reboot recovery still needs a planned verification. Check Hyper-V automatic start, both IPs and forwarding, both Linux units, and public readiness and release identity during that check.
- There is no verified automatic Linux deployment or rollback path. Keep Windows AutoDeploy disabled. A future release must stage an exact image, verify compatibility and a current backup, and update the ownership marker and image together as part of a controlled release. Reverting an image alone cannot undo data migrations.
- Keep recovery records with the Windows C: backup and the Linux release files. Record the operator, time, exact image, backup hash, archive path and validation results for every restore or production database repair.

## 9. Move the stack to macOS or another host

Use the [host-independent deployment package](../../ops/production/portable/README.md) for a new installation. Its Compose file runs the database, website, storage initialization and optional Cloudflare connector. The procedures above describe the current live host.

Keep the Linux containers and the recovery bundle portable. On a Mac, Docker Desktop runs the Linux engine. The live images currently report `linux/amd64`. Target `linux/arm64` for Apple silicon or `linux/amd64` for Intel. Verify the pinned app, MongoDB, and any enabled media images on the destination architecture before moving the site. [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/) · [Multi-platform builds](https://docs.docker.com/build/building/multi-platform/)

| Portable part | Host-specific part |
| --- | --- |
| Compose services, image versions, readiness checks, and writer ownership check | Hyper-V, Windows forwarding rules, the Linux systemd units, and Cloudflare connector placement |
| Logical MongoDB archive, inventory, and persistent file archives | Windows DPAPI encryption used for the current C: backup |
| Container storage paths and internal networking | Host storage location, bind mounts, firewall, startup, and power settings |

1. Prepare the exact app and MongoDB versions in a private Compose project. Use Docker-managed volumes for MongoDB and state that needs Linux filesystem semantics. Keep the database port unpublished. If you bind-mount folders from macOS, verify access permissions, case behavior, and atomic file moves before enabling features that write there. [Compose volumes](https://docs.docker.com/reference/compose-file/volumes/)
2. On the original Windows host, decrypt the existing DPAPI backup and re-encrypt the recovery bundle in a portable format, such as age. Keep the decryption identity separately. For a current migration, capture a fresh MongoDB archive, private and shared file roots, release metadata, protected application settings, and the JWT and federation keys. Verify decryption and checksums on the destination before removing temporary plaintext copies.
3. Restore the logical MongoDB archive into an empty volume, compare the inventory, and verify sign-in and the normal features through a private staging route. Prevent staging from sending real mail or federation traffic. Keep production ingress and jobs on the old host during this check.
4. At cutover, stop the old writer and prevent it from restarting, then capture and verify the final copy. Record destination ownership before starting its writer. Update the Cloudflare origin and verify both public hostnames and the exact build.
5. Verify container restart, host reboot, and backup recovery on the destination. For a MacBook serving production, account for laptop sleep and shutdown. Replace the Windows forwarding and startup configuration with a destination-specific setup.

The current installation has no verified Apple silicon build, MacBook startup setup, or Mac restore. The migration steps above describe how to qualify that destination.

## Appendix A. Prepare the isolated MongoDB restore target

This example uses the pinned image already installed on the live guest. Use a verified image for the destination CPU. Keep the test container on a separate network namespace and assign a unique name. This example uses temporary storage. For larger archives, create a fresh disposable volume with enough room for data and index builds. The temporary database disappears when the container stops.

~~~bash
target="cbell-restore-$(date +%Y%m%d%H%M%S)"
mongo_image='mongo@sha256:c4089dd2455d3fb673b8858c9db4bba193eb0e9b92abeb7db3b820cf9b393f05'
sudo docker run -d --name "$target" --network none \
  --tmpfs /data/db:rw,size=2g --tmpfs /data/configdb:rw,size=64m \
  "$mongo_image" mongod --bind_ip 127.0.0.1
sudo docker exec "$target" mongosh --quiet --eval \
  'if (!db.adminCommand({ping:1}).ok) quit(1)'
printf '%s\n' "$target"
~~~

If ping reports a connection error, allow startup to finish and repeat ping. Substitute the printed container name in section 7. Keep the restored instance private. Remove the exact disposable container after retaining the verification evidence.

## Appendix B. Canonical inventory script

Save this code as `cutover-inventory.js`. It produces the inventory shape used during cutover. Compare collection names, options, canonical document digests and index definitions. Compare each compound index key in field order as well.

~~~javascript
const crypto = require("crypto");
const app = db.getSiblingDB("christopherbell");
const result = {};
for (const info of app.getCollectionInfos().sort((a, b) => a.name.localeCompare(b.name))) {
  if (info.type !== "collection") throw Error("Unexpected non-collection: " + info.name);
  const collection = app.getCollection(info.name);
  const hash = crypto.createHash("sha256");
  let count = 0;
  collection.find().sort({ _id: 1 }).forEach(doc => {
    hash.update(EJSON.stringify(doc, { relaxed: false }) + "\n");
    count++;
  });
  const indexes = collection.getIndexes().sort((a, b) => a.name.localeCompare(b.name));
  result[info.name] = { count, sha256: hash.digest("hex"), options: info.options, indexes };
}
print(EJSON.stringify(result, { relaxed: false }));
~~~
