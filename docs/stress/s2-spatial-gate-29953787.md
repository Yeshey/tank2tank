# S2 gate attempt #12 (#29953787) — probe re-verified at HEAD (6th pass); 120/20w sharding leg INVALID generator-bound (20 processes oversubscribe a contended 12-thread host); 1000-gate UNPROVEN, S3 not started

- **2-peer probe re-verified at HEAD (`s2-probe-2026-12-15222249` +
  `…222725`, hyrulecastle, `--go`): Arm A + Arm B both MESHED** —
  sixth consecutive passing run. Discovery separation (relay OUT of
  gameplay forwarding; fresh peers find each other via the
  low-frequency discovery channel, dial, mesh, exchange 12 Hz state)
  and the limited-conn answer (arm A meshes with
  `runOnLimitedConnection:false`; conn flags `limited=false` on the
  peer leg) are unchanged. Relay gameplay bytes structurally 0.
  Transcribed verdict is in MEMORY.md #29953787 (slot-local JSON is
  pruned by the runner's rsync `--delete` between calls; the probe
  .md/.json pair is regenerated on every run).
- **Sharding experiment (generator-only, zero product/wire changes):**
  120 peers at **20 workers (6/process)** vs the #29953781–#29953786
  10-worker (12/process) shape, seed 42, go relay. Run 1
  (`s2-spatial120-29953787`): joins 120/120, gate line **PASS**
  (isolated 0, 1.2KB/s ≤50, failures all-zero, relay 37% CPU / FD 0.2%
  / denials 0 / gameplay 0) but **INVALID generator-bound** — every
  worker lag p95 222–2175ms > 100ms. Host at run time: load 15.8, a
  parallel Lane-1 Chromium lane resident (GPU renderer ~100% ×2).
  Run 2 (`…87b`, with the binding-lag profiler below): gate line
  FAIL-by-1 (isolated 1, 0.7KB/s, joins 120/120, failures all-zero,
  relay 42% CPU / 50MiB / denials 0); profiler split:
  **ramp innocent** (CPU mean 51.5%, lag p95 max 272ms),
  **hold binds** (CPU mean 42.8%, lag p95 max 3089ms), msgDiscovery
  756.6/peer, msgGameplay 203.1/peer, pubDiscGate 1.9 / pubDiscReal 1.0
  (throttle still proven firing), beaconsLearned 118.9.
- **Honest read:** halving peers-per-process fixed the CPU leg
  (hold 85–92% → 42.8% mean) but NOT validity: 20 worker processes on
  a 12-thread host that is simultaneously running a parallel Chromium
  lane oversubscribe the scheduler, so per-process event-loop lag
  (wall-clock delay between timer callbacks, not CPU) explodes in
  hold even at 43% CPU. The S0 rule ("invalid if generator saturates
  first") is doing its job — these runs measure the HOST, not the
  relay. More workers on one contended host is not more generator
  capacity; it is more scheduling latency per process.
- **Profiler hardening this slice:** `bindingLagP95Ms` (worker.ts,
  pure, unit-pinned +2 tests) — the `lagP95Ms` sent to the parent is
  now `max(whole-run, ramp, hold)` so the binding window is named
  without ever lowering the verdict; `wholeRunLagP95Ms` rides along
  additively. Also fixed a stale #29953784 source pin in
  profile.test.ts that the #29953786c factory-wrap refactor had
  already superseded (the property it pins — spatial discovery on
  DISCOVERY_TOPIC only — is unchanged; the literal moved).
- **Anti-thrash:** 2 gate runs spent (1 sharding leg + 1 profiler
  re-run). Per the #29953784–#29953786 rule, do NOT stack another
  single-host variant. **Next attempt (measured, pick one):** (a)
  two-host generator split (skyloft + hyrulecastle, ~5–6 workers per
  host, quiet-host window) — the relay stays on hyrulecastle, workers
  split so no host exceeds ~6 processes; (b) quiet-host window single
  host at 20 workers with the parallel lane stood down (requires
  human/coordinator timing, not this lane); (c) in-libp2p stack
  sample during hold. **1000-client S2 gate UNPROVEN. S3 NOT
  started.** Prod kubo.nix/skyloft untouched. GameScene spatial
  wiring stays behind the two-factor build-flag gate (default OFF)
  until the 1000-gate passes + QA — verified in code this slice, no
  change needed.
- **Lesson (don't re-derive):** event-loop lag p95 is a *scheduling*
  metric, not a CPU metric — a worker at 43% CPU can still read
  3s lag if 20 processes + a Chromium lane share 12 threads. Gate
  validity needs BOTH legs, and the lag leg is bought with host
  headroom (quiet host / second host), not with more local workers.
  And: scp/copy stress artifacts out in the SAME remote call that
  produced them — the runner prunes slot `docs/stress/` between
  invocations (lost the 87 JSON twice; transcribed from stdout).
- Unit **803/803**, build+lint clean (hyrulecastle). Branch
  `feat/l0-s2-200x4-29953787` (staging/feature only; name kept from
  the aborted 200/4 plan — the shipped shape is 120/20w + profiler).
