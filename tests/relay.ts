import { spawn, type ChildProcess } from 'node:child_process';

export interface TestRelay {
  addr: string;
  stop: () => Promise<void>;
}

/**
 * Start the local js-libp2p circuit-relay used by the P2P/smoke E2E tests.
 * BUG-16: defaults to port 0 — the OS assigns a free port and the relay
 * prints its bound multiaddr, so concurrent worktree agents on one host
 * never collide on the old fixed 14001/14002/14003. An explicit port is
 * still accepted (the printed addr always reflects the bound port).
 */
export async function startTestRelay(port = 0): Promise<TestRelay> {
  const proc: ChildProcess = spawn('node', ['scripts/test-relay.mjs', String(port)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  proc.stderr?.on('data', (d) => (stderr += String(d)));
  const addr = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`test relay did not start. stderr:\n${stderr}`)),
      30_000,
    );
    proc.stdout?.on('data', (d: Buffer) => {
      const m = String(d).match(/RELAY_READY\s+(\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) =>
      reject(new Error(`test relay exited early (${code}). stderr:\n${stderr}`)),
    );
  });
  return {
    addr,
    stop: async () => {
      if (proc.killed) return;
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 400));
      if (!proc.killed) proc.kill('SIGKILL');
    },
  };
}

export const bootstrapQuery = (addr: string) => `?bootstrap=${encodeURIComponent(addr)}`;
