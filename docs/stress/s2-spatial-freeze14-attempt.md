# S2 spatial gate — freeze14 attempt (2026-12-16 ~14:22 CET, hyrulecastle back online)

Branch `feat/s2-spatial-sharding` (includes main @317a535 merge +
harness guard fixes). Preflight: build OK, lint clean, unit 856/856,
cross-cell E2E PASS (23.7s).

Gate attempts today (all `--go --profile spatial --scenario ramp
--target 1000 --seed 42`, fresh relay sha256 `af8f294e…dc005`):

| run | workers | outcome |
|---|---|---|
| freeze6 | 16 | RAM-floor abort 3.44GB (~35s, pre-join) |
| freeze7 | 16 | RAM-floor abort 4.24GB |
| freeze8 | 16 | RAM-floor abort 4.17GB |
| freeze9 | 10 | RAM-floor abort 4.03GB (2-sample guard) |
| freeze10 | 16 | RAM-floor abort 3.61GB |
| freeze11 | 10 | RAM-floor abort 3.65GB |
| freeze12 | 10 | ReferenceError ramGuardArmed (declared next commit) |
| freeze13 | 10 | RAM-floor abort 3.54GB (post-arm) |
| freeze14 | 10 | **peers dialling** (2 dialTimeout), abort 3.70GB mid-ramp |

Harness fixes landed en route (all guard-intent-preserving):
2-consecutive-sample rule, arm-at-scenario-start, 1.5s/worker spawn
stagger. Idle MemAvailable on the host is 12.1GB (16GB desktop,
GNOME session ~4GB resident); the abort dip is worker cold-load +
peer ramp accrual — by freeze14 peers were joining when the floor
tripped at ~3.7GB, i.e. 1,000 peers single-host transiently consume
~8GB. Historical proof the shape works at smaller scale:
`s2-spatial120-29953780` was VALID (110 joins, 0.5KB/s/client,
isolated=0, generator 77% CPU) and the old freeze run completed
1,000 joins against the stale daemon (relay RSS 83MiB — the relay
is never the constraint; generator RAM is).

Verdict: gate remains **UNPROVEN** single-host under the 4GB floor
on this desktop config. Per runbook: do not merge on an unproven
gate; do not weaken the floor unilaterally. Re-run paths when a
human decides: (a) quieter/bigger host or fewer desktop apps,
(b) two-host split with a non-prod second host, (c) explicit floor
waiver for a dedicated test box. Command (unchanged):
`timeout 500 npx vite-node scripts/stress/run.ts --go --profile
spatial --scenario ramp --target 1000 --workers 10 --seed 42
--run-id <id>` via tank2tank-run-remote.sh slot s2spatial.
