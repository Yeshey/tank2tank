# Tank2Tank — skyloft host snippet (for the human to apply in /home/yeshey/.setup)
# ---------------------------------------------------------------------------
# Makes skyloft's Kubo relay ONLY the low-rate control (`tank2tank/ctrl/v1`)
# and peer-discovery (`_peer-discovery._p2p._pubsub`) topics between browsers.
# Gameplay (`tank2tank/v1` and spatial shards `tank2tank/v1/s/*`) is NOT
# subscribed on Kubo, so 20 Hz gameplay traffic stays strictly browser-to-browser
# over direct WebRTC while skyloft stays zero-overload.
#
# REQUIRES a checkout of this repo at /var/lib/tank2tank (clone it there and
# keep it updated: `git -C /var/lib/tank2tank pull`). `raw.githubusercontent`
# fetch is NOT used — the supervisor script runs from the local checkout.
#
# This is the ONLY skyloft-side runtime addition the game needs: two idle
# `ipfs pubsub sub` RPC streams supervised by systemd (auto-restart). No new
# ports, no new server process beyond the repo script, zero-overload kept.
#
# Apply, then: sudo nixos-rebuild switch
# Verify: ipfs --api /ip4/127.0.0.1/tcp/5001 pubsub ls
#         -> contains "tank2tank/ctrl/v1" and "_peer-discovery._p2p._pubsub"
#            (and NOT "tank2tank/v1").
{ config, pkgs, ... }:
{
  systemd.services.tank2tank-pubsub-forward = {
    description = "Tank2Tank: keep Kubo subscribed to game gossipsub topics (relay between browsers)";
    after = [ "ipfs.service" ];
    requires = [ "ipfs.service" ]; # existing Kubo unit on skyloft (verified 2026-12-13)
    wantedBy = [ "multi-user.target" ];
    serviceConfig = {
      Type = "simple";
      # /var/lib/tank2tank = checkout of github.com/Yeshey/tank2tank (see header).
      ExecStart = "${pkgs.bash}/bin/bash /var/lib/tank2tank/scripts/kubo-pubsub-forward.sh";
      Restart = "always";
      RestartSec = 2;
      # MULTIADDR form required: `ipfs --api` rejects http:// URLs
      # ('failed to parse multiaddr "http://...": must begin with /').
      # QA BUG-9 @ 7eec1f3: the previous http:// value restart-looped the
      # unit subscribing to nothing whenever the human applied it.
      Environment = "IPFS_API=/dns4/127.0.0.1/tcp/5001";
    };
  };
}
