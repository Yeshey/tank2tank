# S2 spatial gate — freeze5 attempt (2026-12-16 ~05:27 CET)

Runbook Phase 2, attempt on merged branch `feat/s2-spatial-sharding`
@`c0f811a` (origin/main `317a535` merged in, conflicts resolved:
MEMORY.md kept ours — note origin/main's MEMORY.md was found clobbered
to a single line `spawnSync git ENOBUFS` by lane accacac; netClient.test
import union + both describe blocks kept, dropped `});` restored).

Preflight (hyrulecastle slot `s2spatial`, serialized):
- `npm run build` OK, lint clean, unit **856/856** (21 files).
- Cross-cell E2E `tests/spatial-cross-cell.spec.ts` **1 passed (23.7s)**
  with `VITE_SPATIAL_SHARDING=1 VITE_SPATIAL_SHARDING_PUBLISHER_COUNT=1000`.
- 1,000-client gate `--go --profile spatial --scenario ramp --target 1000
  --workers 16 --seed 42 --run-id s2-spatial1000-freeze5`:
  fresh go relay built in-call, **sha256 `af8f294e…dc005`** asserted
  (identical to freeze4 — source unchanged), then harness aborted:
  `S0: available RAM below 4GB floor (3448233984 bytes) — aborting scenario`
  (RC 137). Root cause: 20-lane sprint contention on hyrulecastle
  (MemAvailable ~3.2GB at abort; lanes holding runner slots).
  This is the 2nd consecutive RAM-floor abort after the freeze4 fixes
  (cold-start-only global discovery in worker + bounded ConnMgr +
  fresh-binary SHA assert all landed in `d7ac7a2`/`03b2487`/`7ac8e52`).

Per runbook anti-thrash rule (max 2 fix-retest cycles): STOP here.
The 1,000-client gate remains **UNPROVEN**; branch stays unmerged,
main stays on the Phase-1 green fallback. To re-run when the host is
quiet and ≥4GB free: same command with a new `--run-id`; no code
change needed (harness guards verified working — SHA assert fired,
rebuild-before-existence fixed in `7ac8e52`).

Recovery note (06:05 CET): hyrulecastle went fully offline mid-sprint
(Tailscale: offline, last seen ~26m at 06:16 CET check) — all lane/QA
runs stalled/cancelled. Needs a human power-cycle/Wake-on-LAN.
