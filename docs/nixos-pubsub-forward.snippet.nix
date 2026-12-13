# Tank2Tank — skyloft host snippet (for the human to apply in /home/yeshey/.setup)
# ---------------------------------------------------------------------------
# Makes skyloft's Kubo relay the tank2tank/v1 gossipsub topic + pubsub peer
# discovery topic between browsers. Root cause of QA BUG-1 (8ab049d): Kubo
# only forwards topics it is itself subscribed to; nothing subscribed it, so
# browsers connected to Kubo but never meshed/discovered each other.
#
# This is the ONLY skyloft-side runtime addition the game needs: two idle
# `ipfs pubsub sub` RPC streams supervised by systemd (auto-restart). No new
# ports, no new server process beyond the repo script, zero-overload kept.
#
# Apply, then: sudo nixos-rebuild switch
# Verify: curl -X POST http://127.0.0.1:5001/api/v0/pubsub/ls
#         -> Strings contains "udGFuazJ0YW5rL3Yx" (tank2tank/v1, base64url)
#            and the _peer-discovery topic.
{ config, pkgs, ... }:
{
  systemd.services.tank2tank-pubsub-forward = {
    description = "Tank2Tank: keep Kubo subscribed to game gossipsub topics (relay between browsers)";
    after = [ "ipfs.service" ];
    requires = [ "ipfs.service" ]; # assumes the existing Kubo unit; adjust name if different
    wantedBy = [ "multi-user.target" ];
    serviceConfig = {
      Type = "simple";
      # Point these at a checkout of the repo (scripts/kubo-pubsub-forward.sh).
      ExecStart = "${pkgs.bash}/bin/bash /var/lib/tank2tank/scripts/kubo-pubsub-forward.sh";
      Restart = "always";
      RestartSec = 2;
      Environment = "IPFS_API=http://127.0.0.1:5001";
    };
  };
}
