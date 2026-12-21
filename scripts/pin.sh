#!/usr/bin/env bash
# pin.sh — publish a built dist/ to skyloft's Kubo node and print the CID.
#
# Usage: scripts/pin.sh [dist-dir]     (default: dist)
# Requires Kubo API reachable (local socket / 127.0.0.1:5001 on skyloft, or
# IPFS_API=/dns4/127.0.0.1/tcp/5001). Prints the root CID on stdout (last line).
#
# QA BUG-27 (@002970d): two pins of the SAME committed source reached
# different CIDs (index-ClpvKszF.js vs index-B0SdQ_S4.js across
# 002970d..f525c6f, a range whose committed diff touches zero src/).
# Same-tree rebuilds are byte-identical (proven #29953647: two builds,
# same dir AND a differently-named dir, sha256-identical dists), so the
# divergence was build INPUTS the commit graph cannot see: uncommitted
# src/ edits in the pinning worktree. Guard below refuses to pin a
# dirty-on-build-inputs tree (or a dist/ older than the newest input),
# so a CID always names the committed tree that produced it.
# Override (deliberate dirty pin, e.g. local experiment): PIN_ALLOW_DIRTY=1.
#
# Announcement (#29953751, human directive 2026-12-15 ~14:25 CET residual):
# a fresh pin only enters the DHT reprovide sweep eventually — until then
# fleet finders (delegated routing) get nobody for the new CID. pin.sh now
# runs `ipfs provide once <CID>` (Kubo 0.43 maintained API; the legacy
# `ipfs routing provide`/`dht/provide` are removed/deprecated) right after
# pinning so the root CID is announced immediately. Best-effort: a failed
# announcement warns but never unpublish-es a good pin (the sweep still
# picks it up). PIN_SKIP_PROVIDE=1 opts out (offline/local experiments).
#
# QA BUG-38 (@e216088) PUBLISH GATE: the advertised CID once pointed at a
# chunk PREDATING the BUG-37 fade fix while bootstrap.json claimed the
# fixed commit — nothing inspected the pinned bytes. pin.sh now runs
# scripts/verify-pin.mjs (src/lib/pinVerify.ts marker contract) on the
# local dist BEFORE `ipfs add` (stale/hookless chunk refuses loudly) and,
# when IPFS_GATEWAY is set, again on the PINNED gateway copy after pinning
# (proves the bytes players receive carry the fix). PIN_SKIP_VERIFY=1 is
# the deliberate-experiment override (never for a real publish).
set -eu
DIR="${1:-dist}"
API="${IPFS_API:-/dns4/127.0.0.1/tcp/5001}"   # multiaddr form for `ipfs --api`
# Lane-0 #29953762 (deadline-chain audit, fleet directive 14:25 CET):
# every Kubo leg below ran UNBOUNDED — one hung API call (wedged Kubo
# daemon / stalled socket behind it) stalled the whole publish forever
# with zero diagnostics: exactly the silent half-dead class the browser
# legs #29953720-#29953749 bounded, one layer out on the publish path,
# and the worst place for it (the fleet-findability gate downstream
# never even gets to run). Bound each leg through one `kubo` helper
# (GNU timeout, coreutils in the nix dev shell; PIN_KUBO_TIMEOUT_S
# overrides, 0 disables). A timeout fails the leg loudly (124) instead
# of hanging silently; the best-effort `provide once` keeps its warn-
# and-continue shape — a timed-out announce still never unpublish-es a
# good pin (the DHT reprovide sweep picks it up).
PIN_KUBO_TIMEOUT_S="${PIN_KUBO_TIMEOUT_S:-300}"
kubo() {
  if [ "$PIN_KUBO_TIMEOUT_S" != "0" ]; then
    timeout -k 10s "${PIN_KUBO_TIMEOUT_S}s" ipfs --api "$API" "$@"
  else
    ipfs --api "$API" "$@"
  fi
}
[ -d "$DIR" ] || { echo "pin.sh: $DIR not found — run npm run build first" >&2; exit 1; }
if [ -z "${PIN_ALLOW_DIRTY:-}" ]; then
  # Build inputs = everything that can change dist bytes. public/ is not
  # gateable via .gitignore (tracked files), and dist/ itself is ignored
  # so `git status --porcelain` never reports it.
  DIRTY=$(git status --porcelain -- src index.html public package.json package-lock.json vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json 2>/dev/null || true)
  if [ -n "$DIRTY" ]; then
    echo "pin.sh: REFUSING to pin — build inputs are dirty (CID would not name the committed tree):" >&2
    echo "$DIRTY" >&2
    echo "pin.sh: commit/stash the changes and rebuild, or PIN_ALLOW_DIRTY=1 to override." >&2
    exit 1
  fi
  # Stale-dist guard: any build input newer than dist/index.html means
  # the bytes in dist/ predate the current sources.
  DISTIDX=$(find "$DIR" -maxdepth 1 -name 'index.html' | head -1 || true)
  if [ -n "$DISTIDX" ]; then
    NEWEST=$(find src index.html public package.json package-lock.json vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json -type f -newer "$DISTIDX" -print -quit 2>/dev/null || true)
    # git checkout stamps every file newer than an old dist even when
    # contents are untouched — only refuse when that file ALSO differs
    # from HEAD (a committed change made after the build).
    if [ -n "$NEWEST" ] && git diff --quiet HEAD -- "$NEWEST" 2>/dev/null; then
      : # re-stamped by checkout, content == HEAD: dist is still honest
    elif [ -n "$NEWEST" ]; then
      echo "pin.sh: REFUSING to pin — $NEWEST is newer than $DISTIDX (dist/ predates current sources); rebuild first (or PIN_ALLOW_DIRTY=1)." >&2
      exit 1
    fi
  fi
fi
# BUG-38 pre-pin gate: refuse to publish a chunk without the current-fix
# markers (or with the banned pre-fix anchor) — BEFORE anything is pinned.
if [ -z "${PIN_SKIP_VERIFY:-}" ]; then
  node "$(dirname "$0")/verify-pin.mjs" "$DIR"
fi
CID=$(kubo add -r -q --cid-version=1 --quieter "$DIR" | tail -1)
kubo pin add --progress=false "$CID" >/dev/null
kubo pin ls --type=recursive >/dev/null
# Announce now (see header): root CID only — Bitswap serves the DAG from us.
if [ -z "${PIN_SKIP_PROVIDE:-}" ]; then
  if kubo provide once --enc=json "$CID" >/dev/null 2>&1; then
    echo "pin.sh: announced $CID to the DHT (ipfs provide once)" >&2
  else
    echo "pin.sh: WARN provide once failed for $CID — pin is safe, DHT sweep will announce eventually" >&2
  fi
fi
# BUG-38 post-pin gate: verify the PINNED bytes through the gateway when
# one is configured (the dashboard/bootstrap publish step must not run
# on a CID whose chunk fails this).
if [ -n "${IPFS_GATEWAY:-}" ] && [ -z "${PIN_SKIP_VERIFY:-}" ]; then
  node "$(dirname "$0")/verify-pin.mjs" --gateway "$IPFS_GATEWAY" "$CID"
fi
# Keep skyloft's Tailscale Serve :8451 live directory automatically in sync
# on every clean pin so bootstrap.json, /app/, and the dashboard never drift
# behind the pinned CID. Opt out with PIN_SKIP_LIVE_SYNC=1 (or PIN_ALLOW_DIRTY=1).
LIVE_DIR="${TANK2TANK_LIVE_DIR:-/home/yeshey/Documents/tank2tank-live}"
if [ -z "${PIN_SKIP_LIVE_SYNC:-}" ] && [ -z "${PIN_ALLOW_DIRTY:-}" ] && [ -d "$LIVE_DIR" ] && [ -w "$LIVE_DIR" ]; then
  COMMIT_SHORT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
  TMP_APP="$LIVE_DIR/app.tmp.$$"
  rm -rf "$TMP_APP"
  cp -a "$DIR" "$TMP_APP"
  rm -rf "$LIVE_DIR/app"
  mv "$TMP_APP" "$LIVE_DIR/app"
  node - "$LIVE_DIR" "$CID" "$COMMIT_SHORT" <<'EOF'
const fs = require('node:fs');
const path = require('node:path');
const [liveDir, cid, commit] = process.argv.slice(2);
const bsPath = path.join(liveDir, 'bootstrap.json');
let prev = {};
try { prev = JSON.parse(fs.readFileSync(bsPath, 'utf8')); } catch { prev = {}; }
const gw = prev.ipfsGatewayHttps || 'https://skyloft.tailb6874b.ts.net:8452';
const updatedAt = new Date().toISOString();
const next = {
  ...prev,
  updatedAt,
  commit,
  latestCid: cid,
  publicUrl: 'https://tank2tank-pc5.pages.dev/',
  ipfsGatewayHttps: gw,
  ipfsGatewayAppUrl: `${gw}/ipfs/${cid}/`,
  livePreviewUrl: prev.livePreviewUrl || 'https://skyloft.tailb6874b.ts.net:8451/app/',
};
fs.writeFileSync(bsPath, JSON.stringify(next, null, 2) + '\n');
const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Tank2Tank — Live IPFS &amp; CDN Status</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f6f8fa; color: #1c2833; max-width: 680px; margin: 40px auto; padding: 0 20px; line-height: 1.5; }
    .card { background: #fff; border-radius: 14px; padding: 24px 28px; box-shadow: 0 6px 24px rgba(15,23,42,0.08); }
    h1 { margin: 0 0 8px; font-size: 1.8rem; }
    a.btn { display: inline-block; margin: 6px 8px 6px 0; padding: 10px 18px; border-radius: 8px; text-decoration: none; font-weight: 600; }
    a.primary { background: #3b82f6; color: #fff; }
    a.secondary { background: #e8eef5; color: #1c2833; }
    code { background: #f0f4f8; padding: 2px 6px; border-radius: 4px; word-break: break-all; }
    .meta { font-size: 0.9rem; color: #52657a; margin-top: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Tank2Tank</h1>
    <p>Latest pinned build synced automatically by <code>scripts/pin.sh</code>.</p>
    <div>
      <a class="btn primary" href="https://tank2tank-pc5.pages.dev/">Play Public (CDN + PWA)</a>
      <a class="btn secondary" href="${next.ipfsGatewayAppUrl}">Play via Tailscale IPFS Gateway</a>
      <a class="btn secondary" href="./app/">Play Tailscale Mirror (/app/)</a>
    </div>
    <div class="meta">
      <div><strong>Commit:</strong> <code>${commit}</code></div>
      <div><strong>Pinned CID:</strong> <code>${cid}</code></div>
      <div><strong>Updated:</strong> <code>${updatedAt}</code></div>
      <div><strong>Bootstrap JSON:</strong> <a href="./bootstrap.json">./bootstrap.json</a></div>
    </div>
  </div>
</body>
</html>
`;
fs.writeFileSync(path.join(liveDir, 'index.html'), html);
EOF
  echo "pin.sh: synced $LIVE_DIR (bootstrap.json, app/, index.html) -> commit=$COMMIT_SHORT cid=$CID" >&2
fi
echo "pinned $DIR -> $CID"
# BUG-38 follow-up (P3): after the dashboard republishes bootstrap.json
# for this CID, prove the advertised commit names the pinned tree.
# (Host-side publish step can't run inside pin.sh; this is the exact
# check — run it as the last publish step, refuse on mismatch.)
echo "pin.sh: after republishing bootstrap.json run: node scripts/verify-published.mjs --url <bootstrap.json URL> --commit $(git rev-parse --short HEAD 2>/dev/null || echo '<short-head>') --check-delegated" >&2
echo "$CID"
