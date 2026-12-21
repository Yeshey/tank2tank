import { expect, test } from '@playwright/test';
import { bootstrapQuery, startTestRelay } from './relay';

type Arena = {
  __tank2tankSandbox(): { wallHp: Record<string, number>; active: boolean };
  __tank2tankSandboxHit(id: string, damage: number): void;
  __tank2tankTeleport(x: number, y: number, z: number): void;
  __tank2tankDummyPos(): { x: number; z: number };
  __tank2tankPlayerPose(): { hullYaw: number };
};

test('a charged shield launches a full-health training tank without hull damage', async ({page}) => {
  test.setTimeout(150_000);
  const relay = await startTestRelay();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.setViewportSize({width: 1280, height: 720});
    await page.goto('/' + bootstrapQuery(relay.addr));
    await page.getByPlaceholder('Tank Commander').fill('Scout');
    await page.getByRole('button', {name: 'Start Game'}).click();
    await page.waitForFunction(() => {
      const w = window as unknown as Arena;
      return w.__tank2tankDummyPos?.() && w.__tank2tankPlayerPose?.();
    });
    // Award test points via the existing sandbox hook. Buy equipment,
    // accelerate, collide, and observe damage through the normal game.
    await page.evaluate(() => {
      const w = window as unknown as Arena;
      for (const id of Object.keys(w.__tank2tankSandbox().wallHp)) {
        for (let i = 0; i < 51; i++) w.__tank2tankSandboxHit(id, 4);
      }
    });
    const offline = page.getByTestId('join-offline-btn');
    if (await offline.isVisible()) await offline.click();
    await page.waitForFunction(() => !(window as unknown as Arena).__tank2tankSandbox().active);
    await expect(page.getByTestId('joining-overlay')).toBeHidden({timeout: 30_000});
    await page.getByTestId('upgrade-toggle').click();
    for (const track of ['shield', 'speed', 'speed', 'speed', 'speed', 'turret']) {
      await page.getByTestId('buy-' + track).click();
    }
    await page.getByTestId('upgrade-close').click();
    await expect(page.getByTestId('shield-value')).toHaveText('25', {timeout: 15_000});
    await page.evaluate(() => {
      const w = window as unknown as Arena;
      const {x,z} = w.__tank2tankDummyPos();
      const {hullYaw} = w.__tank2tankPlayerPose();
      w.__tank2tankTeleport(x - 7 * Math.sin(hullYaw), 0.5, z - 7 * Math.cos(hullYaw));
    });
    await page.waitForTimeout(1200);
    const victim = page.locator('[data-player-id="dummy-orange"]');
    await expect(victim).toHaveAttribute('data-hp','100');
    await page.keyboard.down('w');
    try {
      await expect(victim).toHaveAttribute('data-alive','0', {timeout: 10_000});
      await expect(page.getByTestId('hp-value')).toHaveText('100');
      await expect(page.getByTestId('shield-value')).not.toHaveText('25', {timeout: 1200});
      await page.screenshot({path: 'test-results/charge-impact.png'});
    } finally { await page.keyboard.up('w'); }
    expect(errors).toEqual([]);
  } finally { await relay.stop(); }
});
