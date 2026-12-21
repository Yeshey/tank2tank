import { expect, test } from '@playwright/test';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';

// Player-vs-player collision (2026-12-16): two browsers join via a local
// circuit relay, drive toward each other, and must (a) physically stop /
// separate instead of ghosting through, and (b) exchange victim-
// authoritative `ram` damage claims on hard contacts.
//
// Driving is closed-loop on the exposed pose probe: read own pose +
// the remote tank's rendered position from the other page's world via
// the remote-count roster, then steer with WASD pulses. Spawn-near
// places the joiner next to the anchor, so the pair starts close;
// a short head-on approach at speed should produce contact.

let relay: TestRelay | null = null;
test.beforeAll(async () => { relay = await startTestRelay(0); });
test.afterAll(async () => { await relay?.stop(); });

async function join(page: import('@playwright/test').Page, name: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  return errors;
}

const poseOf = async (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null };
    return w.__tank2tankPlayerPose?.() ?? null;
  });

const hpOf = async (page: import('@playwright/test').Page): Promise<number | null> => {
  const txt = await page.getByTestId('hp-value').innerText().catch(() => '');
  const n = Number(txt);
  return Number.isFinite(n) ? n : null;
};

test('two players collide: separation holds and ram damage lands', async ({ browser }) => {
  test.setTimeout(420_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  try {
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const errorsA = await join(pageA, 'RamA');
    const errorsB = await join(pageB, 'RamB');

    const poll = async (label: string, ms: number, ok: () => Promise<boolean>) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        try { if (await ok()) return; } catch { /* mid-nav */ }
        await new Promise((r) => setTimeout(r, 1500));
      }
      throw new Error(`${label} timed out`);
    };

    await poll('both online', 120_000, async () => {
      const [ta, tb] = await Promise.all([
        pageA.getByTestId('p2p-status').innerText(),
        pageB.getByTestId('p2p-status').innerText(),
      ]);
      return ta.startsWith('online') && tb.startsWith('online');
    });
    await poll('mutual remote-count=1', 120_000, async () => {
      const [ra, rb] = await Promise.all([
        pageA.getByTestId('remote-count').innerText(),
        pageB.getByTestId('remote-count').innerText(),
      ]);
      return ra.trim() === '1' && rb.trim() === '1';
    });

    // Record starting HP on both (victim-authoritative drops are the proof).
    const hpA0 = (await hpOf(pageA)) ?? 100;
    const hpB0 = (await hpOf(pageB)) ?? 100;

    // Stage inside the guaranteed wall-free east avenue (`isSpawnClear`:
    // x in (-4, 26), z in (-1, 7) in maze.ts) so the approach has zero
    // maze walls between A and B, clear of the dummy at (18, 3). Keeping B
    // stationary eliminates two-sided network-latency overlap in cross-
    // browser pose reads so `minGap` measures true Rapier separation.
    const teleport = async (page: import('@playwright/test').Page, x: number, z: number) => {
      for (let i = 0; i < 12; i++) {
        await page.evaluate(([tx, tz]) => {
          const w = window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => unknown };
          w.__tank2tankTeleport?.(tx, 0.5, tz);
        }, [x, z] as const).catch(() => undefined);
        await page.waitForTimeout(500);
        const p = await poseOf(page).catch(() => null);
        if (p && Math.hypot(p.x - x, p.z - z) < 5) return;
      }
      throw new Error(`teleport ${x},${z} never landed`);
    };
    // Stage along the actual spawn heading. Timed steering pulses can
    // overshoot by a full turn when two software-rendered tabs share a CPU.
    // Leave the entire approach, collision and damage exchange to the game.
    let sawRam = false;
    let minGap = Infinity;
    for (let attempt = 0; attempt < 3 && !sawRam; attempt++) {
      const yaw = (await poseOf(pageA))!.hullYaw;
      const dx = Math.sin(yaw) * 3.3, dz = Math.cos(yaw) * 3.3;
      await teleport(pageA, 10 - dx, 3 - dz);
      await teleport(pageB, 10 + dx, 3 + dz);
      await pageA.waitForTimeout(2500); // settle and publish both poses
      await pageA.keyboard.down('w');
      const start = Date.now();
      try {
        while (Date.now() - start < 7000 && !sawRam) {
          const [pa, pb, hb] = await Promise.all([poseOf(pageA), poseOf(pageB), hpOf(pageB)]);
          if (pa && pb) minGap = Math.min(minGap, Math.hypot(pa.x - pb.x, pa.z - pb.z));
          if (hb !== null && hb < hpB0) sawRam = true;
          await pageA.waitForTimeout(180);
        }
      } finally { await pageA.keyboard.up('w'); }
      console.log('ram approach', {attempt, minGap, hpA0, hpB0, hpB: await hpOf(pageB)});
    }

    // Separation proof: tanks never fully overlap — min observed centre
    // distance stays above ~1u (ghosting would take it to ~0).
    expect(Number.isFinite(minGap)).toBe(true);
    expect(minGap, `min centre gap ${minGap}`).toBeGreaterThan(0.8);
    // Damage proof: at least one side took ram damage (or died from it).
    expect(sawRam, 'stationary victim did not receive a ram claim').toBe(true);
    expect(errorsA.filter((e) => !e.includes('favicon'))).toEqual([]);
    expect(errorsB.filter((e) => !e.includes('favicon'))).toEqual([]);
  } finally {
    await Promise.all([ctxA.close(), ctxB.close()]);
  }
});
