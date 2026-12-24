{
  description = "Tank2Tank — P2P infinite-maze 3D tank arena hosted over IPFS + libp2p";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    systems.url = "github:nix-systems/default";
  };

  outputs =
    { systems, nixpkgs, ... }:
    let
      eachSystem =
        f:
        nixpkgs.lib.genAttrs (import systems) (
          system:
          f (
            import nixpkgs {
              inherit system;
            }
          )
        );
    in
    {
      devShells = eachSystem (pkgs: {
        release = pkgs.mkShell {
          packages = with pkgs; [ nodejs_24 kubo jq ];
        };
        default = pkgs.mkShell {
          packages = with pkgs; [
            nodejs_24
            kubo
            git
            gh
            curl
            jq
            # S1 staging relay daemon (scripts/stress/relay-daemon/, go-libp2p
            # EnableRelayService) — declared here so `nix flake update` keeps
            # the toolchain current (runbook: Nix & Flakes First).
            go
          ];

          env = {
            PLAYWRIGHT_BROWSERS_PATH = "${pkgs.playwright-driver.browsers}";
            PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
            PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
          };

          shellHook = ''
            # Decouple Playwright from the nixpkgs-pinned browser revision
            # (QA BUG-7): point Playwright at whatever Chromium nixpkgs
            # currently ships, so `nix flake update` never breaks E2E.
            for c in ${pkgs.playwright-driver.browsers}/chromium-*/chrome-linux*/chrome; do
              [ -x "$c" ] && export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$c" && break
            done
            echo "tank2tank Nix devShell ready (node $(node -v), ipfs $(ipfs --version 2>/dev/null || echo unavailable), chromium=''${PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH:-unset})"
          '';
        };
      });
    };
}
