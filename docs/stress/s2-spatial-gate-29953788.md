# S2 attempt #13 (#29953788) — probe 7th pass at HEAD; two-host generator split built + unit-pinned; 120/12w two-host run FAILS deterministically on the remote leg (ws-errors, joins 8/120, local shards never report worker-done); single-host 120/20w bisect reproduces #29953787 exactly (gate line PASS, lag INVALID) — proven harness-shape bug, NOT a relay/mesh regression; 1000-gate UNPROVEN, S3 not started

- **2-peer probe re-verified at HEAD (`s2-probe-2026-12-15223540`,
  hyrulecastle, `--go`): Arm A + Arm B both MESHED** — seventh
  consecutive pass. Discovery separation + limited-conn answers
  unchanged (peer leg `limited=false`); relay gameplay bytes
  structurally 0. (Slot-local probe JSON is pruned by the runner's
  rsync `--delete`; verdict transcribed here + MEMORY.md.)
- **Two-host generator (the #29953787 named next step), landed:**
  `run.ts --two-host [--remote-workers N] [--relay-port 40123]
  [--relay-host-ip 100.95.244.52] [--remote-host skyloft…]
  [--remote-repo …] [--remote-node …]` splits shards across local +
  remote hosts. Relay stays on hyrulecastle but binds the
  Tailscale IP:port (`STRESS_RELAY_LISTEN`); remote shards run
  `scripts/stress/remote-worker.mjs` via ssh-stdin (driver source fed
  on stdin, cfg via env, shards spawned locally on skyloft, stdout
  lines relayed back as `REMOTE_LINE` wrappers into the SAME
  dispatcher as local shards — gate/validity/aggregation host-blind).
  Pure `twoHostSplit` + `remoteReachableRelayAddr` exported.
  Kill path: pidfile + `kill -TERM -<pgid>` over ssh (plus SIGKILL
  after 1s); local cleanupAndExit fires it fire-and-forget with a 3s
  fuse. Post-run verified: zero orphan relay/worker processes on
  BOTH hosts, no listener on 40123. `generator.twoHost` rides the
  report additively. Skyloft leg prepared in an isolated
  `/tmp/tank2tank-l0-29953788` dir (414KB tarball + `npm ci`, node
  from the nix-store nodejs-24.22.3 bin — skyloft has no node on
  PATH); prod Kubo/skyloft service untouched.
- **Run 1 `s2-spatial120-29953788` (120/12w = 6 local + 6 skyloft):**
  harness crashed instantly — `remoteReachableRelayAddr` refused the
  already-reachable Tailscale addr (the go daemon binds hostIP:port
  directly under `--two-host`, so RELAY_READY already carries it).
  Fixed (pass-through for the `hostIP:port` shape) + unit pin.
- **Run 2 `s2-spatial120-29953788b` (re-run): FAIL, both legs broken
  the same way.** joins 8/120, `other:52` (all `ws-error`), relay
  peak 8 conns, 0 denials. Local workers 0–5 exit without
  `worker-done` (CPU 999 sentinel, MaxListeners warnings only);
  remote shards never report either. The identical 8/120 +
  52 ws-errors in both two-host runs says DETERMINISTIC, not load:
  the Tailscale-bound relay addr is unreachable/wrong for dials
  (local shards dial the same `/ip4/100.95.244.52/tcp/40123/ws`
  addr — hyrulecastle's own hostIP bind may not hairpin to itself,
  and/or the daemon's advertised addrs differ from the listen).
  Root cause NOT isolated this slice (anti-thrash 2/2 spent on the
  two-host leg); recorded, not retried blind.
- **Bisect `s2-spatial120-29953788single` (single-host 120/20w,
  loopback relay): reproduces #29953787 exactly** — joins 120/120,
  failures all-zero, gate line **PASS** (isolated 0, 1.8KB/s ≤50,
  relay 39.9% CPU / FD 0.2% / denials 0 / gameplay 0), but **INVALID
  generator-bound on lag** (all 20 workers lag p95 119–1569ms >
  100ms; CPU leg fine at 47% mean). Host load ~3.7 with a parallel
  lane. So: harness changes this slice are innocent (dispatcher
  refactor bit-identical on the single-host path), the mesh leg is
  unchanged, and the two-host failure is isolated to the
  relay-bind/dial leg.
- **Anti-thrash:** 2 two-host cycles spent (crash + deterministic
  fail); bisect was diagnostic only. Do NOT stack a third two-host
  variant next slice without first isolating the dial leg (cheapest
  repro: `--two-host --target 2 --workers 2` smoke — if local leg
  also ws-errors, the fix is per-host dial addrs: local shards keep
  loopback, remote shards use the Tailscale addr; the daemon can
  listen on loopback AND the Tailscale IP via two
  `STRESS_RELAY_LISTEN` addrs or `0.0.0.0` with the allowlist
  asserting the advertised host).
- **Gate status: 1000-client S2 gate UNPROVEN. S3 NOT started.**
  Prod kubo.nix/skyloft untouched. GameScene spatial wiring stays
  behind the two-factor build-flag gate (default OFF).
- Unit **810/810** (+4 two-host pins: split math ×2, relay rewrite
  incl. the daemon-bind pass-through), build+lint clean (hyrulecastle).
- **Lesson (don't re-derive):** a two-host generator's relay must be
  dialable from BOTH hosts — binding one Tailscale IP breaks the
  host's own loopback hairpin. Give each leg its own dial addr
  (loopback locally, Tailscale remotely) and prove it with a 2-peer
  two-host smoke BEFORE the 120-gate. And when a harness refactor
  lands with a failing gate run, bisect single-host SAME-SHAPE
  first (20w loopback) — it separated "my refactor broke it" from
  "host topology broke it" in one run.
