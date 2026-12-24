#!/usr/bin/env bash
# Package the unchanged IPFS build and its CDN-only metadata using an isolated Kubo repo.
set -euo pipefail

build=${1:-dist}
output=${2:-cdn-release}
test -f "$build/index.html"
test ! -e "$output"
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
export IPFS_PATH="$repo"
ipfs init --profile=test --empty-repo >/dev/null
cid=$(ipfs --offline add -r --cid-version=1 --quieter "$build")

mkdir -p "$output/site"
cp -a "$build/." "$output/site/"
archive="$output/site/assets/release-$cid.car"
ipfs --offline dag export --progress=false "$cid" > "$archive"
test "$(wc -c < "$archive")" -le 26214400
jq --arg cid "$cid" '. + {cid: $cid, releaseCar: true}' "$build/bootstrap.json" > "$output/site/bootstrap.json"
commit=$(git rev-parse HEAD 2>/dev/null || true)
jq -n --arg cid "$cid" --arg commit "$commit" '{cid: $cid, commit: $commit}' > "$output/release.json"
printf '%s\n' "$cid"
