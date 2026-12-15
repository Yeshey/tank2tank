# S2 go-relay 2-peer probe bisect (#29953774)

Follows `s2-go-relay-discovery-repro.md` (#29953773): do NOT re-run the
60-peer gate against the go relay until a 2-peer probe meshes through
it. This run built that probe (`s2-probe.ts --go`, same arms/hold as
the JS-relay probe that PASSED at `02efd9d`/`s2-probe-2026-12-15190352`)
plus raw discovery-topic diagnostics, and bisected the failure three
layers deep. **Verdict: go-relay discovery pubsub WORKS; the remaining
blocker is circuit-relay HOP negotiation js→go.** Probe still not
meshed through the go relay → 60-peer go gate stays blocked.

## Bisect (hyrulecastle, go1.26.3-built daemon, seed topology identical to JS probe)

| Run | Change | Result |
|---|---|---|
| `s2-probe-2026-12-15192435` | `--go` probe as-is | Both arms DISCOVERED_NO_GRAFT. Relay `DISC_RX=99` (daemon receives discovery msgs ✓), peers mesh on discovery topic (`mesh(disc)=1`, firstDisc 223–1319ms ✓), but `candidates=0`: every `peer:discovery` emit carries `multiaddrs=[]`. |
| `s2-probe-2026-12-15192614` | + synthesize bare seed `<relay>/p2p-circuit` on 0-addr emits | Dial now attempts, fails: `UnsupportedProtocolError: could not negotiate /libp2p/circuit/relay/0.2.0/hop` (both peers, both arms). |
| `s2-probe-2026-12-15192749` | + 3× bounded dial retries, 2s apart | Identical hop failure on all 3 tries — **not a reservation race**. |

## Findings

1. **Discovery separation / go gossipsub interop is FINE.** js→go
   delivery (99 msgs at the daemon), go→js forwarding (peers hear
   discovery broadcasts, `getMeshPeers(_peer-discovery...)=1`), and
   2-peer discovery latency ~0.2–1.3s all proven. The #29953773
   "go pubsub parameters/handshake" hypothesis is **refuted** for
   the discovery leg.
2. **0-addr discovery emits are real and load-bearing.** The first
   (and only) `peer:discovery` emit per peer carries no addrs —
   consistent with a peer broadcasting before its circuit reservation
   landed, or pubsubPeerDiscovery filtering listen addrs. The old
   probe/worker shape ("0 candidates ⇒ give up on this peer") turned
   that into permanent isolation. Fixed in both: probe synthesizes
   the bare seed (cohort shares one staging relay by construction);
   worker now polls the peerstore then synthesizes, bounded by the
   existing 5-attempt counter (`scheduleDiscoveredRetry`). This fix
   is independently correct for the JS-relay gate too (same race
   masked by slower JS handshake timing).
3. **Remaining blocker: js-libp2p circuit dial cannot negotiate
   `/libp2p/circuit/relay/0.2.0/hop` against the go daemon**, while
   connections to the relay itself succeed (conns show the relay,
   `limited=false`) and reservations succeed (S1 gate: 2000). The
   identical probe code meshes through the JS staging relay
   (`s2-probe-2026-12-15190352`, MESHED both arms). Suspects for the
   next investigator, in order: (a) go daemon identify protocol list
   vs js-libp2p 3.5.6 circuit-relay transport expectations (check
   `hop` protocol advertised by `EnableRelayService` in go-libp2p
   v0.52 vs the js transport's `CircuitRelayTransport` protocol
   match — maybe it requires the v1 `stop`/`hop` pair or a specific
   relay protocol version string); (b) reservation-gated hop:
   js dialler needs its OWN reservation confirmed before hop streams
   are accepted — verify with a probe variant that waits for
   `self:circuit-relay:reservation` before dialling discovered peers;
   (c) yamux/stream limits on the go side (`MaxCircuits: 64` is set;
   check `LimitNOFILE`/stream open failures in daemon logs — add
   daemon-side hop-request logging first).

## Anti-thrash

2 fix-retest cycles spent on the dial leg (synthesize-seed → bounded
retry); both recorded above. Per runbook cap: STOP here, do not re-run
the 60-peer go gate. Next Lane-0 slice: daemon-side hop logging +
identify dump (`ipfs`-style protocol list) from a js peer, then the
smallest fix. The JS-relay S2 path remains the gate reference
(`s2-pubsub12-015`: mesh forms, joins 9/12 noise-EOF — separate bug).
