# S1 staging→prod diff PREP (prepared-unapplied, L0 #29953768)

**Status: NOT APPLIED. Prod `kubo.nix` / skyloft untouched.** This is the
exact diff a human approves before any prod relay change (runbook
guardrail 1). Staging evidence: `scripts/stress/relay-daemon/` (go-libp2p
v0.52) vs the S0 harness on hyrulecastle — **S1 gate MET 2026-12-15
17:08 CET (#29953769)**: `s1-churn2000-001` true 2000-concurrent
reservations, zero NO_RESOURCES, FD peak 2008/65535 (3.1%), CPU 29.9%,
RSS 144MiB, clean drain to idle (0 conns/FD 8). The path there found the
daemon's ConnMgr lowWater=200 + ResourceMgr defaults (System
ConnsInbound 576) capping at 187 conns — both now tuned in the daemon
(env knobs below) and carried into this diff. `s1-ramp2000-005` (ramp,
15s hold) also 2000/2000.

## Files

| File | Change |
|---|---|
| `flake.nix` | `go` added to devShell (applied — dev-only) |
| `scripts/stress/relay-daemon/{main.go,go.mod,go.sum}` | the daemon (new) |
| `docs/stress/*`, `docs/cdn.md`, `public/_headers`, `.github/workflows/cdn-deploy.yml` | evidence + CDN prep (new) |

## Prod changes awaiting approval (NOT in this commit)

1. **NixOS service for the go relay daemon on skyloft** (direct exposure,
   no Tailscale Serve): systemd unit running the daemon binary with
   `STRESS_RELAY_LISTEN=/ip4/0.0.0.0/tcp/4001/ws` (+ WSS via AutoTLS or a
   clean TLS terminator — decision for the human), `LimitNOFILE=65535`,
   `STRESS_MAX_RESERVATIONS` sized to the gate, **real per-IP/ASN caps**
   (staging defaults are MaxInt32 because loopback shares one IP).
   Firewall: open the chosen listen port(s) only. **ConnMgr/ResourceMgr
   tunables (validated at the gate, do not ship the old defaults):**
   `STRESS_CONN_LOW=2000 STRESS_CONN_HIGH=4500`; ResourceMgr System
   ConnsInbound 8192 / Conns 16384 / FD 32768 / Memory 4GiB, Transient
   ConnsInbound 4096 / Conns 8192 / FD 16384 / Memory 2GiB (baked into
   the daemon as defaults via `PartialLimitConfig.Build`). The old
   lowWater=200 + v0.52 defaults plateaued every client shape at 187
   connections — that number is now a pinned regression in the run
   reports (`s1-ramp2000-001` → `s1-churn2000-001`).
2. **Client bootstrap**: add the daemon's multiaddr(s) to the three
   mirrored bootstrap sources (`DEFAULT_BOOTSTRAP`, `public/bootstrap.json`,
   `docs/deploy/bootstrap.json`) AFTER skyloft Kubo, keep Kubo as
   IPFS source-of-truth + first bootstrap. (Public-fleet entries stay.)
3. **Kubo stays** for pin/gateway/discovery; the daemon takes over
   reservations. Kubo's own relay service can stay as fallback.

## Rollback

Remove the daemon multiaddr from the three bootstrap sources; Kubo
reservations resume. No client state to migrate.
