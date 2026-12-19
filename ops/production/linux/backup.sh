#!/usr/bin/env bash
# The caller holds writer admission closed and owns the private scratch directory.
set -euo pipefail
source_db=$1
scratch=$2
database=${3:-christopherbell}
[[ $database == christopherbell || $database == test ]]
inventory=$(dirname "$0")/inventory.js
port=27017
if [[ $database == test ]]; then port=37171; fi
image=$(docker inspect --format '{{.Image}}' "$source_db")
target=
locked=false

cleanup() {
    if $locked; then
        docker exec "$source_db" mongosh --port "$port" --quiet --eval 'db.fsyncUnlock()' >&2 || echo 'Check MongoDB lock!' >&2
    fi
    if [[ -n $target ]]; then docker rm -fv "$target" >/dev/null; fi
}
trap cleanup EXIT

# Keep TTL deletes out of both sides of the comparison.
# Mongo declares anonymous data volumes. docker rm -v removes them on exit.
target=$(docker run -d --network none \
    "$image" mongod --bind_ip 127.0.0.1 --setParameter ttlMonitorEnabled=false)
for attempt in {1..30}; do
    if docker exec "$target" mongosh --quiet --eval 'quit(db.adminCommand({ping:1}).ok ? 0 : 1)' &>/dev/null; then break; fi
    sleep 1
done
docker exec "$source_db" mongosh --port "$port" --quiet --eval 'if (!db.fsyncLock().ok) quit(1)'
locked=true
docker exec "$source_db" mongodump --port "$port" --quiet --db "$database" --gzip --archive > "$scratch/db.gz"
docker exec -i "$source_db" mongosh --port "$port" --quiet "$database" --file /dev/stdin < "$inventory" > "$scratch/source.json"
docker exec "$source_db" mongosh --port "$port" --quiet --eval 'if (!db.fsyncUnlock().ok) quit(1)'
locked=false
docker exec -i "$target" mongorestore --quiet --gzip --archive --stopOnError \
    --nsInclude "$database.*" < "$scratch/db.gz"
docker exec -i "$target" mongosh --quiet "$database" --file /dev/stdin < "$inventory" > "$scratch/restored.json"
grep -q '"sha256"' "$scratch/source.json"
cmp "$scratch/source.json" "$scratch/restored.json"
