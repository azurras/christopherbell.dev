#!/usr/bin/env bash
set -euo pipefail
umask 077
tools=$(cd "$(dirname "$0")" && pwd)
cd "${CBELL_ROOT:-/srv/christopherbell}"
exec 9>control/release.lock
flock -n 9
mode=${1:-release}
[[ $# -le 1 && ! -e control/paused ]]
site=christopherbell-production-website-1
mongo=christopherbell-production-mongo-1
old=$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$site")
prior=$(docker inspect -f '{{.Config.Image}}' "$site")
[[ $old =~ ^[a-f0-9]{40}$ && $(cat control/owner) == "linux $old" ]]

api=https://api.github.com/repos/azurras/christopherbell.dev
get() { curl -fsSL --proto-redir '=https' --max-time 20 "$1"; }
main_revision() { get "$api/commits/main" | jq -er '.sha'; }
check_site() {
    get "$1/actuator/health/readiness" | jq -e '.status == "UP"' >/dev/null
    get "$1/actuator/info" | jq -e --arg sha "$2" '.build.version == ("0.0.0-dev." + $sha)' >/dev/null
}
check_public() {
    for host in christopherbell.dev www.christopherbell.dev; do
        check_site "https://$host" "$1"
    done
    echo "Verified $1 on both public names"
}
prune_old_releases() {
    local repository=$1
    local current_image=$2
    local previous_image=$3
    local image_id_pattern='^sha256:[a-f0-9]{64}$'
    local cleanup_status=0
    local image_prune_ready=true
    local current_image_id=""
    local previous_image_id=""
    local container_ids=""
    local container_id=""
    local container_image_id=""
    local candidate_image_ids=""
    local candidate_image_id=""
    local -A protected_image_ids=()
    local -A seen_image_ids=()
    local -a unused_image_ids=()

    if [[ -z $current_image || $current_image == -* || -z $previous_image || $previous_image == -* ]]; then
        echo "Warning: invalid current or previous image reference; skipping image prune" >&2
        image_prune_ready=false
        cleanup_status=1
    fi

    if $image_prune_ready; then
        if ! current_image_id=$(docker image inspect -f '{{.Id}}' "$current_image") ||
            [[ ! $current_image_id =~ $image_id_pattern ]]; then
            echo "Warning: unable to resolve current image ID for $current_image; skipping image prune" >&2
            image_prune_ready=false
            cleanup_status=1
        fi
    fi

    if $image_prune_ready; then
        if ! previous_image_id=$(docker image inspect -f '{{.Id}}' "$previous_image") ||
            [[ ! $previous_image_id =~ $image_id_pattern ]]; then
            echo "Warning: unable to resolve previous image ID for $previous_image; skipping image prune" >&2
            image_prune_ready=false
            cleanup_status=1
        fi
    fi

    if $image_prune_ready; then
        if ! container_ids=$(docker ps -aq); then
            echo "Warning: unable to list containers; skipping image prune" >&2
            image_prune_ready=false
            cleanup_status=1
        fi
    fi

    if $image_prune_ready; then
        protected_image_ids["$current_image_id"]=1
        protected_image_ids["$previous_image_id"]=1
        while IFS= read -r container_id; do
            [[ -n $container_id ]] || continue
            if [[ $container_id == -* ]] ||
                ! container_image_id=$(docker inspect -f '{{.Image}}' "$container_id") ||
                [[ ! $container_image_id =~ $image_id_pattern ]]; then
                echo "Warning: unable to inspect image for container $container_id; skipping image prune" >&2
                image_prune_ready=false
                cleanup_status=1
                break
            fi
            protected_image_ids["$container_image_id"]=1
        done <<< "$container_ids"
    fi

    if $image_prune_ready; then
        if ! candidate_image_ids=$(docker image ls --no-trunc --quiet "$repository"); then
            echo "Warning: failed to list images for $repository; skipping image prune" >&2
            image_prune_ready=false
            cleanup_status=1
        fi
    fi

    if $image_prune_ready; then
        while IFS= read -r candidate_image_id; do
            [[ -n $candidate_image_id ]] || continue
            if [[ ! $candidate_image_id =~ $image_id_pattern ]]; then
                echo "Warning: unexpected image ID '$candidate_image_id' for $repository; skipping image prune" >&2
                image_prune_ready=false
                cleanup_status=1
                break
            fi
            if [[ -n ${protected_image_ids[$candidate_image_id]+x} ]] ||
                [[ -n ${seen_image_ids[$candidate_image_id]+x} ]]; then
                continue
            fi
            seen_image_ids["$candidate_image_id"]=1
            unused_image_ids+=("$candidate_image_id")
        done <<< "$candidate_image_ids"
    fi

    if $image_prune_ready && (( ${#unused_image_ids[@]} > 0 )); then
        for candidate_image_id in "${unused_image_ids[@]}"; do
            if ! docker image rm "$candidate_image_id"; then
                echo "Warning: failed to remove old image $candidate_image_id" >&2
                cleanup_status=1
            fi
        done
    fi

    if ! docker builder prune -af --filter "until=24h"; then
        echo "Warning: failed to prune stale Docker build cache" >&2
        cleanup_status=1
    fi

    return "$cleanup_status"
}
local_site=http://127.0.0.1:18085
registry=ghcr.io/azurras/christopherbell.dev
case "$mode" in
    release)
        [[ ! -e control/pending ]]
        check_site "$local_site" "$old"
        revision=$(main_revision)
        [[ $revision =~ ^[a-f0-9]{40}$ ]]
        if [[ $old == "$revision" ]]; then
            [[ $(cat control/current) == "$old $prior" ]]
            check_public "$old"
            exit 0
        fi
        # Use public run metadata. Artifact downloads require an account token.
        run=$(get "$api/actions/workflows/ci.yml/runs?branch=main&head_sha=$revision" |
            jq -ec --arg sha "$revision" '[.workflow_runs[] |
              select(.event == "push" or .event == "workflow_dispatch") |
              select(.path == ".github/workflows/ci.yml" and .head_branch == "main" and
                     .head_sha == $sha and .head_repository.full_name == "azurras/christopherbell.dev")]
              | max_by(.run_number) | select(.conclusion == "success")') ||
            { echo "No successful current main run for $revision" >&2; exit 1; }
        id=$(jq -er '.id' <<< "$run")
        attempt=$(jq -er '.run_attempt' <<< "$run")
        [[ $id =~ ^[0-9]+$ && $attempt =~ ^[0-9]+$ ]]
        digest=$(get "$api/actions/runs/$id/artifacts" |
            jq -er --arg prefix "linux-release-$attempt-" --arg sha "$revision" '
              [.artifacts[] | select(.expired == false and .workflow_run.head_sha == $sha) |
               .name | select(startswith($prefix)) | ltrimstr($prefix)] |
              select(length == 1) | .[0]')
        [[ $digest =~ ^[0-9a-f]{64}$ ]]
        image="$registry@sha256:$digest"
        ;;
    rollback-compatible)
        read -r revision image < control/previous
        [[ $revision != "$old" ]]
        [[ ! -e control/pending || $(cat control/pending) == "$old $prior" ]]
        ;;
    backup)
        [[ ! -e control/pending ]]
        check_site "$local_site" "$old"
        revision=$old
        image=$prior
        ;;
    *) echo 'Usage: release.sh [backup|rollback-compatible]' >&2; exit 2 ;;
esac

[[ $revision =~ ^[a-f0-9]{40}$ && $image =~ ^ghcr\.io/azurras/christopherbell\.dev@sha256:[a-f0-9]{64}$ ]]
[[ $(docker inspect -f '{{.State.Health.Status}}' "$mongo") == healthy ]]
for path in data shared private music logs control config releases; do
    [[ -d $path && ! -L $path ]]
done
[[ -s data/WiredTiger && $(wc -c < config/federation-key-encryption-secret.bin) -eq 32 ]]
[[ $(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data/db"}}{{.Source}}{{end}}{{end}}' "$mongo") == "$PWD/data" ]]
export RESTIC_REPOSITORY=${RESTIC_REPOSITORY:-/var/backups/cbell}
export RESTIC_PASSWORD_FILE=${RESTIC_PASSWORD_FILE:-/etc/cbell/restic-password}
restic cat config >/dev/null
if [[ $mode != backup ]]; then
    docker pull "$image"
    [[ $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image") == "$revision" ]]
    docker run --rm --network none --entrypoint sh "$image" -ec 'test "$GIT_COMMIT" = "$1" && test "$(id -u)" = 10001' sh "$revision"
fi
required=$(du -sk data config shared private music | awk '{sum += $1} END {printf "%.0f", sum}')
[[ $(df -Pk . | awk 'NR==2 {print $4}') -gt $((3 * required + 1048576)) ]]
scratch=$(mktemp -d "$PWD/releases/check.XXXXXXXX")
resume=false
cleanup() {
    rm -rf -- "$scratch"
    if $resume; then
        docker exec "$mongo" mongosh --quiet --eval 'if (db.currentOp().fsyncLock) quit(1)' || exit 1
        mv control/held control/owner
        docker start "$site"
        mv control/pending control/last-hold
    fi
}
trap cleanup EXIT
cat config/website.env > "$scratch/settings"
printf '\nAPP_FEDERATION_KEY_ENCRYPTION_SECRET=%s\n' "$(base64 < config/federation-key-encryption-secret.bin | tr -d '\n')" >> "$scratch/settings"
printf 'CBELL_WEBSITE_IMAGE=%s\nCBELL_DATA=./data\nCBELL_CONTROL=./control\nCBELL_SETTINGS=./config/release.env\n' "$image" > "$scratch/next.env"
stack=(docker compose -p christopherbell-production --project-directory "$PWD" --env-file "$scratch/next.env" -f "$tools/compose.yaml" -f "$tools/live.yaml")
if [[ -s tunnel.env ]]; then stack+=(--profile ingress); fi
CBELL_SETTINGS="$scratch/settings" "${stack[@]}" config --quiet
if [[ -e control/pending ]]; then cp control/pending control/failed-admission; fi
echo "$revision $image" > control/pending
sync
mv control/owner control/held
sync
docker stop -t 45 "$site"
[[ $(docker inspect -f '{{.State.Running}}' "$site") == false ]]
if [[ $mode != rollback-compatible ]]; then resume=true; fi
bash "$tools/backup.sh" "$mongo" "$scratch"
printf '%s %s\n' "$old" "$prior" > "$scratch/release"
mkdir "$scratch/stack"
cp "$tools"/{live,compose}.yaml "$scratch/stack/"
if [[ -s tunnel.env ]]; then cp tunnel.env "$scratch/stack/"; fi
restic backup --tag "$old" config shared private music control "$scratch"/{stack,db.gz,source.json,release}
restic check --read-data
if [[ $mode == backup ]]; then
    resume=false
    mv control/held control/owner
    docker start "$site"
    for attempt in {1..90}; do
        if [[ $(docker inspect -f '{{.State.Health.Status}}' "$site") == healthy ]]; then break; fi
        sleep 2
    done
    check_site "$local_site" "$old"
    check_public "$old"
    mv control/pending control/last-backup
    exit 0
fi
if [[ $mode == release ]]; then [[ $(main_revision) == "$revision" ]]; fi
resume=false
cp "$scratch/release" control/previous
mv "$scratch/settings" config/release.env
cp "$scratch/next.env" control/current.env
printf 'linux %s\n' "$revision" > control/next
chmod 444 control/next
mv control/next control/owner
sync
"${stack[@]}" up -d --wait --wait-timeout 180
check_site "$local_site" "$revision"
check_public "$revision"
if [[ $mode == rollback-compatible ]]; then touch control/paused; fi
mv control/pending control/current
sync
prune_old_releases "$registry" "$image" "$prior" ||
    echo "Warning: post-release Docker cleanup completed with warnings" >&2
