#!/usr/bin/env bash
# Tags HEAD with the next version of today, vYYYY.MM.DD.N, and pushes the tag. scripts/mac.sh ipa builds it.
set -euo pipefail
cd "$(dirname "$0")/.."
git fetch --quiet --tags origin main
[ -z "$(git status --porcelain)" ] || { echo "release: there are changes without a commit" >&2; exit 1; }
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "release: HEAD is not the main branch" >&2; exit 1; }
day=$(date +%Y.%m.%d)
last=$(git tag --list "v$day.*" --sort=-v:refname | head -1)
tag=v$day.$(( ${last##*.} + 1 ))
git tag -m "$tag" "$tag"
git push --quiet origin "$tag"
echo "$tag"
