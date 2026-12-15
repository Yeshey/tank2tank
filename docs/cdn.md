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
Cloudflare Pages on push to `main`. **Status (2026-12-15): DONE on the
human side** — Pages project `tank2tank` is live at
**https://tank2tank-pc5.pages.dev** (exact host, `-pc5` suffix required;
`tank2tank.pages.dev` is a different site) and repo secrets
`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` are saved/verified.
`CLOUDFLARE_PAGES_ENABLED` is deliberately unset, so the workflow stays
guard-skipped (green) while `main` QA is PARTIAL.

**Trigger:** ping the human once `main` returns to full QA PASS; they
flip `CLOUDFLARE_PAGES_ENABLED=true`, the first push deploys, then verify
edge `Cache-Control` headers (bootstrap.json short TTL, hashed assets
immutable). Treat `-pc5` as the only canonical Pages origin in every
CORS/allowlist/smoke check. IPFS pinning via `scripts/pin.sh` remains
the source of truth either way.

## Rollout order

1. ~~Human creates the Pages project + secrets~~ DONE (see above).
2. QA PASS on `main` → human flips `CLOUDFLARE_PAGES_ENABLED=true` →
   first deploy; verify `/bootstrap.json` + hashed-asset headers at edge.
3. Point `tank2tank` DNS (or the dashboard link) at `tank2tank-pc5.pages.dev`;
   IPFS gateway on skyloft stays as the fallback origin.
