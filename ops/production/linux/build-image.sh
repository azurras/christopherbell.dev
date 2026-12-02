#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || -z "$1" || "$1" == -* ]]; then
    printf 'Usage: %s IMAGE_TAG\n' "$0" >&2
    exit 2
fi

repository_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
source_revision=$(git -C "$repository_root" rev-parse --verify 'HEAD^{commit}')

git -C "$repository_root" archive --format=tar "$source_revision" |
    docker build --build-arg "SOURCE_REVISION=$source_revision" --tag "$1" -
