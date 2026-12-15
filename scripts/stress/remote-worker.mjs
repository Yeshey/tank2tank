// Lane-0 #29953788 (S2 two-host generator): remote-shard driver.
// Run ON the remote host (skyloft) via ssh stdin. Reads its config
// from STRESS_REMOTE_CFG env (JSON: {tag, repo, nodeBin, pidFile,
// shards:[{id, cfg}]}), spawns N worker shards locally (vite-node
// worker.ts), relays every stdout JSON line back prefixed
// `REMOTE_LINE {"shard":<id>,"line":"<raw worker json>"}` and emits
// `REMOTE_DONE` when all shards exit. The parent (run.ts --two-host)
// kills this driver by pidfile (kill -TERM -<pgid> then -KILL) because
// an ssh channel close does not reliably SIGHUP the remote process;
// the driver kills its own shard groups on SIGTERM/SIGINT.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const cfg = JSON.parse(process.env.STRESS_REMOTE_CFG ?? '{}');
const tag = cfg.tag ?? 'remote';
const repo = cfg.repo;
const nodeBin = cfg.nodeBin;
const shards = Array.isArray(cfg.shards) ? cfg.shards : [];
const pidFile = cfg.pidFile ?? '';
const children = new Set();
function killAll() {
  for (const c of children) {
    try { if (c.pid) process.kill(-c.pid, 'SIGKILL'); else c.kill('SIGKILL'); } catch { /* gone */ }
  }
  children.clear();
}
process.on('SIGTERM', () => { killAll(); process.exit(143); });
process.on('SIGINT', () => { killAll(); process.exit(130); });
if (pidFile) { try { writeFileSync(pidFile, String(process.pid)); } catch { /* best effort */ } }
const send = (m) => process.stdout.write(`REMOTE_LINE ${JSON.stringify({ shard: m.shard, line: m.line })}\n`);
let done = 0;
if (shards.length === 0) { console.log('REMOTE_DONE'); process.exit(0); }
for (const s of shards) {
  const child = spawn(nodeBin, ['node_modules/vite-node/dist/cli.mjs', 'scripts/stress/worker.ts'], {
    cwd: repo, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
    env: { ...process.env, STRESS_WORKER_JSON: JSON.stringify(s.cfg) },
  });
  children.add(child);
  child.stderr?.on('data', (c) => process.stderr.write(`[${tag}-${s.id}] ${c}`));
  let buf = '';
  child.stdout?.on('data', (chunk) => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx); buf = buf.slice(idx + 1);
      if (!line.trim()) continue;
      send({ shard: s.id, line });
    }
  });
  child.on('exit', () => {
    children.delete(child);
    if (buf.trim()) send({ shard: s.id, line: buf.trim() });
    done++;
    if (done >= shards.length) console.log('REMOTE_DONE');
  });
  child.on('error', (e) => process.stderr.write(`[${tag}-${s.id}] spawn error ${e?.message ?? e}\n`));
}
