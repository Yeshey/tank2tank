#!/usr/bin/env bash
# pin.sh — publish a built dist/ to skyloft's Kubo node and print the CID.
#
# Usage: scripts/pin.sh [dist-dir]     (default: dist)
# Requires Kubo API reachable (local socket / 127.0.0.1:5001 on skyloft, or
# IPFS_API=/dns4/127.0.0.1/tcp/5001). Prints the root CID on stdout (last line).
set -eu
DIR="${1:-dist}"
API="${IPFS_API:-/dns4/127.0.0.1/tcp/5001}"   # multiaddr form for `ipfs --api`
[ -d "$DIR" ] || { echo "pin.sh: $DIR not found — run npm run build first" >&2; exit 1; }
CID=$(ipfs --api "$API" add -r -q --cid-version=1 --quieter "$DIR" | tail -1)
ipfs --api "$API" pin add --progress=false "$CID" >/dev/null
ipfs --api "$API" pin ls --type=recursive >/dev/null
echo "pinned $DIR -> $CID"
echo "$CID"
