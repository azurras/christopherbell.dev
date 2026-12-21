#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
wrapper="$script_dir/gradle-with-retry.sh"
scratch=$(mktemp -d)
cleanup() {
    rm -rf -- "$scratch"
}
trap cleanup EXIT

stub="$scratch/fake-gradlew.sh"
cat > "$stub" <<'EOF'
#!/bin/sh
set -eu
count_file=${STUB_COUNT_FILE:?}
fail_until=${STUB_FAIL_UNTIL:-0}
exit_code=${STUB_EXIT_CODE:-1}
count=0
if [ -f "$count_file" ]; then
    count=$(cat "$count_file")
fi
count=$((count + 1))
printf '%s\n' "$count" > "$count_file"
printf '%s\n' "$*" > "${STUB_ARGS_FILE:?}"
if [ "$count" -le "$fail_until" ]; then
    exit "$exit_code"
fi
exit 0
EOF
chmod +x "$stub"

# Case 1: Immediate pass on first attempt with HTTP timeout flags and forwarded args.
export GRADLE_BIN="$stub" GRADLE_RETRY_ATTEMPTS=3 GRADLE_RETRY_DELAYS="0 0"
export STUB_COUNT_FILE="$scratch/c1" STUB_ARGS_FILE="$scratch/a1" STUB_FAIL_UNTIL=0 STUB_EXIT_CODE=1
sh "$wrapper" --no-daemon :website:bootJar
test "$(cat "$STUB_COUNT_FILE")" = "1"
grep -Fq -- "-Dorg.gradle.internal.http.connectionTimeout=60000" "$STUB_ARGS_FILE"
grep -Fq -- "-Dorg.gradle.internal.http.socketTimeout=60000" "$STUB_ARGS_FILE"
grep -Fq -- "--no-daemon :website:bootJar" "$STUB_ARGS_FILE"

# Case 2: Fails first attempt, succeeds on second attempt.
export STUB_COUNT_FILE="$scratch/c2" STUB_ARGS_FILE="$scratch/a2" STUB_FAIL_UNTIL=1 STUB_EXIT_CODE=42
sh "$wrapper" --no-daemon :website:dependencies
test "$(cat "$STUB_COUNT_FILE")" = "2"

# Case 3: Exhausts all 3 attempts and returns original non-zero exit code.
export STUB_COUNT_FILE="$scratch/c3" STUB_ARGS_FILE="$scratch/a3" STUB_FAIL_UNTIL=5 STUB_EXIT_CODE=17
if sh "$wrapper" --no-daemon :website:bootJar 2>/dev/null; then
    printf 'Expected failure after exhausting retries.\n' >&2
    exit 1
else
    status=$?
fi
test "$status" -eq 17
test "$(cat "$STUB_COUNT_FILE")" = "3"

# Case 4: Rejects invalid attempt count with exit 2.
if GRADLE_RETRY_ATTEMPTS=0 sh "$wrapper" --no-daemon 2>/dev/null; then
    printf 'Expected exit 2 for GRADLE_RETRY_ATTEMPTS=0.\n' >&2
    exit 1
else
    status=$?
fi
test "$status" -eq 2

printf 'gradle-with-retry.sh tests passed (4 cases).\n'
