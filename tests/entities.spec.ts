import { expect, test } from '@playwright/test';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { entityAnchors } from '../src/lib/entities';

// Entities E2E (2026-12-16): solo player is authority for nearby
// entities. Teleport next to an AI anchor, wait for its snapshot to
// render (entity targets exist), place an aimed shell through the
// shipped Shells sweep, and assert authority-side HP drops. Also
// assert the AI shoots back (player HP can drop from entity shells).

let relay: TestRelay | null = null;
test.beforeAll(async () => { relay = await startTestRelay(); });
test.afterAll(async () => { await relay?.stop(); });

test('AI entity spawns at anchor, takes shell damage, and fights back', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('Hunter');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  // Unlock deterministically (world-events discipline): during the join
  // hold the body is parked kinematic and teleports/sim both no-op.
  const offlineBtn = page.getByTestId('join-offline-btn');
  if (await offlineBtn.isVisible().catch(() => false)) await offlineBtn.click().catch(() => {});
  await page.waitForTimeout(1500);

  const ai = entityAnchors().find((a) => a.kind === 'ai')!;
  expect(ai).toBeTruthy();

  const teleportNear = async (x: number, z: number) => {
    // Verify by POSE, not return value: two probe shapes exist on the
    // page (stash boolean vs spatial translation) and a truthy splash
    // can hide a body that never moved (seen live: pose stuck at 0,0).
    for (let i = 0; i < 12; i++) {
      await page.evaluate(([tx, tz]) => {
        const w = window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => unknown };
        w.__tank2tankTeleport?.(tx, 0.5, tz);
      }, [x, z] as const).catch(() => undefined);
      await page.waitForTimeout(600);
      const p = await page.evaluate(() => {
        const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null };
        return w.__tank2tankPlayerPose?.() ?? null;
      }).catch(() => null);
      if (p && Math.hypot(p.x - x, p.z - z) < 6) return;
    }
    throw new Error(`teleport to ${x},${z} never landed (pose verify failed)`);
  };

  // Stand 18u west of the AI anchor, facing east (+x). Shell range is
  // ~64u (speed 32 x life ~2s) — stay well inside it, re-anchoring to
  // the entity's CURRENT position each iteration.
  await teleportNear(ai.x - 18, ai.z);
  console.log('[entities] after teleport pose=', JSON.stringify(await page.evaluate(() => (window as unknown as { __tank2tankPlayerPose?: () => unknown }).__tank2tankPlayerPose?.() ?? null)));
  await page.waitForTimeout(2500);
  console.log('[entities] +2.5s pose=', JSON.stringify(await page.evaluate(() => (window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null }).__tank2tankPlayerPose?.() ?? null)));
  await page.waitForTimeout(2500);

  // Entity probe: read authority sim HP through the scene surface.
  const entityHp = () => page.evaluate((id: string) => {
    const w = window as unknown as { __tank2tankEntities?: () => { entityId: string; hp: number; alive: boolean; x: number; z: number }[] };
    return (w.__tank2tankEntities?.() ?? []).find((e) => e.entityId === id) ?? null;
  }, ai.entityId);

  // Wait until the AI has spawned as authority (snapshot/sim present).
  await expect.poll(async () => (await entityHp())?.alive === true, { timeout: 30_000 }).toBe(true);
  const hp0 = (await entityHp())!.hp;
  expect(hp0).toBeGreaterThan(0);

  // Proven combat-loop pattern: project the target to screen, mouse-aim
  // with long settles (camera pan + turret slew converge), mouse-down fire.
  const projectEntity = async (): Promise<{ x: number; y: number } | null> =>
    page.evaluate((id: string) => {
      const w = window as unknown as {
        __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number };
        __tank2tankEntities?: () => { entityId: string; x: number; z: number }[];
      };
      const t = (w.__tank2tankEntities?.() ?? []).find((e) => e.entityId === id);
      return t ? (w.__tank2tankProject?.(t.x, 0.5, t.z) ?? null) : null;
    }, ai.entityId);

  // Drive to point-blank then closed-loop: at 8u the 1.35u hit radius
  // subtends ~0.17 rad — poll barrel yaw vs live bearing, keep the
  // mouse on the target, fire when aligned (strafing target).
  const aimAndFire = async () => {
    const deadline = Date.now() + 9000;
    while (Date.now() < deadline) {
      const st = await page.evaluate((id: string) => {
        const w = window as unknown as {
          __tank2tankTurretYaw?: () => number | null;
          __tank2tankPlayerPose?: () => { x: number; z: number } | null;
          __tank2tankEntities?: () => { entityId: string; x: number; z: number }[];
          __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number };
        };
        const me = w.__tank2tankPlayerPose?.();
        const t = (w.__tank2tankEntities?.() ?? []).find((e) => e.entityId === id);
        if (!me || !t) return null;
        const px = w.__tank2tankProject?.(t.x, 0.5, t.z) ?? null;
        return { turretYaw: w.__tank2tankTurretYaw?.() ?? null, bearing: Math.atan2(t.x - me.x, t.z - me.z), dist: Math.hypot(t.x - me.x, t.z - me.z), px };
      }, ai.entityId).catch(() => null);
      if (!st?.px || !st) return;
      await page.mouse.move(st.px.x, st.px.y);
      if (st.dist > 12) {
        // close the distance: brief forward pulse toward the bearing
        await page.keyboard.down('w');
        await page.waitForTimeout(200);
        await page.keyboard.up('w');
      }
      if (st.turretYaw !== null) {
        let d = st.bearing - st.turretYaw;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        if (Math.abs(d) < 0.1 && st.dist < 20) {
          await page.mouse.down();
          await page.waitForTimeout(120);
          await page.mouse.up();
          return;
        }
      }
      await page.waitForTimeout(150);
    }
    await page.mouse.down();
    await page.waitForTimeout(120);
    await page.mouse.up();
  };

  // Shoot up to ~10 times; HP must drop (authority-local apply). If the
  // AI kills the player mid-loop (it fights back!), respawn puts the
  // tank at origin — re-teleport and resume.
  let damaged = false;
  for (let i = 0; i < 10 && !damaged; i++) {
    const p = await page.evaluate(() => (window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null }).__tank2tankPlayerPose?.() ?? null).catch(() => null);
    const cur = await entityHp();
    const hpNow = Number(await page.getByTestId('hp-value').innerText().catch(() => '100'));
    if (!p || !cur || Math.hypot(p.x - cur.x, p.z - cur.z) > 40 || hpNow <= 0) {
      if (hpNow <= 0) await page.waitForTimeout(3200); // death window / respawn
      await teleportNear((cur?.x ?? ai.x) - 18, cur?.z ?? ai.z);
      await page.waitForTimeout(1200);
    }
    await aimAndFire();
    await page.waitForTimeout(1200);
    const now = await entityHp();
    if (now && now.hp < hp0) damaged = true;
  }
  if (!damaged) {
    const diag = await page.evaluate(() => {
      const w = window as unknown as { __tank2tankEntities?: () => unknown; __tank2tankPlayerPose?: () => unknown };
      return { entities: (w.__tank2tankEntities?.() ?? []).filter((e: { entityId: string }) => e.entityId.startsWith('ai')), pose: w.__tank2tankPlayerPose?.() ?? null, notice: document.querySelector('[data-testid="hud-notice"]')?.textContent ?? null, shells: document.querySelector('[data-testid="shell-count"]')?.textContent ?? null, hp: document.querySelector('[data-testid="hp-value"]')?.textContent ?? null };
    }).catch(() => null);
    await page.screenshot({ path: 'docs/screenshots/entities-fail.png' }).catch(() => undefined);
    throw new Error(`AI entity took no shell damage after 8 aimed shots; diag=${JSON.stringify(diag)}`);
  }

  // The AI fights back: stay in range; player HP may drop from entity
  // shells (victim-side apply). Soft-assert via notice OR hp drop.
  const playerHp0 = Number(await page.getByTestId('hp-value').innerText().catch(() => '100'));
  let foughtBack = false;
  for (let i = 0; i < 10 && !foughtBack; i++) {
    await page.waitForTimeout(1000);
    const hp = Number(await page.getByTestId('hp-value').innerText().catch(() => '100'));
    if (hp < playerHp0) foughtBack = true;
    const e = await entityHp();
    if (e) { await aimAndFire(); }
  }
  expect(foughtBack, 'AI never damaged the player while in aggro range').toBe(true);

  await page.screenshot({ path: 'docs/screenshots/entities-ai.png' });
  expect(errors.filter((e) => !e.includes('favicon'))).toEqual([]);
});
