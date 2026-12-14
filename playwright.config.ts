import { createServer } from 'node:net';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

// BUG-16: fixed preview port 4173 collided across concurrent worktree
// agents on the shared host (their preview held 4173 → this run failed
// or, worse, silently tested another worktree's dist). Pick a free port
// at config load; TANK2TANK_E2E_PORT overrides for a pinned run.
//
// IMPORTANT (verified by probe-logging both processes): Playwright
// evaluates this config in the main process AND in each worker. Two
// independent free-port probes therefore DISAGREE (webServer serves
// probed-A, tests navigate to probed-B → ERR_CONNECTION_REFUSED). So:
// probe once, persist to `.e2e-preview-port` anchored at process.cwd()
// (same in every evaluation), and let `globalTeardown` delete it so the
// next run probes fresh. Do NOT delete it in globalSetup — that runs
// before workers evaluate the config and reintroduces the mismatch.
//
// NOTE: the free-port probe has a tiny TOCTOU window (another process
// could grab the port between probe and vite bind) — acceptable here
// because `reuseExistingServer: false` + the url health-check fails
// fast if the wrong server answers, and `--strictPort` makes vite exit
// instead of silently hopping ports.
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

const portFile = join(process.cwd(), '.e2e-preview-port');
const envPort = Number(process.env.TANK2TANK_E2E_PORT ?? 0);
let previewPort: number;
if (envPort > 0) {
  previewPort = envPort;
} else if (existsSync(portFile)) {
  previewPort = Number(readFileSync(portFile, 'utf8').trim()) || (await freePort());
} else {
  previewPort = await freePort();
  writeFileSync(portFile, String(previewPort));
}
const previewOrigin = `http://127.0.0.1:${previewPort}`;

export default defineConfig({
  testDir: './tests',
  timeout: 120_000,
  workers: 1,
  reporter: 'line',
  globalTeardown: './tests/e2e-global-teardown.mjs',
  use: {
    baseURL: previewOrigin,
    viewport: { width: 1280, height: 800 },
    // Decoupled from nixpkgs' Chromium revision (QA BUG-7): flake.nix
    // exports PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH at shell entry.
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : undefined,
  },
  webServer: {
    // --strictPort: fail fast if the probed port was taken, never hop.
    command: `npm run preview -- --host 127.0.0.1 --port ${previewPort} --strictPort`,
    url: `${previewOrigin}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
