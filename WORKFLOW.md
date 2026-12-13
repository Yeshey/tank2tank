# Tank2Tank — Agent Workflow Playbook

This playbook is agent-owned and may be improved across sprint iterations.

## Per-Iteration Checklist
1. **Orient (2 min):**
   - Read `/home/yeshey/.t3/workflow-steering/tank2tank-human-directive.md` (if it exists), `MEMORY.md`, `ROADMAP.md`, and `docs/QA_REPORT.md` (if it exists).
   - Check `git log -n 10 --oneline` and Kubo status (`ipfs id` or `curl -s -X POST http://127.0.0.1:5001/api/v0/id`).
2. **Pick ONE high-impact vertical slice:**
   - Prioritize fixing any blocking QA/connectivity/build bug first.
   - Otherwise pick the highest-priority unchecked item in `ROADMAP.md` that can be completed, tested, and verified end-to-end in this iteration.
3. **Research upstream before coding:**
   - Check maintained upstream docs/releases for `helia`, `libp2p` / `rust-libp2p`, Kubo browser transports, `@react-three/*`, etc. Do not invent brittle shims when a maintained upstream package exists.
4. **Implement cleanly:**
   - Keep code modular, typed, and well-tested.
   - Update `flake.nix` / `flake.lock` if new build/test toolchains (e.g. Rust WASM) are added.
5. **Verify before committing:**
   - Run `npm run build` and `npm run lint` (and unit/E2E tests once added).
   - When changing visuals or P2P networking, run a real headless browser verification (and save a screenshot under `docs/screenshots/latest.png` or report dir) to confirm zero console errors and real peer/IPFS connectivity.
   - Clean up any temporary servers or `/tmp` scratch files.
6. **Document & Commit:**
   - Update `ROADMAP.md` checkboxes (only for verified items) and append a concise entry to `MEMORY.md`.
   - Stage and commit your work cleanly on your branch. Do NOT push directly if running inside the serialized workflow — the outer workflow runs deterministic checks and pushes to `origin/main` cleanly.
