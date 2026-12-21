#!/bin/sh
set -eu

gradle_bin=${GRADLE_BIN:-./gradlew}
max_attempts=${GRADLE_RETRY_ATTEMPTS:-3}
retry_delays=${GRADLE_RETRY_DELAYS:-"15 45"}

case "$max_attempts" in
    ''|*[!0-9]*|0)
        printf 'GRADLE_RETRY_ATTEMPTS must be a positive integer, got: %s\n' "$max_attempts" >&2
        exit 2
        ;;
esac

if [ $# -eq 0 ]; then
    printf 'Usage: %s <gradle-args...>\n' "$0" >&2
    exit 2
fi

retry_delay_for_attempt() {
    target=$1
    index=0
    selected=0
    set -f
    for delay in $retry_delays; do
        case "$delay" in
            ''|*[!0-9]*)
                set +f
                printf 'GRADLE_RETRY_DELAYS entries must be non-negative integers, got: %s\n' "$delay" >&2
                exit 2
                ;;
        esac
        index=$((index + 1))
        selected=$delay
        if [ "$index" -eq "$target" ]; then
            break
        fi
    done
    set +f
    printf '%s\n' "$selected"
}

attempt=1
while [ "$attempt" -le "$max_attempts" ]; do
    if "$gradle_bin" \
        -Dorg.gradle.internal.http.connectionTimeout=60000 \
        -Dorg.gradle.internal.http.socketTimeout=60000 \
        "$@"; then
        exit 0
    else
        status=$?
    fi
    if [ "$attempt" -eq "$max_attempts" ]; then
        printf 'Gradle failed after %s attempt(s) with exit code %s.\n' "$max_attempts" "$status" >&2
        exit "$status"
    fi
    delay_seconds=$(retry_delay_for_attempt "$attempt")
    printf 'Gradle attempt %s of %s failed (exit %s); retrying in %ss.\n' \
        "$attempt" "$max_attempts" "$status" "$delay_seconds" >&2
    if [ "$delay_seconds" -gt 0 ]; then
        sleep "$delay_seconds"
    fi
    attempt=$((attempt + 1))
done
