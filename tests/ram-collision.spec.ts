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
    // hullYaw convention: forward = (sin φ, cos φ). Desired φ:
    const want = Math.atan2(dx, dz);
    let diff = want - me.hullYaw;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    if (Math.abs(diff) > 0.35) {
      await page.keyboard.down(diff > 0 ? 'd' : 'a');
      await page.waitForTimeout(220);
      await page.keyboard.up(diff > 0 ? 'd' : 'a');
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
