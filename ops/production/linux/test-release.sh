#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

run_prune_tests() (
    set -euo pipefail
    local suite_root
    suite_root=$(mktemp -d)
    trap 'rm -rf -- "$suite_root"' EXIT

    local release_source="$PWD/release.sh"
    local old_rev="1111111111111111111111111111111111111111"
    local new_rev="2222222222222222222222222222222222222222"
    local repo="ghcr.io/azurras/christopherbell.dev"
    local old_digest="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    local new_digest="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    local old_image="$repo@sha256:$old_digest"
    local new_image="$repo@sha256:$new_digest"
    local current_id="sha256:a111111111111111111111111111111111111111111111111111111111111111"
    local previous_id="sha256:b222222222222222222222222222222222222222222222222222222222222222"
    local running_id="sha256:c333333333333333333333333333333333333333333333333333333333333333"
    local stopped_id="sha256:d444444444444444444444444444444444444444444444444444444444444444"
    local unused_one="sha256:e555555555555555555555555555555555555555555555555555555555555555"
    local unused_two="sha256:f666666666666666666666666666666666666666666666666666666666666666"
    local using_stub_jq=false

    if ! command -v jq >/dev/null 2>&1; then
        using_stub_jq=true
        echo "Note: jq not found locally; using test-only jq stub for prune tests (CI uses real jq)."
        jq() {
            local args="$*"
            local sha_arg=""
            local prefix_arg=""
            local prev=""
            local token=""
            local payload=""
            for token in "$@"; do
                if [[ $prev == --arg ]]; then
                    prev="key:$token"
                elif [[ $prev == key:sha ]]; then
                    sha_arg=$token
                    prev=""
                elif [[ $prev == key:prefix ]]; then
                    prefix_arg=$token
                    prev=""
                else
                    prev=$token
                fi
            done
            payload=$(cat)
            case "$args" in
                *'.sha'*)
                    sed -n 's/.*"sha":"\([^"]*\)".*/\1/p' <<< "$payload"
                    ;;
                *'.status == "UP"'*)
                    grep -q '"status":"UP"' <<< "$payload"
                    ;;
                *'.build.version'*)
                    grep -q "\"version\":\"0.0.0-dev.$sha_arg\"" <<< "$payload"
                    ;;
                *'max_by(.run_number)'*)
                    printf '%s\n' '{"id":1,"run_attempt":2,"run_number":5,"conclusion":"success"}'
                    ;;
                *'.run_attempt'*)
                    sed -n 's/.*"run_attempt":\([0-9][0-9]*\).*/\1/p' <<< "$payload"
                    ;;
                *'.id'*)
                    sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p' <<< "$payload"
                    ;;
                *'ltrimstr($prefix)'*)
                    sed -n "s/.*\"name\":\"${prefix_arg}\([^\"]*\)\".*/\1/p" <<< "$payload"
                    ;;
                *)
                    echo "Unexpected stub jq args: $args" >&2
                    return 1
                    ;;
            esac
        }
        export -f jq
    fi

    assert_no_forbidden_calls() {
        local log_file=$1
        if [[ -f $log_file ]] && grep -Eq 'volume prune|system prune|image prune|/srv/christopherbell/data|/var/backups/cbell' "$log_file"; then
            echo "Forbidden Docker command or production path detected in $log_file" >&2
            cat "$log_file" >&2
            return 1
        fi
    }

    run_scenario() {
        local scenario=$1
        local mode=${2:-release}
        local case_dir="$suite_root/$scenario"
        local root_dir="$case_dir/root"
        local tools_dir="$case_dir/tools"
        local expected_rev="$new_rev"
        local expected_image="$new_image"
        local initial_prior="$old_image"
        local target_rev="$new_rev"

        mkdir -p "$root_dir"/{data,config,shared,private,music,logs,control,releases} "$tools_dir" "$case_dir/backups"
        printf 'wiredtiger\n' > "$root_dir/data/WiredTiger"
        head -c 32 /dev/zero > "$root_dir/config/federation-key-encryption-secret.bin"
        : > "$root_dir/config/website.env"
        cp "$release_source" "$tools_dir/release.sh"
        : > "$tools_dir/live.yaml"
        : > "$tools_dir/compose.yaml"
        cat > "$tools_dir/backup.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
: > "$2/db.gz"
: > "$2/source.json"
EOF
        chmod +x "$tools_dir/backup.sh"

        echo "linux $old_rev" > "$root_dir/control/owner"
        echo "$old_rev $old_image" > "$root_dir/control/current"
        if [[ $mode == rollback-compatible ]]; then
            echo "$new_rev $new_image" > "$root_dir/control/previous"
        fi
        if [[ $scenario == noop-release ]]; then
            target_rev="$old_rev"
            expected_rev="$old_rev"
            expected_image="$old_image"
        elif [[ $mode == backup ]]; then
            expected_rev="$old_rev"
            expected_image="$old_image"
        elif [[ $scenario == leading-dash-prior ]]; then
            initial_prior="--bad-prior"
        fi

        export CASE_DIR="$case_dir"
        export CASE_SCENARIO="$scenario"
        export CASE_OLD_REV="$old_rev"
        export CASE_NEW_REV="$new_rev"
        export CASE_TARGET_REV="$target_rev"
        export CASE_REPO="$repo"
        export CASE_OLD_IMAGE="$old_image"
        export CASE_NEW_IMAGE="$new_image"
        export CASE_INITIAL_PRIOR="$initial_prior"
        export CASE_CURRENT_ID="$current_id"
        export CASE_PREVIOUS_ID="$previous_id"
        export CASE_RUNNING_ID="$running_id"
        export CASE_STOPPED_ID="$stopped_id"
        export CASE_UNUSED_ONE="$unused_one"
        export CASE_UNUSED_TWO="$unused_two"
        export CASE_NEW_DIGEST="$new_digest"
        export CBELL_ROOT="$root_dir"
        export RESTIC_REPOSITORY="$case_dir/backups"
        export RESTIC_PASSWORD_FILE="$case_dir/restic-password"
        printf 'test-password\n' > "$RESTIC_PASSWORD_FILE"
        printf '%s\n' "$old_rev" > "$case_dir/site_rev"
        printf '%s\n' "$initial_prior" > "$case_dir/site_image"
        : > "$case_dir/docker.log"
        : > "$case_dir/cleanup.log"
        : > "$case_dir/events.log"
        : > "$case_dir/rm.log"

        df() {
            printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n'
            printf 'mock 41943040 1048576 40894464 3%% .\n'
        }
        restic() {
            printf 'restic %s\n' "$*" >> "$CASE_DIR/events.log"
            return 0
        }
        curl() {
            local url="${!#}"
            local active_rev
            active_rev=$(cat "$CASE_DIR/site_rev")
            case "$url" in
                */commits/main)
                    printf '{"sha":"%s"}\n' "$CASE_TARGET_REV"
                    ;;
                */actions/workflows/ci.yml/runs\?*)
                    printf '{"workflow_runs":[{"id":1,"run_attempt":2,"run_number":5,"path":".github/workflows/ci.yml","event":"push","head_repository":{"full_name":"azurras/christopherbell.dev"},"head_branch":"main","head_sha":"%s","conclusion":"success"}]}\n' "$CASE_TARGET_REV"
                    ;;
                */actions/runs/1/artifacts)
                    printf '{"artifacts":[{"name":"linux-release-2-%s","expired":false,"workflow_run":{"head_sha":"%s"}}]}\n' "$CASE_NEW_DIGEST" "$CASE_TARGET_REV"
                    ;;
                */actuator/health/readiness)
                    printf 'readiness %s\n' "$url" >> "$CASE_DIR/events.log"
                    printf '{"status":"UP"}\n'
                    ;;
                */actuator/info)
                    printf 'info %s\n' "$url" >> "$CASE_DIR/events.log"
                    printf '{"build":{"version":"0.0.0-dev.%s"}}\n' "$active_rev"
                    ;;
                *)
                    echo "Unexpected curl URL: $url" >&2
                    return 1
                    ;;
            esac
        }
        docker() {
            printf 'docker %s\n' "$*" >> "$CASE_DIR/docker.log"
            record_cleanup_snapshot() {
                if [[ ! -s $CASE_DIR/cleanup.log ]]; then
                    if [[ -e $CBELL_ROOT/control/pending ]]; then
                        printf 'pending=present\n' > "$CASE_DIR/first_cleanup_state"
                    else
                        printf 'pending=absent\n' > "$CASE_DIR/first_cleanup_state"
                    fi
                    if [[ -f $CBELL_ROOT/control/current ]]; then
                        printf 'current=%s\n' "$(cat "$CBELL_ROOT/control/current")" >> "$CASE_DIR/first_cleanup_state"
                    fi
                    if [[ -e $CBELL_ROOT/control/paused ]]; then
                        printf 'paused=present\n' >> "$CASE_DIR/first_cleanup_state"
                    else
                        printf 'paused=absent\n' >> "$CASE_DIR/first_cleanup_state"
                    fi
                    cp "$CASE_DIR/events.log" "$CASE_DIR/events_before_cleanup.log"
                fi
                printf 'docker %s\n' "$*" >> "$CASE_DIR/cleanup.log"
            }

            case "$*" in
                'inspect -f {{index .Config.Labels "org.opencontainers.image.revision"}} christopherbell-production-website-1')
                    cat "$CASE_DIR/site_rev"
                    ;;
                'inspect -f {{.Config.Image}} christopherbell-production-website-1')
                    cat "$CASE_DIR/site_image"
                    ;;
                'inspect -f {{.State.Health.Status}} christopherbell-production-mongo-1'|'inspect -f {{.State.Health.Status}} christopherbell-production-website-1')
                    printf 'healthy\n'
                    ;;
                'inspect -f {{range .Mounts}}{{if eq .Destination "/data/db"}}{{.Source}}{{end}}{{end}} christopherbell-production-mongo-1')
                    printf '%s/data\n' "$CBELL_ROOT"
                    ;;
                'pull '*)
                    return 0
                    ;;
                'inspect -f {{index .Config.Labels "org.opencontainers.image.revision"}} '*)
                    printf '%s\n' "$CASE_NEW_REV"
                    ;;
                'run --rm --network none --entrypoint sh '*)
                    return 0
                    ;;
                'stop -t 45 christopherbell-production-website-1'|'start christopherbell-production-website-1')
                    return 0
                    ;;
                'inspect -f {{.State.Running}} christopherbell-production-website-1')
                    printf 'false\n'
                    ;;
                'compose '*' config --quiet')
                    return 0
                    ;;
                'compose '*' up -d --wait --wait-timeout 180')
                    printf '%s\n' "$CASE_NEW_REV" > "$CASE_DIR/site_rev"
                    printf '%s\n' "$CASE_NEW_IMAGE" > "$CASE_DIR/site_image"
                    return 0
                    ;;
                'image inspect -f {{.Id}} '*)
                    record_cleanup_snapshot "$@"
                    local target="$5"
                    if [[ $target == "$CASE_NEW_IMAGE" ]]; then
                        if [[ $CASE_SCENARIO == fail-current-inspect ]]; then return 1; fi
                        printf '%s\n' "$CASE_CURRENT_ID"
                    elif [[ $target == "$CASE_OLD_IMAGE" ]]; then
                        if [[ $CASE_SCENARIO == fail-previous-inspect ]]; then return 1; fi
                        printf '%s\n' "$CASE_PREVIOUS_ID"
                    else
                        return 1
                    fi
                    ;;
                'ps -aq')
                    record_cleanup_snapshot "$@"
                    case "$CASE_SCENARIO" in
                        fail-ps) return 1 ;;
                        empty-lists) return 0 ;;
                        malformed-container-id) printf -- '--bad\n' ;;
                        *) printf 'c_running\nc_stopped\n' ;;
                    esac
                    ;;
                'inspect -f {{.Image}} c_running')
                    record_cleanup_snapshot "$@"
                    if [[ $CASE_SCENARIO == fail-container-inspect ]]; then return 1; fi
                    printf '%s\n' "$CASE_RUNNING_ID"
                    ;;
                'inspect -f {{.Image}} c_stopped')
                    record_cleanup_snapshot "$@"
                    if [[ $CASE_SCENARIO == malformed-container-image-id ]]; then
                        printf 'not-a-sha\n'
                    else
                        printf '%s\n' "$CASE_STOPPED_ID"
                    fi
                    ;;
                "image ls --no-trunc --quiet $CASE_REPO")
                    record_cleanup_snapshot "$@"
                    case "$CASE_SCENARIO" in
                        fail-image-ls) return 1 ;;
                        empty-lists) return 0 ;;
                        malformed-candidate-id)
                            printf '%s\n--force-flag\n' "$CASE_UNUSED_ONE"
                            ;;
                        *)
                            printf '%s\n%s\n%s\n%s\n%s\n%s\n%s\n' \
                                "$CASE_CURRENT_ID" "$CASE_PREVIOUS_ID" \
                                "$CASE_RUNNING_ID" "$CASE_STOPPED_ID" \
                                "$CASE_UNUSED_ONE" "$CASE_UNUSED_ONE" "$CASE_UNUSED_TWO"
                            ;;
                    esac
                    ;;
                'image rm '*)
                    record_cleanup_snapshot "$@"
                    shift 2
                    printf '%s\n' "$*" >> "$CASE_DIR/rm.log"
                    if [[ $CASE_SCENARIO == fail-prune-commands && $1 == "$CASE_UNUSED_ONE" ]]; then
                        return 1
                    fi
                    return 0
                    ;;
                'builder prune -af --filter until=24h')
                    record_cleanup_snapshot "$@"
                    if [[ $CASE_SCENARIO == fail-prune-commands ]]; then return 1; fi
                    return 0
                    ;;
                *)
                    echo "Unexpected docker args: $*" >&2
                    return 1
                    ;;
            esac
        }
        export -f df restic curl docker

        local stderr_file="$case_dir/stderr.log"
        local run_exit=0
        if [[ $mode == release ]]; then
            bash "$tools_dir/release.sh" 2>"$stderr_file" || run_exit=$?
        else
            bash "$tools_dir/release.sh" "$mode" 2>"$stderr_file" || run_exit=$?
        fi
        if (( run_exit != 0 )); then
            echo "Scenario $scenario failed with exit $run_exit" >&2
            cat "$stderr_file" >&2
            cat "$case_dir/docker.log" >&2
            return "$run_exit"
        fi
        assert_no_forbidden_calls "$case_dir/docker.log"
        if [[ $scenario != noop-release && $mode != backup ]]; then
            [[ ! -e $root_dir/control/pending ]]
            [[ $(cat "$root_dir/control/current") == "$expected_rev $expected_image" ]]
            [[ $(grep -c 'pending=absent' "$case_dir/first_cleanup_state") -eq 1 ]]
            grep -Fxq "current=$expected_rev $expected_image" "$case_dir/first_cleanup_state"
            grep -Fq "info https://christopherbell.dev/actuator/info" "$case_dir/events_before_cleanup.log"
            grep -Fq "info https://www.christopherbell.dev/actuator/info" "$case_dir/events_before_cleanup.log"
            if ! grep -Fxq 'docker builder prune -af --filter until=24h' "$case_dir/cleanup.log"; then
                echo "Missing builder prune in $scenario cleanup.log:" >&2
                cat "$case_dir/cleanup.log" >&2
                cat "$stderr_file" >&2
                return 1
            fi
        fi
    }

    # 1. Normal release: ordering, protection, deduplication, no --force/-f, builder prune last.
    run_scenario happy-release release
    expected_rm=$(printf '%s\n%s\n' "$unused_one" "$unused_two")
    [[ $(cat "$suite_root/happy-release/rm.log") == "$expected_rm" ]]
    [[ $(tail -n 1 "$suite_root/happy-release/cleanup.log") == 'docker builder prune -af --filter until=24h' ]]
    [[ ! -s $suite_root/happy-release/stderr.log ]]

    # 2. rollback-compatible: runs cleanup after control/paused and control/current swap.
    run_scenario rollback-prune rollback-compatible
    grep -Fxq 'paused=present' "$suite_root/rollback-prune/first_cleanup_state"
    [[ $(cat "$suite_root/rollback-prune/rm.log") == "$expected_rm" ]]

    # 3. backup and no-op release skip cleanup completely.
    run_scenario backup-skips-cleanup backup
    [[ -f $suite_root/backup-skips-cleanup/root/control/last-backup ]]
    [[ ! -s $suite_root/backup-skips-cleanup/cleanup.log ]]

    run_scenario noop-release release
    [[ ! -s $suite_root/noop-release/cleanup.log ]]

    # 4. Empty container and image lists succeed cleanly.
    run_scenario empty-lists release
    [[ ! -s $suite_root/empty-lists/rm.log ]]
    [[ ! -s $suite_root/empty-lists/stderr.log ]]

    # 5. Fail-closed inspection matrix: zero image removals, builder prune still runs, non-fatal.
    local fail_case
    for fail_case in \
        leading-dash-prior \
        fail-current-inspect \
        fail-previous-inspect \
        fail-ps \
        fail-container-inspect \
        malformed-container-id \
        malformed-container-image-id \
        fail-image-ls \
        malformed-candidate-id; do
        run_scenario "$fail_case" release
        [[ ! -s $suite_root/$fail_case/rm.log ]]
        grep -Fq 'Warning:' "$suite_root/$fail_case/stderr.log"
    done

    # 6. Non-fatal prune failures: one image rm fails, second still runs, builder prune runs, exit 0.
    run_scenario fail-prune-commands release
    [[ $(cat "$suite_root/fail-prune-commands/rm.log") == "$expected_rm" ]]
    grep -Fq "failed to remove old image $unused_one" "$suite_root/fail-prune-commands/stderr.log"
    grep -Fq 'failed to prune stale Docker build cache' "$suite_root/fail-prune-commands/stderr.log"
    grep -Fq 'Warning: post-release Docker cleanup completed with warnings' "$suite_root/fail-prune-commands/stderr.log"

    if $using_stub_jq; then
        echo 'Post-release prune tests passed (15 scenarios; jq stubbed locally)'
    else
        echo 'Post-release prune tests passed (15 scenarios; real jq)'
    fi
)

if [[ ${1:-} == --prune-tests ]]; then
    run_prune_tests
    exit 0
fi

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
run_prune_tests
