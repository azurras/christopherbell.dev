#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
scratch=$(mktemp -d)
export CBELL_SETTINGS="$scratch/fixture.env" CBELL_WEBSITE_IMAGE="cbelldev-ci:${1:-${GITHUB_SHA:?}}"
export CBELL_HTTP_PORT=0 CBELL_DATA=mongo-data CBELL_CONTROL=writer-control
printf 'APP_JWT_SECRET=%s\n' "$(openssl rand -hex 48)" > "$CBELL_SETTINGS"
docker compose -f ../portable/compose.yaml config --quiet
docker compose -f ../portable/compose.yaml -f live.yaml --profile ingress config --quiet
cat > "$scratch/test.yaml" <<'EOF'
services:
  mongo:
    # MongoDB 8.3.2 exits on Ubuntu 26.04 kernels. Test with 8.3.18 on those hosts.
    image: ${PROOF_MONGO_IMAGE:?}
    command: [mongod, --bind_ip, 127.0.0.1, --port, '37171']
    healthcheck:
      test: [CMD, mongosh, --quiet, --port, '37171', --eval, "quit(db.adminCommand('ping').ok ? 0 : 1)"]
  website:
    restart: 'no'
    environment:
      SPRING_PROFILES_ACTIVE: test
      SPRING_MONGODB_URI: mongodb://127.0.0.1:37171/test
      SERVER_PORT: '8080'
      APP_MUSIC_ENABLED: 'false'
      APP_SHARED_FOLDER_ENABLED: 'false'
      APP_MAIL_ENABLED: 'false'
EOF
export PROOF_MONGO_IMAGE
PROOF_MONGO_IMAGE=$(awk '/image: mongo@/ {print $2}' ../portable/compose.yaml)
case "$(uname -r)" in
    6.19.*|7.*) PROOF_MONGO_IMAGE=mongo@sha256:34be06c7f5c32c92e765027e9a06b6dd7765906e724a809e3e988155695bf236 ;;
esac
echo "Kernel $(uname -r), fixture $PROOF_MONGO_IMAGE"
project=cbell-proof-$(openssl rand -hex 8)
stack=(docker compose -p "$project" -f ../portable/compose.yaml -f "$scratch/test.yaml")
cleanup() {
    result=$?
    unset -f docker curl || true
    if (( result != 0 )); then "${stack[@]}" logs --tail 15 mongo; fi
    "${stack[@]}" down -v
    rm -rf -- "$scratch"
}
trap cleanup EXIT
"${stack[@]}" up -d --wait mongo
"${stack[@]}" run --rm prepare-storage
if "${stack[@]}" run --no-deps --rm website; then exit 1; else [[ $? == 78 ]]; fi
"${stack[@]}" run --rm writer-control 'echo "linux $GIT_COMMIT" > /control/owner'
"${stack[@]}" up -d --wait --wait-timeout 150 website
fixture=$("${stack[@]}" ps -q mongo)
docker exec "$fixture" mongosh --port 37171 --quiet test --eval 'print(db.getName()); if (!db.getCollectionNames().length) quit(1)'
"${stack[@]}" stop website
bash backup.sh "$fixture" "$scratch" test
echo 'Isolated dump, restore, documents and indexes matched'
# Exercise admission with an isolated directory and read-only preflight stubs.
mkdir "$scratch/control"
sed "s|^cd /srv/christopherbell$|cd $scratch|" release.sh > "$scratch/guard.sh"
grep -Fxq "cd $scratch" "$scratch/guard.sh"
installed=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
digest=ghcr.io/azurras/christopherbell.dev@sha256:$(printf 'b%.0s' {1..64})
docker() {
    case "$*" in
        *revision*) echo "$installed" ;;
        *Config.Image*) echo "$digest" ;;
        *Health.Status*) touch "$scratch/checked-mongo"; echo healthy ;;
        *) return 1 ;;
    esac
}
curl() { echo "0.0.0-dev.$installed \"UP\""; }
export installed digest scratch
export -f docker curl
guard=(bash "$scratch/guard.sh" "$installed" "$digest")
echo "linux $installed" > "$scratch/control/owner"
[[ $("${guard[@]}") == current ]]
if flock "$scratch/control/release.lock" "${guard[@]}"; then exit 1; fi
touch "$scratch/control/pending"
if "${guard[@]}"; then exit 1; fi
# A failed admission must permit only an explicit rollback to the recorded image.
echo "$installed $digest" > "$scratch/control/pending"
previous=cccccccccccccccccccccccccccccccccccccccc
echo "$previous $digest" > "$scratch/control/previous"
curl() { return 1; }
export -f curl
# Stop after the Mongo check, before any backup or mutation.
if bash "$scratch/guard.sh" "$previous" "$digest" rollback; then exit 1; fi
test -f "$scratch/checked-mongo"
rm "$scratch/control/pending"
echo held > "$scratch/control/owner"
if "${guard[@]}"; then exit 1; fi
unset -f docker curl
echo 'Current, concurrent, interrupted and held release checks passed'
