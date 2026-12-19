# Linux production runbook

The Docker host runs the website, MongoDB and Cloudflare connector. A system timer checks the public GitHub main revision five minutes after each check finishes. Deployment and backup need no interactive session or Windows credential. For a new revision the command checks the latest matching main workflow and its public artifact name, pulls the exact image by digest and verifies the image revision. An unchanged revision only receives health checks.

## 1. Quick checks

~~~bash
sudo systemctl status cbell-release.timer --no-pager
sudo journalctl -u cbell-release.service -n 40 --no-pager
sudo docker ps
curl -fsSL https://www.christopherbell.dev/actuator/health/readiness
curl -fsSL https://www.christopherbell.dev/actuator/info
~~~

Require readiness UP and the expected full revision. A failed check blocks delivery. Check CI and the journal for an incomplete publisher, GitHub rate limit or stale revision. The timer retries. Keep secrets and unfiltered logs private.

## 2. Layout and access

Use a trusted SSH identity or the host console. The existing production root is /srv/christopherbell. The live override binds data, shared, private, music, logs and control under this root. Preserve config/website.env, config/federation-key-encryption-secret.bin and tunnel.env with restricted permissions. The tunnel joins the website network namespace at localhost:8080. Host loopback port 18085 is private. MongoDB has no published port.

On a Debian host install Docker Engine with Compose, Bash, curl, jq, util-linux flock, openssl and restic. Verify MongoDB kernel compatibility before cutover. Install release.sh, backup.sh, inventory.js and live.yaml from ops/production/linux and compose.yaml from ops/production/portable in /opt/cbell. Use root ownership, LF line endings and mode 0755 for the shell scripts. Keep the tools separate from release data. Install cbell-release.service and cbell-release.timer under /etc/systemd/system. Run systemctl daemon-reload. Update these files separately when the reviewed release protocol changes.

Initialize a **new** local repository once as root. For an existing repository supply its original password file. Keep an independent protected copy of the password and repository off the guest. Losing the only disk can destroy both. Never put the password in Git, the project directory, the backup repository or a shell argument.

~~~bash
set -eu
umask 077
install -d -m 0700 /etc/cbell
test ! -e /etc/cbell/restic-password
test ! -e /var/backups/cbell
openssl rand -hex 32 > /etc/cbell/restic-password
export RESTIC_PASSWORD_FILE=/etc/cbell/restic-password
export RESTIC_REPOSITORY=/var/backups/cbell
restic init
~~~

## 3. Start, stop, restart and troubleshoot

For the existing installation, first check the writer, encrypted repository and installed image. Disable obsolete schedulers. Run these commands as root.

~~~bash
systemctl start cbell-release.service
systemctl enable --now cbell-release.timer
~~~

To request a release now, start the service again. The optional Deploy.ps1 shortcut only invokes the same host command through pinned SSH. For maintenance stop the timer and wait for the service to finish. Use the Compose command below from the project root. Replace ps with stop website or up -d --wait as needed. A writer transfer also requires a durable hold on the old host.

~~~bash
cd /srv/christopherbell
docker compose -p christopherbell-production --project-directory "$PWD" \
  --env-file control/current.env -f /opt/cbell/compose.yaml -f /opt/cbell/live.yaml \
  --profile ingress ps
~~~

If control/pending exists, inspect the running image, database lock, owner, backup and public revision. Resolve the mismatch before archiving the pending record. For an image rollback, stop the timer and verify schema and file compatibility. Run /opt/cbell/release.sh rollback-compatible. It uses control/previous, takes a checkpoint and leaves control/paused in place. Remove the pause only after resolving the original failure. Never use image rollback to undo a data migration.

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

Each release stops the website for a coordinated checkpoint. For a separate checkpoint run `sudo /opt/cbell/release.sh backup` during maintenance. Both paths compare a logical MongoDB dump with an isolated restore on disposable Docker storage. Restic then encrypts the files and dump and reads back all repository data. This can take longer as the repository grows. Monitor free space on the host and Docker storage. Retention is manual. The command does not delete prior snapshots.

## 7. Restore a checkpoint

Run as root with the Restic environment from section 2. Select one snapshot by ID. Use an empty private restore directory and an isolated MongoDB container from appendix A. Do not point the restore at the live database. Use storage large enough for the restored database and indexes.

~~~bash
umask 077
restic snapshots
restic check --read-data
restore=$(mktemp -d)
restic restore "$snapshot" --target "$restore" --verify
restic ls "$snapshot"
~~~

Use the paths in the snapshot listing. Locate db.gz, source.json, release and stack in the same check directory. Restore the archive into the isolated container. Disable TTL during verification. Compare the full inventory before selecting a recovery point.

~~~bash
docker exec -i "$target" mongorestore --archive --gzip --stopOnError \
  --nsInclude 'christopherbell.*' < "$checkpoint/db.gz"
docker exec -i "$target" mongosh --quiet christopherbell --file /dev/stdin \
  < /opt/cbell/inventory.js > "$restore/inventory.json"
cmp "$checkpoint/source.json" "$restore/inventory.json"
~~~

Keep the coordinated config, shared, private, music and tunnel settings together. The captured control state represents a held writer. Do not blindly start it. Production restore requires approval for the recovery point and possible lost writes. Fence the prior writer and keep its data available. Verify the selected image, matching ledger, owner and local health before enabling ingress. Re-enable TTL and check both public builds. Only historical DPAPI files require the original Windows recovery procedure.

## 8. Move to Debian or macOS

Transfer the Restic repository and password through separate protected channels. Test a restore before switching. The shared commands accept CBELL_ROOT, RESTIC_REPOSITORY and RESTIC_PASSWORD_FILE. Use the live bind layout with the same Compose project name. Validate filesystem permissions, file moves, Docker mount paths and the complete image set on the destination. The published website currently targets Linux amd64.

Debian can use the supplied system units. On macOS a launchd job can invoke the same command with Bash, flock, curl, jq, Restic and Docker on its PATH. Verify engine availability without login, sleep behavior, storage and CPU compatibility first. A Linux VM with systemd is another option. Native Apple silicon and macOS startup have not been qualified. Keep external delivery and ingress disabled on the rehearsal host. Transfer ownership only after fencing the old writer.

## Appendix A. Prepare the isolated MongoDB restore target

This example uses the pinned image already installed on the live guest. Use a verified image for the destination CPU. Keep the test container on a separate network namespace and assign a unique name. The image creates disposable, disk-backed Docker volumes. After verification remove only this container and its anonymous volumes with `docker rm -fv "$target"`.

~~~bash
target="cbell-restore-$(date +%Y%m%d%H%M%S)"
mongo_image='mongo@sha256:c4089dd2455d3fb673b8858c9db4bba193eb0e9b92abeb7db3b820cf9b393f05'
sudo docker run -d --name "$target" --network none \
  "$mongo_image" mongod --bind_ip 127.0.0.1 --setParameter ttlMonitorEnabled=false
sudo docker exec "$target" mongosh --quiet --eval \
  'if (!db.adminCommand({ping:1}).ok) quit(1)'
printf '%s\n' "$target"
~~~

If ping reports a connection error, allow startup to finish and repeat ping. Substitute the printed container name in section 7. Keep the restored instance private. Remove the exact disposable container after retaining the verification evidence.
