# DEPLOY_TONIGHT.md — solo handoff (no agents needed after midnight)

> **SUPERSEDED 2026-12-16:** Step 1's Go relay daemon was retired the same
> day — skyloft Kubo's own relay service is tuned instead (kubo.nix:
> MaxReservations 3000, ConnMgr 2000/4500, udp/4101 listens, Caddy :443 →
> Kubo WS). Bootstrap entries 4–9 carry the Kubo PeerID/certhashes. The
> steps below are kept for history/rollback reference only.

Written 2026-12-16 ~00:20 CET at ship-freeze. Everything below is
copy-pasteable. **Prod `skyloft`/`kubo.nix` was NOT touched by the agents
beyond the one already-live change** (`Internal.Libp2pForceReachability`,
the `/hop` fix, generation 1070). The relay/Caddy steps below are yours
to apply when QA is green — until then, Cloudflare Pages + existing Kubo
is the safe launch shape (see "Tonight's ceiling" at the bottom).

Canonical URLs (use EXACTLY these):
- Cloudflare Pages origin: `https://tank2tank-pc5.pages.dev` (note `-pc5`)
- Kubo gateway (fallback origin): `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/`
- Live dashboard/bootstrap: `https://skyloft.tailb6874b.ts.net:8451/`

---

## Step 0 — Flip Cloudflare on (only when QA says PASS)

1. Confirm the latest QA verdict on the exact `main` SHA you will deploy
   (`docs/QA_REPORT.md` verdict line + `tank2tank/qa_state` store).
2. GitHub repo → Settings → Variables → add `CLOUDFLARE_PAGES_ENABLED=true`
   (secrets `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` already exist).
3. Push any commit to `main` (or Actions → `cdn-deploy.yml` → Run workflow).
   The workflow builds `dist/` and deploys to the `tank2tank` Pages project.
4. Verify headers (expect: `/bootstrap.json` short TTL, hashed assets immutable):
   ```bash
   curl -sI https://tank2tank-pc5.pages.dev/bootstrap.json | grep -i cache-control
   # → public, max-age=45, must-revalidate
   A=$(curl -s https://tank2tank-pc5.pages.dev/ | grep -oE '/assets/[^"]+\.js' | head -1)
   curl -sI "https://tank2tank-pc5.pages.dev$A" | grep -i cache-control
   # → public, max-age=31536000, immutable
   ```

## Step 1 — Add the Go relay + Caddy to skyloft (NixOS diff, unapplied until you run it)

In `/home/yeshey/.setup`, add a module (e.g.
`modules/services/hosting/tank2tank-relay [N]/relay.nix`, stage with
`git add -N` first — flake ignores untracked files), import it from the
skyloft host config next to `kubo`, with:

```nix
{ pkgs, ... }:
let
  relayPkg = pkgs.buildGoModule {
    pname = "tank2tank-relay";
    version = "0.1.0";
    src = /home/yeshey/Documents/tank2tank/scripts/stress/relay-daemon;
    vendorHash = null; # set after first build: nix build will print the correct hash
  };
in
{
  systemd.services.tank2tank-relay = {
    description = "Tank2Tank dedicated go-libp2p Circuit Relay v2 daemon";
    wantedBy = [ "multi-user.target" ];
    after = [ "network-online.target" ];
    wants = [ "network-online.target" ];
    serviceConfig = {
      ExecStart = "${relayPkg}/bin/stress-relay";
      User = "tank2tank-relay";
      Group = "tank2tank-relay";
      StateDirectory = "tank2tank-relay";
      Restart = "always";
      RestartSec = "3s";
      LimitNOFILE = 65535;
      Environment = [
        "STRESS_RELAY_LISTEN=/ip4/127.0.0.1/tcp/4102/ws"
        "STRESS_RELAY_UDP_PORT=4101"
        "STRESS_RELAY_IDENTITY=/var/lib/tank2tank-relay/identity.key"
        "STRESS_MAX_RESERVATIONS=3000"
        "STRESS_MAX_RES_PER_IP=128"
        "STRESS_MAX_RES_PER_ASN=512"
        "STRESS_CONN_LOW=2000"
        "STRESS_CONN_HIGH=4500"
      ];
    };
  };
  users.users.tank2tank-relay = { isSystemUser = true; group = "tank2tank-relay"; };
  users.groups.tank2tank-relay = { };

  services.caddy = {
    enable = true;   # NOTE: off today; openhands.nix block is dormant — enabling is safe
    globalConfig = ''
      default_sni 143.47.53.175
    '';
    virtualHosts."143.47.53.175" = {
      extraConfig = ''
        bind 143.47.53.175
        tls {
          issuer acme {
            profile shortlived
            disable_tlsalpn_challenge
          }
        }
        reverse_proxy 127.0.0.1:4102
      '';
    };
    virtualHosts."[2603:c027:8700:c37e:0:531d:cd87:4b3f]" = {
      extraConfig = ''
        bind 2603:c027:8700:c37e:0:531d:cd87:4b3f
        tls {
          issuer acme {
            profile shortlived
            disable_tlsalpn_challenge
          }
        }
        reverse_proxy 127.0.0.1:4102
      '';
    };
  };

  networking.firewall = {
    allowedUDPPorts = [ 4001 4101 ];          # 4101 = relay WT/WebRTC-Direct
    allowedTCPPorts = [ 8181 4001 4002 80 443 ];  # 80/443 = Caddy (ACME + WSS)
    # 4102 deliberately NOT opened — loopback behind Caddy only.
  };
}
```

Then: `cd /home/yeshey/.setup && git add -N <new module path> &&
sudo nixos-rebuild switch --flake .#skyloft`

Prereq already done by you: OCI UDP 4101 ingress open (both families),
TCP 80/443 open. Nothing listens on 80/443 today, so no collision.

## Step 2 — Read the relay's PeerID + certhash multiaddrs

```bash
journalctl -u tank2tank-relay -f      # look for RELAY_ADDR lines
```
or non-interactively after start (`-o cat` is required so journalctl
omits the timestamp prefix and `grep '^RELAY_ADDR '` matches):
```bash
journalctl -u tank2tank-relay -b --no-pager -o cat | grep '^RELAY_ADDR '
```
Copy the four forms for the PUBLIC IPs (ignore `127.0.0.1`, `10.*`,
`100.*` Tailscale, docker `172.*`):
- `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/…/p2p/<RELAY_ID>`
- `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/…/p2p/<RELAY_ID>`
- `/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/…/p2p/<RELAY_ID>`
- `/ip4/143.47.53.175/tcp/443/tls/ws/p2p/<RELAY_ID>` (+ IPv6 twin)

⚠️ Certhashes rotate on every daemon restart (PeerID does not). After
**every** relay restart/rebuild, re-read `RELAY_ADDR` and re-paste (Step 3),
or browsers keep dialing stale certhashes until `bootstrap.json` refreshes.

## Step 3 — Paste into the three bootstrap sources (order matters)

Insert the relay addrs **after the skyloft Kubo entries, before the
`/dnsaddr/` public bootstrappers**, in ALL THREE files (drift-guard tests
fail the build if they disagree):
1. `src/lib/netClient.ts` — `DEFAULT_BOOTSTRAP` array (~line 586)
2. `public/bootstrap.json` — `bootstrap[]`
3. `docs/deploy/bootstrap.json` — `bootstrap[]`

Then: `npm run build && ./scripts/pin.sh` (pins fresh CID on Kubo),
commit, push `main` → Cloudflare auto-deploys the new build (if enabled).

**Rollback (1 line):** delete the relay addrs from the same three files,
rebuild + pin + push — Kubo reservations resume; no client state to migrate.
(Or simply `sudo systemctl disable --now tank2tank-relay` + remove lines.)

## Step 4 — Smoke tests (run all four)

```bash
# 1) Cloudflare headers (after Step 0 deploy)
curl -sI https://tank2tank-pc5.pages.dev/bootstrap.json | grep -i cache-control

# 2) Caddy WSS certs — empty SNI must present the per-IP shortlived cert
echo | openssl s_client -connect 143.47.53.175:443 -noservername 2>/dev/null | grep -A2 'subject='
echo | openssl s_client -connect '[2603:c027:8700:c37e:0:531d:cd87:4b3f]:443' -noservername 2>/dev/null | grep -A2 'subject='
# expect SANs = 143.47.53.175 and the IPv6 literal respectively

# 3) Relay reservation smoke (from any machine with the repo):
#    open https://tank2tank-pc5.pages.dev/ → Start Game → joining screen
#    diagnostics should show the GO RELAY connected + reservation reserved.

# 4) Browser DevTools (the real proof):
#    - Joining screen: per-bootstrap rows show relay connected, hop=yes.
#    - After joining with a second player (second tab/device): HUD pill
#      shows `webrtc` among transports (direct browser↔browser), NOT only
#      webtransport/wss. Console: `[netClient] upgrade dial ->` lines then
#      no `webrtc upgrade dial failed` spam. See docs/stress/ for the
#      `connEvidence` fields (direct/limited/limitSecondsLeft) — a healthy
#      direct leg shows limited=false.
```

## Tonight's ceiling (honest numbers)

- **(a) Cloudflare Pages + existing Kubo:** files ≈ free (CDN egress).
  Players: Kubo relay caps at **128 reservations** (defaults!) — beyond
  that, joins still work (gossip mesh via Kubo) but direct-WebRTC upgrades
  stop landing and gameplay rides relayed gossipsub: expect **low
  hundreds of concurrent** before lag/relay CPU hurts (floodPublish is
  already `false` + mesh in the client, which helps; the 120-peer S2 runs
  measured 1.5 KB/s/client at the mesh level). Spatial sharding stays
  **OFF** tonight (flag-gated, 1,000-client gate unproven — correctly).
- **(b) After Step 1–3 (Go relay live):** reservations proven to **2,000
  concurrent** on staging at 144 MiB / 30% CPU, zero denials — ceiling
  becomes Kubo's gossipsub forwarding in the mesh (mediated by direct
  WebRTC upgrades once reservations exist) and skyloft CPU. Realistic
  tonight: **low thousands**, degrading gracefully (relay fallback), not
  hard-capped. The 1,000-client *validated* gate is still owed (S2 loop
  continues post-freeze; see docs/stress/).

## What is intentionally NOT done tonight
- Spatial sharding default-on · S3 dialer-gate relaxation · S4 greeters ·
  Kubo `MaxReservations` raise (prod kubo.nix untouched by design) ·
  S2 1,000-client valid gate. All specified in `docs/stress/` + MEMORY.md.
