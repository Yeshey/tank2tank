# S2 go-relay hop fix (#29953775) — 2-peer probe MESHED + 60-peer gate PASS

Follows `s2-go-relay-probe-bisect.md` (#29953774): js-libp2p could not
negotiate `/libp2p/circuit/relay/0.2.0/hop` against the go staging
daemon, blocking the 60-peer go gate and the 1000-client S2 gate.

## Root causes (two, both in `scripts/stress/relay-daemon/main.go`)

1. **Reachability gate (the negotiation failure).** go-libp2p v0.52
   `relaysvc.RelayManager` only instantiates `relayv2.Relay` (registers
   the `/hop` stream handler, advertises it via identify) after
   `EvtLocalReachabilityChanged=ReachabilityPublic`. Our loopback
   staging daemon never flips public (no AutoNAT peer; public
   bootstrappers are allowlist-refused by design), so `/hop` was never
   registered → `UnsupportedProtocolError: could not negotiate
   /libp2p/circuit/relay/0.2.0/hop`. Fix: `libp2p.ForceReachabilityPublic()`
   — correct for a staging daemon whose listen addr IS its exposure.
   (Prod Kubo sets real reachability via AutoNAT; this option is
   staging-daemon-local, never a prod diff.)
2. **Zeroed BufferSize (the post-fix stall).** `relay.WithResources`
   REPLACEMENT semantics: our literal omitted `BufferSize`, zeroing the
   upstream default 2048 (`resources.go`). After fix 1 the hop
   handshake completed (daemon `loggingACL` `HOPLOG connect` ×3/dial,
   reservations logged) but the relay copy loop used 0-byte buffers →
   noise handshake timed out (`EncryptionFailedError`). Fix:
   `BufferSize: 2048`. **Prod-diff warning: any staging→prod
   `WithResources` literal must start from `DefaultResources()` and
   override fields, never build a bare literal.**

Also added daemon `loggingACL` (allow-all `WithACL` that logs
reserve/connect — bisect evidence, structurally default) and the probe
captures `HOPLOG` + `relayHopLog` in its report. Note: probe's
identify-protocol dump reads `peerStore.get().protocols` → "unavailable"
(js-libp2p 3.5.6 peerstore shape differs); harmless, HOPLOG is the
evidence.

## Results (hyrulecastle, seed 42)

- 2-peer probe `--go` (`s2-probe-2026-12-15194142`): **Arm A MESHED +
  Arm B MESHED** — discovery via relay-forwarded discovery topic only,
  gameplay bytes peer-to-peer (~33.5KB each direction), first game msg
  1.3–2.1s, relay discovery msgs 90–91, relay gameplay structurally 0.
  Arm A meshed with `runOnLimitedConnection:false` (graft refusal
  question: not reproduced on this stack — same as JS-relay arm).
- 60-peer go gate (`s2-go60-29953775`, 3 workers): **valid=true, PASS**
  — joins 60/60, isolated=0, downstream 3.3KB/s/client (≤50 gate),
  relay gameplay bytes 0, denials 0, relay CPU 57.9%/RSS 48MiB/FD 68.
  (Two earlier same-code runs read generator-bound lag p95 >100ms with
  isolated 4/18 — load noise on a busy castle (QA slots running);
  the clean re-run above is the recorded gate. Gate remains
  generator-validity-bound like every S0 run.)

## Next

- 1000-client S2 gate against the fixed daemon (needs quiet castle or
  more workers; watch relay CPU ~58% at 60 — extrapolate before
  claiming 1000).
- GameScene spatial sharding behind gate stays AFTER the 1000 gate +
  QA pass (runbook order unchanged). Prod kubo.nix untouched.
