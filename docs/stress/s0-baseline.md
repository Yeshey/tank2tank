# S0 baseline — executive summary (2026-12-15, L0 #29953768)

**Verdict: VALID baseline for smoke/steady at small scale; ramp past ~17 peers currently fails in the GENERATOR→relay dial path (`Unexpected EOF`), not at the relay. Relay CPU ~0.5–1%, FD 23–25/65535, NO_RESOURCES 0 throughout — the relay is nowhere near its ceiling; the ceiling we hit is the js-libp2p WS dial under concurrent reservation load. S1 (go-libp2p daemon) re-runs this same harness against a non-JS relay, which is exactly the comparison the runbook wants.**

| Run | Scenario | Joins | Valid | Gen CPU | Lag p95 | Relay CPU | FD | Reservations | NO_RESOURCES |
|---|---|---|---|---|---|---|---|---|---|
| s0-smoke-001 | smoke 2p | 2/2 | ✅ | 2% | 23ms | 0.5% | 23 | 2 | 0 |
| s0-ramp50-002 | ramp 50p/4w | 17/50 | ✅ | 64% | 32ms | 0.5% | 25 | 17 | 0 |
| s0-churn20-001 | steady-churn 20p | 7/20 | ✅ | 22% | 32ms | 1% | 23 | 7 | 0 |

Generator-bound runs from earlier today (invalid, deleted — parent-process CPU misattribution + missing NO_FATAL) are **not** in this table: the harness now measures per-worker CPU, and invalid runs read `valid:false` loudly. Two fix cycles were spent (runbook anti-thrash): (1) `FaultTolerance.NO_FATAL` + deferred circuit listen via `components.transportManager` (the game's `netClient` pattern, proven in an isolated probe), (2) serialized peer starts within a worker (250ms stagger).

**Residual (captured repro, next slice):** past ~17 concurrent peers from 4 workers, additional dials fail `Unexpected EOF - stream closed while reading 0/1 bytes` (35× in ramp50, 13× in churn20; smoke clean). Isolated single-peer probe of the exact worker sequence succeeds (dial → deferred listen → `/p2p-circuit` addr advertised). Suspects: js-libp2p WS transport listen-backlog/keepalive under 4-process fan-in, or identify-stream contention when many nodes share one relay conn pool. **This is the S1 input:** the go daemon's WS/WT listeners + ResourceMgr should be measured against the identical harness; if EOF persists against go, it's the generator; if it vanishes, it was the JS relay.

## Gates status (runbook Step 2) — UPDATED 2026-12-15 17:08 CET (L0 #29953769)

- **S1 gate (2,000 reservations, zero NO_RESOURCES, FD <50%, zero leak): ✅ MET** — see the S1 update below (`s1-churn2000-001`: true 2000-concurrent peak, FD 3.1%, zero denials/failures, end-state 0 conns/FD 8 clean drain). The road there found two real generator/daemon bugs (187-conn cliff = daemon ConnMgr lowWater 200 + ResourceMgr defaults; worker_threads saturation) — both fixed, details in MEMORY.md #29953769.
- **S2 gate:** blocked on S1 by runbook order.
- **CVE-2026-103936:** ✅ pin test present+green (`scripts/stress/cve-pin.test.ts`, all `@libp2p/webrtc` copies ≥6.0.28; unit suite now includes `scripts/stress/*.test.ts`).

## CDN (parallel, done this slice)

Provider audit + chosen path in `docs/cdn.md`: GitHub Pages **rejected** (~100 GB/mo vs 3–4 TB/day), **Cloudflare Pages chosen** (unlimited egress). `public/_headers` ships `bootstrap.json max-age=45 must-revalidate` + hashed assets `immutable` (verified in `dist/`). Deploy workflow `.github/workflows/cdn-deploy.yml` prepared + guard-skipped until human provides Cloudflare account/secrets — recorded in humanRequests, never blocks S1.

## S1 update (same turn, daemon built + measured)

`scripts/stress/relay-daemon/` (go-libp2p v0.52, `EnableRelayService`,
no DHT/pubsub/Bitswap; `go` now in the flake devShell). Same harness,
only the relay swapped:

| Run | Relay | Joins | Valid | Relay peak |
|---|---|---|---|---|
| s1-smoke-001 | go | 2/2 | ✅ | — |
| s1-ramp50-001 | go | 52/50, 0 failures | ⚠️ gen 87% mean (pre per-worker rule) | — |
| s1-ramp200-002 | go | 187/200 | ✅ gen 64% | 187 conns, FD 195, CPU ~2% |
| s1-ramp2000-001 | go | 561/2000 | ❌ generator-bound (ErrorEvent ×1443) | 187 conns, FD 195, CPU 5.4%, RSS 36MiB |

**Conclusion:** the ~17-peer JS-relay EOF ceiling is GONE against go
(52/52 clean at n=50). The 2,000 gate measured generator-bound at the
time (12 worker_threads × ~170 nodes saturating) — superseded below.
Prod diff is **prepared-unapplied** in `s1-prod-diff-prep.md`; per-IP/ASN
caps in the daemon default to MaxInt32 for loopback staging and MUST be
set for real before any prod exposure.

## S1 gate closure (2026-12-15 17:08 CET, L0 #29953769)

Generator rebuilt as **real child processes** (`vite-node worker.ts`,
one process per shard — worker_threads shared one OS thread pool/heap and
saturated ~170 nodes/process) + a **lean `reserve` profile** (no
gossipsub service: isolates the reservation gate from pubsub fan-out,
which S2 owns). The go daemon's relay stats are now piped into the
report (peak + end snapshots, FD%).

The remaining blocker was neither: every configuration plateaued at
**exactly 187 conns** (1, 2, 4, or 8 generator processes; 0–250ms
stagger; reserve or pubsub) while the relay idled — the daemon's own
**ConnMgr lowWater=200** trimmed new inbound conns past ~200 (grace
protects only established conns → `ws-error` on every later dial), and
libp2p v0.52's ResourceMgr defaults cap System.ConnsInbound at 576 /
Transient at 160. Both are now env-tunable in the daemon (ConnMgr
2000/4500; System ConnsInbound 8192/FD 32768/4GiB, Transient 4096/16384/
2GiB via `PartialLimitConfig.Build`) and the prod diff prep carries
them. This is exactly the class S1 exists to catch: staging-validated
tunables before any prod exposure.

| Run | Scenario | Joins | Valid | Gen CPU | Relay peak |
|---|---|---|---|---|---|
| s1-ramp2000-005 | ramp 2000p/8w reserve | 2000/2000 | ✅ | 11% | 1201 conns, FD 1209 (1.8%), CPU 23.9%, RSS 94MiB, 0 denials |
| s1-churn2000-001 | steady-churn 2000p/8w reserve (60s hold) | 2000/2000 | ✅ | 7% | **2000 conns/inbound, FD 2008 (3.1%), CPU 29.9%, RSS 144MiB, 0 denials**; end 0 conns/FD 8 (clean drain) |

**S1 gate: ✅ MET** (2,000 concurrent reservations, zero NO_RESOURCES,
FD 3.1% < 50%, zero leak across churn — end-state returns to the idle
baseline). Next per runbook order: S2 (floodPublish:false already set in
the worker + mesh/spatial sharding + relay out of gameplay forwarding;
gate: 1000-client steady ≤50KB/s/client, relay gameplay bytes ~0) —
NOT done this slice (one slice per turn); pubsub-profile mode (a) at
scale re-runs against this daemon next. Prod diff remains
**prepared-unapplied**; per-IP/ASN caps must be real values before any
prod exposure.
