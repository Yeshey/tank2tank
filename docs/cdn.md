# CDN static-bundle offload — provider audit & chosen path (S0 runbook Step 1)

**Date:** 2026-12-15 (L0 #29953768). **Source of truth stays IPFS:** every
pin still lands on skyloft Kubo first; the CDN is a read-through edge cache
for the pinned `dist/` bytes so the 3–4 MB bundle × ~1M players/day
(~3–4 TB/day) does not ride skyloft's NIC. A CID that the CDN serves is
byte-identical to the pinned CID (same files, same hashes) — CDN never
mints its own version.

## Provider audit (low-egress rejected)

| Provider | Egress | Verdict |
|---|---|---|
| GitHub Pages | ~100 GB/mo soft cap | **REJECTED** — 3–4 TB/day burns the cap in <1h of real load |
| Cloudflare Pages | unlimited bandwidth on the plan tier, global edge | **CHOSEN** — matches the 3–4 TB/day requirement, `_headers` gives per-path cache policy, no egress surprise |
| Any 100 GB/mo-class static host | — | Rejected by the same rule |

## Cache policy (shipped in `public/_headers`, copied to `dist/` by Vite)

- `/bootstrap.json` → `Cache-Control: public, max-age=45, must-revalidate`
  (runbook band 30–60s: a fresh pin's multiaddrs/CID land fleet-wide in
  under a minute, while the edge absorbs the firehose).
- `/assets/*` (Vite content-hashed JS/WASM/CSS) →
  `Cache-Control: public, max-age=31536000, immutable` — hashed names are
  immutable by construction; a new deploy mints new names.
- everything else → `max-age=300, must-revalidate` + `nosniff`.

## Release a pinned build

A push to `main` packages the Vite build and uploads the `cdn-release`
artifact. The packaging script uses an isolated Kubo repository to produce a
CAR containing the exact IPFS DAG. It writes the resulting CID and CAR only
into the Pages copy. The files inside the IPFS DAG remain unchanged.

On skyloft, inside `nix develop`, download the successful package run and
import its CAR into the running Kubo daemon before publishing Pages.

```bash
gh run download "$RUN_ID" -n cdn-release -D cdn-release
CID=$(jq -er .cid cdn-release/release.json)
ipfs --api /ip4/127.0.0.1/tcp/5001 dag import --pin-roots=true "cdn-release/site/assets/release-$CID.car"
ipfs --api /ip4/127.0.0.1/tcp/5001 pin ls --type=recursive "$CID"
gh workflow run cdn-deploy.yml --ref main \
  -f pinned_release_run="$RUN_ID" -f pinned_cid="$CID"
```

The deploy workflow checks the package commit against the current main and
publishes the tested artifact without rebuilding. Check the live Pages
`bootstrap.json` and archive after deployment. The GitHub workflow uses
`CLOUDFLARE_PAGES_ENABLED` and the existing Cloudflare credentials.

Pages visitors load the game over ordinary HTTPS. In the background, Helia
uses its local cache and allows several seconds for Bitswap from directly connected players before fetching
a single, CID-named CAR from Pages. Helia checks each block against its
requested CID before storing and sharing it. A tab that disconnects can
reduce available peers, while page loading, controls and simulation continue
independently. The archive is limited to 25 MiB, the Pages single-asset
limit. If the build outgrows that limit, package the blocks in smaller
immutable assets before releasing.
