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

  // Stage in open ground (east avenue corridor is wall/entity-free) so
  // the approach is a clean head-on: A at (10,3), B at (34,3), facing
  // each other. Teleport verified by pose (stash-probe discipline).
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
  await teleport(pageA, 8, 3);
  await teleport(pageB, 32, 3);
  // Calibrate A/D→yaw sign empirically (combat-loop discipline)
  // on pageA: positive yaw delta key = ? (Rapier convention).
  const wrap = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  let posKey = 'd';
  {
    const before = await poseOf(pageA);
    await pageA.keyboard.down('d');
    await pageA.waitForTimeout(500);
    await pageA.keyboard.up('d');
    await pageA.waitForTimeout(300);
    const after = await poseOf(pageA);
    if (before && after && wrap(after.hullYaw - before.hullYaw) < 0) posKey = 'a';
  }
  const steerKeyFor = (diff: number) => (diff > 0 ? posKey : posKey === 'd' ? 'a' : 'd');

  // Head-on approach: each page drives "forward" (W) — spawn-near rings
  // place the joiner near the anchor with heading facing it in practice;
  // closed-loop correction: read both poses from A, steer A toward B
  // with timed key pulses, steer B toward A likewise. Pulse-drive for
  // up to ~90s or until a ram notice / hp drop is observed.
  const driveToward = async (page: import('@playwright/test').Page, other: import('@playwright/test').Page) => {
    const me = await poseOf(page);
    const them = await poseOf(other);
    if (!me || !them) return;
    const dx = them.x - me.x;
    const dz = them.z - me.z;
    // Desired heading in hullYaw convention: forward=(sinφ,cosφ), and
    // getHullYaw reads atan2(fwd.x,fwd.z) — bearing to target:
    const want = Math.atan2(dx, dz);
    const diff = wrap(want - me.hullYaw);
    if (Math.abs(diff) > 0.3) {
      const k = steerKeyFor(diff);
      await page.keyboard.down(k);
      await page.waitForTimeout(200);
      await page.keyboard.up(k);
    }
    await page.keyboard.down('w');
    await page.waitForTimeout(500);
    await page.keyboard.up('w');
  };

  const deadline = Date.now() + 180_000;
  let sawRam = false;
  let minGap = Infinity;
  while (Date.now() < deadline && !sawRam) {
    await driveToward(pageA, pageB);
    await driveToward(pageB, pageA);
    const pa = await poseOf(pageA);
    const pb = await poseOf(pageB);
    if (pa && pb) minGap = Math.min(minGap, Math.hypot(pa.x - pb.x, pa.z - pb.z));
    const [ha, hb] = await Promise.all([hpOf(pageA), hpOf(pageB)]);
    if ((ha !== null && ha < hpA0) || (hb !== null && hb < hpB0)) sawRam = true;
    const noticeA = await pageA.getByText('Rammed by').first().isVisible().catch(() => false);
    const noticeB = await pageB.getByText('Rammed by').first().isVisible().catch(() => false);
    if (noticeA || noticeB) sawRam = true;
  }

  // Separation proof: tanks never fully overlap — min observed centre
  // distance stays above ~1u (ghosting would take it to ~0).
  expect(minGap, `min centre gap ${minGap}`).toBeGreaterThan(0.8);
  // Damage proof: at least one side took ram damage (or died from it).
  expect(sawRam, 'no ram damage observed in 180s of head-on driving').toBe(true);
  expect(errorsA.filter((e) => !e.includes('favicon'))).toEqual([]);
  expect(errorsB.filter((e) => !e.includes('favicon'))).toEqual([]);
});
