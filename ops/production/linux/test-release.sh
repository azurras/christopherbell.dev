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
# Test release decisions without credentials or a writable production target.
export CBELL_ROOT="$scratch" installed=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export sha=$installed digest=ghcr.io/azurras/christopherbell.dev@sha256:$(printf 'b%.0s' {1..64})
mkdir "$scratch/control"
echo "linux $installed" > "$scratch/control/owner"
echo "$installed $digest" > "$scratch/control/current"
docker() {
    case "$*" in
        *revision*) echo "$installed" ;;
        *Config.Image*) echo "$digest" ;;
        *Health.Status*) touch "$CBELL_ROOT/checked-mongo"; echo healthy ;;
        *) return 1 ;;
    esac
}
curl() {
    case "$*" in
        */commits/main) echo "{\"sha\":\"$sha\"}" ;;
        */runs\?*) cat "$CBELL_ROOT/runs" ;;
        */artifacts) cat "$CBELL_ROOT/artifacts" ;;
        */readiness) echo '{"status":"UP"}' ;;
        */info) echo "{\"build\":{\"version\":\"0.0.0-dev.$installed\"}}" ;;
        *) return 1 ;;
    esac
}
export -f docker curl
guard=(bash "$PWD/release.sh")
"${guard[@]}"
if flock "$scratch/control/release.lock" "${guard[@]}"; then exit 1; fi
echo "$installed $digest" > "$scratch/control/pending"
if "${guard[@]}"; then exit 1; fi
sha=cccccccccccccccccccccccccccccccccccccccc
echo "$sha $digest" > "$scratch/control/previous"
# No data directories exist. Only a valid decision can reach the Mongo check.
if "${guard[@]}" rollback-compatible; then exit 1; fi
test -f "$scratch/checked-mongo"
rm "$scratch/control/pending" "$scratch/checked-mongo"
cat > "$scratch/runs" <<EOF
{"workflow_runs":[{"id":1,"run_attempt":2,"run_number":5,"path":".github/workflows/ci.yml","event":"push",
"head_repository":{"full_name":"azurras/christopherbell.dev"},"head_branch":"main","head_sha":"$sha","conclusion":"success"}]}
EOF
cat > "$scratch/artifacts" <<EOF
{"artifacts":[{"name":"linux-release-2-${digest##*:}","expired":false,"workflow_run":{"head_sha":"$sha"}}]}
EOF
for filter in '.artifacts += .artifacts' '.artifacts[0].expired=true' '.artifacts[0].name="linux-release-1-bad"'; do
    cp "$scratch/artifacts" "$scratch/valid"
    jq "$filter" "$scratch/valid" > "$scratch/artifacts"
    if "${guard[@]}"; then exit 1; fi
    test ! -e "$scratch/checked-mongo"
    mv "$scratch/valid" "$scratch/artifacts"
done
cp "$scratch/runs" "$scratch/valid"
jq '.workflow_runs[0].conclusion="failure"' "$scratch/valid" > "$scratch/runs"
if "${guard[@]}"; then exit 1; fi
test ! -e "$scratch/checked-mongo"
mv "$scratch/valid" "$scratch/runs"
if "${guard[@]}"; then exit 1; fi
test -f "$scratch/checked-mongo"
echo held > "$scratch/control/owner"
if "${guard[@]}"; then exit 1; fi
unset -f docker curl
echo 'Release and rollback guards passed'
