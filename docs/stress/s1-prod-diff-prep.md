# S1 staging→prod diff PREP v2 (prepared-unapplied, human-directed 2026-12-15)

**Status: NOT APPLIED. Prod `kubo.nix` / skyloft untouched.** This is the
exact diff a human approves before any prod relay change. Staging evidence:
`scripts/stress/relay-daemon/` (go-libp2p **v0.52.0**, pinned in `go.mod`
— includes the `System.ConnsInbound` reservation-leak fix lineage,
go-libp2p#3564; do not downgrade) vs the S0 harness on hyrulecastle —
**S1 gate MET 2026-12-15 17:08 CET (#29953769)**: `s1-churn2000-001` true
2000-concurrent reservations, zero NO_RESOURCES, FD peak 2008/65535
(3.1%), CPU 29.9%, RSS 144MiB, clean drain to idle (0 conns/FD 8).
`docs/stress/s1-prod-diff-prep.md` v1 (AutoTLS option, port 4001 collision,
MaxInt32 caps, ephemeral identity) is **superseded by v2 (this file)** per
human directive 2026-12-15 ~19:15 CET.

## Prod changes awaiting approval (NOT in this commit)

### 1. Ports: no collision with Kubo (Kubo keeps tcp/4001, tcp/4002, udp/4001)

| Transport | Daemon listen | Exposure | Role |
|---|---|---|---|
| WebTransport + WebRTC-Direct | `udp/4101` (v4+v6) | **public** (firewall `allowedUDPPorts += [4101]`) | **Primary** browser transports — self-signed `/certhash/` pins, zero CA/DNS dependency |
| WS | `127.0.0.1:4102` | **loopback only** | Behind Caddy (below); never public plain `/ws` (HTTPS pages on Cloudflare Pages block `ws://` as mixed content) |
| WSS | Caddy `:443` → `127.0.0.1:4102` | public TCP 443 | Fallback for strict UDP-blocking networks only |

**OCI / skyloft port audit (read-only, 2026-12-15 ~20:10 CET, human OCI console + host probe):**
skyloft (`OracleArmVM-Jonnas`, Spain Central/Madrid) has public IPv6 enabled;
OCI VCN already allows `::/0` all protocols plus `0.0.0.0/0` TCP 80/443 (UDP
4101 **finalized by the human 2026-12-15 ~21:10 CET** — `UDP 4101` `0.0.0.0/0` stateful, persisted, described `tank2tank go-libp2p relay WT/WebRTC-Direct`; TCP 80+443 open on IPv4/IPv6; port 4102 intentionally NOT opened in OCI (loopback-only behind TLS, by design). Host-side: **nothing listens on TCP 80 or
443 today** (`ss -tlnp` clean; probes to 143.47.53.175:80/:443 and the IPv6
addr refuse/timeout) and **no nginx/caddy/nextcloud service is active**
(`caddy`/`nginx`: not-found/inactive; the `services.caddy` block in
`openhands.nix` is module code that this host does not import
enabled — its :9443 vhost is dormant). The OCI "TCP 80 (NextCloud)" ingress
rule is **stale**: this flake's Nextcloud module
(`modules/services/hosting/nextcloud [N]/nextcloud.nix`) is **not imported by
skyloft's configuration.nix**, and even if imported it binds nginx on port
**85**, not 80/443. **Conclusion: no 80/443 collision to share around — Caddy
can bind 443 directly** (and 80 for ACME challenges / the shortlived-IP-cert
variant) with no vhost-squatting conflict. If Nextcloud is ever enabled on
skyloft later, it must use its :85 vhost behind this same Caddy (add a
vhost + `reverse_proxy` — do not bind nginx to 80). Kubo note: OCI has **no
IPv4 ingress for 4001/4002** (IPv6-only via `::/0`), which is why Kubo IPv4
dialbacks fail and IPv4 clients rely on Tailscale Serve `:8453` WSS — the
relay daemon therefore locks **udp/4101 on BOTH IPv4 and IPv6** (OCI
UDP 4101 ingress FINALIZED by human, see above) + **`127.0.0.1:4102` loopback
behind Caddy TLS for WSS — 4102 deliberately has NO OCI ingress rule**.

- ⚠️ **Known gap to close before prod:** the staging daemon currently
  mounts only TCP+WS transports (`main.go`: "DefaultTransports' QUIC/
  WebTransport/WebRTC need extra listeners + certhash handling the S1
  gate does not measure"). Prod requires adding `webtransport.New` +
  `webrtc.NewTransport` (pion) listeners on udp/4101 and re-running the
  S1 gate against WT/WSS dial shapes. Tracked as prod-diff TODO #1.

### 2. TLS: NO `libp2p.direct` AutoTLS dependency

- **Decision: drop AutoTLS.** `libp2p.direct` / p2p-forge has no committed
  operator and went NXDOMAIN (p2p-forge#97; live check 2026-12-15:
  `_dnsaddr.libp2p.direct` TXT → status 3 NXDOMAIN; apex TXT is a
  leftover SPF record only). Kubo's own `AutoTLS.Enabled=true` on skyloft
  inherits the same fragility for its `/tls/sni/*.libp2p.direct/ws`
  listeners — out of scope here, flagged for a separate Kubo cleanup.
- **Primary path needs no CA at all:** WebTransport/WebRTC-Direct on
  udp/4101 use `/certhash/`-pinned self-signed certs (multiaddr carries
  the hashes; browsers accept via WebTransport API) — no DNS, no CA.
- **WSS fallback via declarative NixOS Caddy** (module exists in this
  flake — `openhands.nix` `services.caddy` internal-TLS :9443 vhost, but
  **not enabled on skyloft today**: `nix eval …services.caddy.enable` =
  `false`, no unit installed. Prod unit must set `enable = true`.)
  **Version (verified 2026-12-15):** skyloft's flake evaluates
  `pkgs.caddy.version = 2.11.7` (store latest 2.11.9, 2026-11-05; bump
  opportunistically, not required). Caddy `v2.11.7`'s ACME issuer
  supports `profile` + `disable_tlsalpn_challenge` (verified in
  `modules/caddytls/acmeissuer.go@v2.11.7`); Let's Encrypt's
  `shortlived` profile (6-day IP certs) is GA per LE docs/profiles.
  Spec:

  ```nix
  # LOCKED DECISION (human, 2026-12-15 ~23:35 CET): Let's Encrypt
  # `shortlived` IP-address certs — GA, 6-day certs, $0, no domain/DNS
  # dependency at all. Caddy binds :443 (WSS) + :80 (HTTP-01 challenge).
  services.caddy = {
    enable = true;
    globalConfig = ''
      acme_dns 1.1.1.1   # (only if a DNS-01 name is ever added; HTTP-01 is default here)
    '';
    virtualHosts."143.47.53.175" = {
      extraConfig = ''
        tls {
          issuer acme {
            profile shortlived
            disable_tlsalpn_challenge
          }
        }
        reverse_proxy 127.0.0.1:4102
      '';
    };
    # IPv6: add a second vhost keyed by 2603:c027:8700:c37e:0:531d:cd87:4b3f
    # with the same issuer block (disable_tlsalpn_challenge avoids Caddy's
    # IPv6 TLS-ALPN quirk; HTTP-01 on :80 issues cleanly on both families).
  };
  ```

  Caddy terminates TLS on 443, proxies WS upgrades to the daemon's
  loopback :4102; certs rotate automatically (~6 days).

  **Empty-SNI / per-IP cert selection (browsers omit SNI on literal-IP
  `wss://` URLs, RFC 6066):** Caddy selects the serving cert by SNI name
  first, then falls back to the *default* certificate for the listen
  address. With one vhost per literal IP as spec'd above
  (`143.47.53.175` and the IPv6 literal as separate site blocks, each
  with its own `shortlived` issuer block → per-IP cert), an empty-SNI
  ClientHello arriving on :443 is served that address's site — i.e. the
  cert whose SAN is the IP the client dialed, which is exactly what
  browsers validate for `wss://<IP>/`. Belt-and-braces (do BOTH in prod):
  (1) set the global `default_sni 143.47.53.175` so any empty-SNI hello
  that matches no site still presents the IPv4 IP cert instead of
  Caddy's internal placeholder; (2) keep the per-IP site blocks so
  SNI-bearing and IP-literal connects each land on the right cert.
  Verify post-deploy with `openssl s_client -connect 143.47.53.175:443
  -noservername` (expect the LE shortlived IP cert, CN/SAN = the IP)
  and the same against `[2603:…]:443` (IPv6 cert). NoClientAuth /
  `on_demand` not needed; HTTP-01 on :80 must stay reachable for renewals.

  **Client check
  (verified in installed sources 2026-12-15):** upstream
  `@libp2p/websockets` dial/listen filter admits
  `/ip4/<IP>/tcp/443/tls/ws` and `/ip6/<IP>/tcp/443/tls/ws` natively
  (`WebSocketsSecure` matcher includes the `/tls/ws` branch over
  `_IP_OR_DOMAIN|TCP|…`; no DNS requirement), and tank2tank's
  `isBrowserDialableBootstrapAddr` admits both IP forms (only
  `/ip4/…/webtransport/` is dropped). Lane 0 to add a unit pin for both
  IP forms. A DNS-name variant remains possible later but is NOT the
  prod default.

### 3. Identity: persistent PeerID under StateDirectory

- Daemon gains `STRESS_RELAY_IDENTITY=/var/lib/tank2tank-relay/identity.key`
  (generate Ed25519 on first boot if absent; `0600`, owned by the service
  user). systemd unit: `StateDirectory=tank2tank-relay`, `DynamicUser` off
  (fixed user/group), `LimitNOFILE=65535` (soft+hard — note Kubo's own
  unit lesson: soft was 1024).
- `libp2p.Identity(privKey)` option; PeerID then stable across restarts →
  the multiaddr baked into the three bootstrap sources never changes on
  daemon restart. (Staging daemon today: ephemeral key per boot — prod
  MUST wire the file; tracked as prod-diff TODO #2.)

### 4. Concrete prod caps (replace staging MaxInt32)

Env/defaults for the prod unit (staging keep MaxInt32 — loopback shares
one IP; every other environment must set these):

```ini
STRESS_MAX_RESERVATIONS=2500
STRESS_MAX_RES_PER_IP=128        # carrier-NAT egress sharing headroom
STRESS_MAX_RES_PER_ASN=512
STRESS_MAX_RES_PER_PEER=4        # (daemon default, keep)
STRESS_CONN_LOW=2000
STRESS_CONN_HIGH=4500
# ResourceMgr (baked defaults in daemon, keep):
#   System:     ConnsInbound 8192, Conns 16384, FD 32768, Memory 4GiB
#   Transient:  ConnsInbound 4096, Conns 8192,  FD 16384, Memory 2GiB
LimitNOFILE=65535
```

Rationale: per-IP 128 absorbs CGNAT/university egress clusters without
letting one source squat the table; per-ASN 512 bounds a single network's
share; total 2500 leaves headroom over the proven 2000 gate while FD/CPU
stay in the measured envelope (FD 3.1% at 2000).

### 5. Client bootstrap (after daemon live + gate re-run on WT/WSS)

Add daemon multiaddrs to the three mirrored sources (`DEFAULT_BOOTSTRAP`,
`public/bootstrap.json`, `docs/deploy/bootstrap.json`) **after skyloft
Kubo**, transports in browser-dial order:

```
/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/…/p2p/<RELAY_ID>   (primary)
/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/…/p2p/<RELAY_ID>
/dns4/<relay-host>/tcp/443/wss/p2p/<RELAY_ID>                                  (UDP-blocked fallback; or /ip4/143.47.53.175/tcp/443/wss/… with shortlived cert)
```

(`<RELAY_ID>` + certhashes come from the daemon's first-boot `RELAY_READY`
line — only valid once identity is persistent per §3.) Kubo stays
source-of-truth + first bootstrap; its own relay service stays as fallback.

### 6. Firewall delta (only additions; Kubo's rules untouched)

```nix
networking.firewall.allowedUDPPorts = [ 4001 4101 ];  # +4101 WT/WebRTC-Direct
networking.firewall.allowedTCPPorts = [ 8181 4001 4002 443 ];  # +443 Caddy WSS
# NOTE: daemon WS :4102 is loopback-only — no firewall rule.
```

## Files

| File | Change |
|---|---|
| `flake.nix` | `go` added to devShell (applied — dev-only) |
| `scripts/stress/relay-daemon/{main.go,go.mod,go.sum}` | the daemon (go.mod pins go-libp2p **v0.52.0**) |
| `docs/stress/*`, `docs/cdn.md`, `public/_headers`, `.github/workflows/cdn-deploy.yml` | evidence + CDN prep |
| *(prod, unapplied)* NixOS unit for daemon + Caddy vhost | specs in §§1–4 above |

## Prod-diff TODOs before this can be applied

1. Daemon: add WebTransport + WebRTC-Direct transports on udp/4101; re-run S1 gate (WT + WSS shapes).
2. Daemon: persistent identity file (`STRESS_RELAY_IDENTITY`) wiring.
3. Human decisions: DNS name vs shortlived IP cert for Caddy; final `MaxReservations` sizing; WSS host name for bootstrap sources.
4. QA green on `main` + S2 gate pass (branch discipline: no prod merge before both).

## Rollback

Remove the daemon multiaddrs from the three bootstrap sources and stop
the unit; Kubo reservations resume. No client state to migrate. Caddy
vhost removal is independent (Kubo/OpenHands vhosts unaffected).
