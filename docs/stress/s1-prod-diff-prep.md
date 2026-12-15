# S1 staging→prod diff PREP (prepared-unapplied, L0 #29953768)

**Status: NOT APPLIED. Prod `kubo.nix` / skyloft untouched.** This is the
exact diff a human approves before any prod relay change (runbook
guardrail 1). Staging evidence: `scripts/stress/relay-daemon/` (go-libp2p
v0.52) vs the S0 harness on hyrulecastle — ramp200 VALID (187/200,
gen 64%), ramp2000 generator-bound (relay peak 187 conns, FD 195, CPU
5.4%: relay has ~10× headroom to the 2,000 gate; the generator is the
limit). 2,000-reservation gate NOT yet proven end-to-end (needs a
leaner/more-sharded generator) — do not approve prod on ramp200 alone.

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
   Firewall: open the chosen listen port(s) only.
2. **Client bootstrap**: add the daemon's multiaddr(s) to the three
   mirrored bootstrap sources (`DEFAULT_BOOTSTRAP`, `public/bootstrap.json`,
   `docs/deploy/bootstrap.json`) AFTER skyloft Kubo, keep Kubo as
   IPFS source-of-truth + first bootstrap. (Public-fleet entries stay.)
3. **Kubo stays** for pin/gateway/discovery; the daemon takes over
   reservations. Kubo's own relay service can stay as fallback.

## Rollback

Remove the daemon multiaddr from the three bootstrap sources; Kubo
reservations resume. No client state to migrate.
