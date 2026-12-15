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

## Deploy workflow (prepared, NOT live)

`.github/workflows/cdn-deploy.yml` builds `dist/` and deploys it to
Cloudflare Pages on push to `main`. **It is inert until the human provides:**

1. A Cloudflare account + a Pages project named `tank2tank`.
2. Repo secrets: `CLOUDFLARE_API_TOKEN` (Pages edit scope) and
   `CLOUDFLARE_ACCOUNT_ID`.

Until those exist the workflow is skipped by its `if:` guard (no red
builds, no partial deploys). IPFS pinning via `scripts/pin.sh` is
unchanged and remains the source of truth either way.

## Rollout order

1. Human creates the Pages project + secrets (above).
2. First `main` push deploys `dist/`; verify `/bootstrap.json` headers and
   a hashed asset's `immutable` header at the edge.
3. Point `tank2tank` DNS (or the dashboard link) at the Pages domain;
   IPFS gateway on skyloft stays as the fallback origin.
