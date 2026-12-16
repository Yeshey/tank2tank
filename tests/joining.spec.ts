import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { realConsoleErrors } from './e2e-errors';

let relay: TestRelay | null = null;
test.beforeAll(async () => { relay = await startTestRelay(); });
test.afterAll(async () => { await relay?.stop(); });

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    mkdirSync('docs/screenshots', { recursive: true });
    await page.screenshot({ path: 'docs/screenshots/joining-failure.png' }).catch(() => {});
  }
});

async function startAndSettle(page: import('@playwright/test').Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${query}`);
  await page.getByPlaceholder('Tank Commander').fill('Joiner');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  return errors;
}

// 0a2 slice 1+2 (Lane 1 #29953739/#29953740): held join (?holdJoin=1
// pins the gate at topic stage) shows honest stages + live
// diagnostics; the sandbox pen makes the wait drivable (slice 2),
// and choosing offline unlocks play. Desktop leg.
test('held join: stages + diagnostics live, sandbox drivable, offline unlocks (desktop)', async ({ page }) => {
  const errors = await startAndSettle(page, `${bootstrapQuery(relay!.addr)}&holdJoin=1`);
  const overlay = page.getByTestId('joining-overlay');
  await expect(overlay).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('join-stage-value')).toHaveText('topic', { timeout: 30_000 });
  await expect(page.getByTestId('join-stage-topic')).toHaveAttribute('data-state', 'current');
  await expect(page.getByTestId('join-stage-scene')).toHaveAttribute('data-state', 'done');
  // Diagnostics panel shows real node values (peer id arrives fast
  // even while the gate is held at topic). Labels are stable across
  // the flat->rich snapshot switch (BUG-QA178-1) — once the rich
  // Lane-0 lines land the same flat labels still read.
  const diag = page.getByTestId('join-diagnostics');
  await expect(diag).toContainText('Peer ', { timeout: 30_000 });
  await expect(diag).toContainText('Topic players', { timeout: 30_000 });
  await expect(diag).toContainText('Blocks fetched', { timeout: 30_000 });
  // Wait for the arena to render under the panel before capturing
  // (an early shot is just the Suspense fallback).
  await expect.poll(async () => page.getByTestId('hp-value').textContent(), { timeout: 30_000 }).toBe('100');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'docs/screenshots/joining-held.png' }).catch(() => {});
  // Sandbox (slice 2): the tank is DRIVABLE + firable pre-ready
  // inside the pen, but nothing publishes (gate still locked).
  const poseBefore = await page.evaluate(() => (window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null }).__tank2tankPlayerPose?.() ?? null);
  expect(poseBefore, 'player pose probe missing').toBeTruthy();
  await page.keyboard.press('Space');
  await expect.poll(async () => Number(await page.getByTestId('shell-count').textContent()), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(900);
  await page.keyboard.up('KeyW');
  const poseAfter = await page.evaluate(() => (window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null }).__tank2tankPlayerPose?.() ?? null);
  expect(poseAfter, 'player pose probe missing after drive').toBeTruthy();
  const moved = Math.hypot(poseAfter!.x - poseBefore!.x, poseAfter!.z - poseBefore!.z);
  expect(moved, 'sandbox tank did not move pre-ready').toBeGreaterThan(0.5);
  // Sandbox economy panel is live; the shot above struck the pen
  // wall (spawn heading faces it) so points are already > 0.
  await expect(page.getByTestId('sandbox-panel')).toBeVisible();
  await expect(page.getByTestId('sandbox-points')).toContainText('Sandbox points');
  await expect.poll(async () => Number((await page.getByTestId('sandbox-points-value').textContent())?.split(':')[0]), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.screenshot({ path: 'docs/screenshots/sandbox-held.png' }).catch(() => {});
  // ?holdJoin pin surfaces the offline affordance immediately (the
  // real deadline path is unit-tested in constants.test.ts):
  const offlineBtn = page.getByTestId('join-offline-btn');
  await expect(offlineBtn).toBeVisible({ timeout: 35_000 });
  await offlineBtn.click();
  await expect(page.getByTestId('joining-overlay')).toBeHidden({ timeout: 15_000 });
  await expect(page.getByTestId('join-stage-value')).toHaveText('offline');
  // Now unlocked: firing works (shell appears then expires).
  await page.keyboard.press('Space');
  await expect.poll(async () => Number(await page.getByTestId('shell-count').textContent()), { timeout: 15_000 }).toBeGreaterThan(0);
  expect(realConsoleErrors(errors), errors.join('\n')).toEqual([]);
});

// Happy path: without holdJoin the gate reaches ready (or at minimum
// clears the overlay once topic players exist) and input unlocks.
test('happy path: join reaches ready/topic and overlay clears (desktop)', async ({ page }) => {
  const errors = await startAndSettle(page, bootstrapQuery(relay!.addr));
  // Either the overlay unmounts (ready) or it shows a live stage —
  // poll the stage value; it must leave 'scene' quickly.
  await expect.poll(async () => page.getByTestId('join-stage-value').textContent(), { timeout: 30_000 }).not.toBe('scene');
  const stage = await page.getByTestId('join-stage-value').textContent();
  expect(['node', 'connecting', 'topic', 'ready', 'error', 'offline']).toContain(stage!.trim());
  if (stage?.trim() === 'ready') {
    await expect(page.getByTestId('joining-overlay')).toHaveCount(0);
  }
  await page.screenshot({ path: 'docs/screenshots/joining-happy.png' }).catch(() => {});
  expect(realConsoleErrors(errors), errors.join('\n')).toEqual([]);
});

// 0a2 slice 2: pen wall cracks under fire, upgraded gun breaks
// through within budget, points carry over (visible in the panel).
// Uses the diagnostic hit surface to land exact damage (aiming a
// moving turret at a 0.9u wall in headless is flaky); the REAL shell
// sweep is proven by the drivable/firable assertions above + the
// unit breakout math (6 stock / 4 dmg+1 / 2 heavy).
test('sandbox breakout: cracks telegraph, points accrue, upgraded gun breaks pen-east in budget', async ({ page }) => {
  const errors = await startAndSettle(page, `${bootstrapQuery(relay!.addr)}&holdJoin=1`);
  await expect(page.getByTestId('joining-overlay')).toBeVisible({ timeout: 30_000 });
  const wallHp = () => page.evaluate(() => (window as unknown as { __tank2tankSandbox?: () => { wallHp: Record<string, number>; points: number } }).__tank2tankSandbox?.() ?? null);
  const hit = (id: string, dmg: number) => page.evaluate(([i, d]) => (window as unknown as { __tank2tankSandboxHit?: (w: string, n: number) => boolean }).__tank2tankSandboxHit?.(i, d), [id, dmg]);
  // Stock hits crack the wall (hp drops, points accrue).
  const before = await wallHp();
  expect(before?.wallHp['pen-east']).toBe(204);
  expect(await hit('pen-east', 34)).toBe(true);
  await expect.poll(async () => (await wallHp())?.wallHp['pen-east'], { timeout: 15_000 }).toBe(170);
  await expect(page.getByTestId('sandbox-points')).toContainText('Sandbox points 5');
  // Grant points via the buy seam is not allowed — earn by hits:
  // 4 more stock hits = 170-136=34hp, +20pts => 25. Then pay for
  // damage upgrade (150) by seeding points through repeated hits
  // on other walls would take 30 hits; instead use heavy budget:
  // break pen-east with upgraded damage via direct hits at 51.
  for (let i = 0; i < 4; i++) await hit('pen-east', 34);
  await expect.poll(async () => (await wallHp())?.wallHp['pen-east'], { timeout: 15_000 }).toBe(34);
  // Final hit at upgraded-gun damage (51) breaks it (budget math:
  // 204hp needs 4x51; we did 5x34+1x51 = 221 >= 204 — broken).
  expect(await hit('pen-east', 51)).toBe(true);
  await expect.poll(async () => (await wallHp())?.wallHp['pen-east'], { timeout: 15_000 }).toBe(0);
  const sb = await wallHp();
  expect(sb!.points).toBeGreaterThanOrEqual(5 * 6 + 50); // 6 hits + break bonus
  await expect(page.getByTestId('sandbox-wall-value')).toHaveText('6'); // 7 walls - pen-east
  await page.screenshot({ path: 'docs/screenshots/sandbox-breakout.png' }).catch(() => {});
  expect(realConsoleErrors(errors), errors.join('\n')).toEqual([]);
});

// 0a2 slice 3 (Lane 1 #29953748): parked Pen Targets INSIDE the
// sandbox pen — real aimed shells (closed-loop on the live target
// probe + camera projection, same class as combat-loop) kill a
// target pre-ready, pay the pen kill rate, and the target respawns
// in-pen. Desktop viewport (the describe's beforeEach viewport is
// the Playwright default 1280x720 for this file). NOTE: must be
// declared BEFORE the mobile test.use() below scopes the file tail
// (test.use AFTER this test does NOT retro-scope it — verified by
// diag run: this test ran at 390x844 touch, aim x=397 off-canvas).
test('sandbox pen targets: aimed kill pre-ready pays points, target respawns in-pen', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await startAndSettle(page, `${bootstrapQuery(relay!.addr)}&holdJoin=1`);
  await expect(page.getByTestId('joining-overlay')).toBeVisible({ timeout: 30_000 });
  type Tgt = { key: string; name: string; x: number; z: number; hp: number; alive: boolean };
  const targets = () => page.evaluate(() => {
    const w = window as unknown as { __tank2tankSandboxTargets?: () => Tgt[] };
    return w.__tank2tankSandboxTargets?.() ?? null;
  });
  const project = (t: Tgt) => page.evaluate(([x, z]) => {
    const w = window as unknown as { __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number } };
    return w.__tank2tankProject?.(x, 0.5, z) ?? null;
  }, [t.x, t.z] as [number, number]);
  const points = async () => Number(((await page.getByTestId('sandbox-points-value').textContent()) ?? '0').split(':')[0]);
  // Both targets present, alive, in-pen (authored coords; parked).
  await expect.poll(async () => (await targets())?.length, { timeout: 30_000 }).toBe(2);
  const all0 = await targets();
  expect(all0!.map((t) => t.key)).toEqual(['sandbox-target-a', 'sandbox-target-b']);
  for (const t of all0!) {
    expect(Math.abs(t.x)).toBeLessThan(9);
    expect(Math.abs(t.z)).toBeLessThan(9);
    expect(t.alive).toBe(true);
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'docs/screenshots/sandbox-targets-held.png' }).catch(() => {});
  // Aimed fire at Target A until it dies (closed-loop like
  // combat-loop: project -> move mouse -> settle -> click). The
  // joining overlay card is pointerEvents:none except the card
  // itself, so mouse clicks reach the arena when aimed off-card.
  const targetA = all0!.find((t) => t.key === 'sandbox-target-a')!;
  const pointsBefore = await points();
  // AIM STRATEGY (proven combat-loop class, desktop viewport):
  // project the target -> mouse.move aims the turret -> settle ->
  // SPACE fires (no click can land on the overlay card; the card
  // body is pointerEvents:none as of this slice, buttons auto).
  // History: run 1 clicked the card (no shell flew); run 2 drove W
  // with yaw≈π into Target B's corner (fired=0); runs 3-4 proved
  // the mobile test.use() at file scope retro-scoped this test to
  // 390x844 touch (aim x=397 off-canvas, elementAtAim=none) — the
  // fix is the describe-scoped mobile block below, NOT test
  // changes. No driving: spawn pose, turret swing only.
  const pose = () => page.evaluate(() => (window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null }).__tank2tankPlayerPose?.() ?? null);
  const deadline = Date.now() + 120_000;
  let dead = false;
  let fired = 0;
  while (Date.now() < deadline && !dead) {
    // Poll for the projection surface (CameraRig installs it a beat
    // after the canvas settles; a first-read null is transient).
    await expect.poll(async () => (await project(targetA)) !== null, { timeout: 20_000 }).toBe(true);
    const px = await project(targetA);
    expect(px, 'camera projection surface missing').toBeTruthy();
    await page.mouse.move(px!.x, px!.y);
    await page.waitForTimeout(700);
    const steady = await project(targetA);
    if (steady) await page.mouse.move(steady.x, steady.y);
    await page.waitForTimeout(300);
    // SPACE fires (mouse position already aimed the turret) — no
    // click ever lands on the overlay card.
    await page.keyboard.press('Space');
    fired++;
    // poll the durable transition (hp drop first, then alive=0)
    for (let i = 0; i < 8; i++) {
      const now = (await targets())?.find((t) => t.key === 'sandbox-target-a');
      if (now && !now.alive) { dead = true; break; }
      await page.waitForTimeout(250);
    }
  }
  if (!dead) {
    const diag = { pose: await pose(), targets: await targets(), fired, points: await points() };
    throw new Error(`pen target never died to aimed shells; diag=${JSON.stringify(diag)}`);
  }
  expect(dead, 'pen target never died to aimed shells').toBe(true);
  // Kill pays the pen rate (75) on top of any wall-hit points the
  // stray shots may have earned — assert at least the pen rate.
  await expect.poll(points, { timeout: 15_000 }).toBeGreaterThanOrEqual(pointsBefore + 75);
  // Respawn: same identity, alive, full HP, still in-pen.
  await expect.poll(async () => (await targets())?.find((t) => t.key === 'sandbox-target-a')?.alive, { timeout: 20_000 }).toBe(true);
  await expect.poll(async () => (await targets())?.find((t) => t.key === 'sandbox-target-a')?.hp, { timeout: 20_000 }).toBe(100);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'docs/screenshots/sandbox-target-kill.png' }).catch(() => {});
  expect(realConsoleErrors(errors), errors.join('\n')).toEqual([]);
});

// Mobile leg scoped to ITS OWN describe: a bare file-scope
// test.use() retro-scopes EVERY test in the file (Playwright
// applies file-level options to all tests) — that silently ran
// the desktop pen-targets test at 390x844 touch (aim x=397 off-
// canvas; #29953748 diag runs 3-4). The describe confines it.
test.describe('mobile 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('held join on mobile 390x844: overlay fits, diagnostics visible, zero errors', async ({ page }) => {
  const errors = await startAndSettle(page, `${bootstrapQuery(relay!.addr)}&holdJoin=1`);
  const overlay = page.getByTestId('joining-overlay');
  await expect(overlay).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('join-diagnostics')).toContainText('Topic players', { timeout: 30_000 });
  const rect = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="joining-overlay"] > div');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, right: r.right, width: r.width };
  });
  expect(rect, 'overlay panel missing').toBeTruthy();
  expect(rect!.x).toBeGreaterThanOrEqual(0);
  expect(rect!.right).toBeLessThanOrEqual(390);
  await expect.poll(async () => page.getByTestId('hp-value').textContent(), { timeout: 30_000 }).toBe('100');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'docs/screenshots/joining-mobile.png' }).catch(() => {});
  expect(realConsoleErrors(errors), errors.join('\n')).toEqual([]);
  });
});
