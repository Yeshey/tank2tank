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
  await page.waitForTimeout(6000); // join gate unlocks (solo ready)

  const ai = entityAnchors().find((a) => a.kind === 'ai')!;
  expect(ai).toBeTruthy();

  const teleportNear = async (x: number, z: number) => {
    for (let i = 0; i < 10; i++) {
      const ok = await page.evaluate(([tx, tz]) => {
        const w = window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => unknown };
        return w.__tank2tankTeleport?.(tx, 1.2, tz) ?? false;
      }, [x, z] as const).catch(() => false);
      if (ok) return;
      await page.waitForTimeout(700);
    }
    throw new Error('teleport failed');
  };

  // Stand 18u west of the AI anchor, facing east (+x).
  await teleportNear(ai.x - 18, ai.z);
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

  // Aim east (+x): hull starts byte... use turret probe if present,
  // else drive-turn: face east via repeated 'd' pulses toward the AI.
  const pose = () => page.evaluate(() => {
    const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null };
    return w.__tank2tankPlayerPose?.() ?? null;
  });

  const aimAndFire = async () => {
    const me = await pose();
    const target = await entityHp();
    if (!me || !target) return;
    const want = Math.atan2(target.x - me.x, target.z - me.z);
    let diff = want - me.hullYaw;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    if (Math.abs(diff) > 0.12) {
      await page.keyboard.down(diff > 0 ? 'd' : 'a');
      await page.waitForTimeout(Math.min(600, Math.abs(diff) * 220));
      await page.keyboard.up(diff > 0 ? 'd' : 'a');
      await page.waitForTimeout(150);
    }
    // Turret lags hull; brief settle then fire (Space = fire).
    await page.waitForTimeout(500);
    await page.keyboard.press('Space');
  };

  // Shoot up to ~8 times; HP must drop (authority-local apply).
  let damaged = false;
  for (let i = 0; i < 8 && !damaged; i++) {
    await aimAndFire();
    await page.waitForTimeout(1200);
    const now = await entityHp();
    if (now && now.hp < hp0) damaged = true;
  }
  expect(damaged, 'AI entity took no shell damage after 8 aimed shots').toBe(true);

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
