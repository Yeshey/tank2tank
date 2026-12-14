// BUG-16: remove the persisted preview-port probe after the run so the
// next run probes a fresh OS-assigned port (a stale file would pin
// every future run to a port another worktree's run may now hold).
// Runs after all workers finish, so deleting here cannot split the
// config evaluations of this run (they already agreed via the file).
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export default function globalTeardown() {
  const portFile = join(process.cwd(), '.e2e-preview-port');
  if (existsSync(portFile)) unlinkSync(portFile);
}
