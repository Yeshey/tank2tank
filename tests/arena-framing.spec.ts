import { expect, test } from '@playwright/test';
import { ARENA_VIEW_HEIGHT, ARENA_VIEW_WIDTH } from '../src/constants';
import { bootstrapQuery, startTestRelay } from './relay';

test.use({ hasTouch: true, isMobile: true });

test('same projected arena on phones and wide screens, drag FIRE with a second thumb', async ({ page }) => {
  test.setTimeout(150_000);
  const relay = await startTestRelay();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto('/' + bootstrapQuery(relay.addr));
    await page.getByPlaceholder('Tank Commander').fill('Scout');
    await page.getByRole('button', { name: 'Start Game' }).tap();
    await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
    await expect(page.getByTestId('arena-frame').locator('canvas')).toBeVisible({timeout: 30_000});
    await page.waitForFunction(() => typeof Reflect.get(window, '__tank2tankProject') === 'function');
    const offline = page.getByTestId('join-offline-btn');
    if (await offline.isVisible()) await offline.tap();
    await expect(page.getByTestId('joining-overlay')).toBeHidden({ timeout: 45_000 });

    for (const [width, height] of [[1280, 720], [1120, 420], [390, 844], [844, 390]]) {
      await page.setViewportSize({ width, height });
      const canvas = page.getByTestId('arena-frame').locator('canvas');
      const scale = Math.min(width / ARENA_VIEW_WIDTH, height / ARENA_VIEW_HEIGHT);
      await expect.poll(async () => Math.abs(((await canvas.boundingBox())?.width ?? 0) - ARENA_VIEW_WIDTH * scale), {timeout: 15_000}).toBeLessThan(1);
      const measured = await page.evaluate(() => {
        const w = window as unknown as {
          __tank2tankPlayerPose(): { x: number; z: number };
          __tank2tankProject(x: number, y: number, z: number): { x: number; y: number };
        };
        const pose = w.__tank2tankPlayerPose();
        const d = 10 * Math.SQRT1_2;
        const a = w.__tank2tankProject(pose.x - d, 0, pose.z + d);
        const b = w.__tank2tankProject(pose.x + d, 0, pose.z - d);
        return Math.hypot(a.x - b.x, a.y - b.y);
      });
      expect(Math.abs(measured - 20 * scale)).toBeLessThan(0.25);
      if (width === 390 || width === 844) {
        const overlap = await page.evaluate(() => {
          const ids = ['p2p-pill', 'hp-pill', 'scoreboard', 'radar', 'upgrade-toggle', 'landscape-prompt', 'controls-hint-pill', 'fire-button'];
          const boxes = ids.flatMap(id => {
            const rect = document.querySelector('[data-testid="' + id + '"]')?.getBoundingClientRect();
            return rect?.width ? [{id, rect}] : [];
          });
          return boxes.flatMap(({ id, rect: a }, i) => boxes.slice(i + 1).filter(({rect: b}) =>
            a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
          ).map(b => [id, b.id]));
        });
        expect(overlap).toEqual([]);
        await page.screenshot({path: 'test-results/fit-' + width + '.png'});
      }
    }
    await page.getByTestId('upgrade-toggle').tap();
    await expect(page.getByTestId('buy-turret')).toBeAttached();
    await page.getByTestId('upgrade-close').tap();
    const box = (await page.getByTestId('fire-button').boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const drive = {id: 1, x: 65, y};
    const input = () => page.evaluate(() => (window as unknown as {
      __tank2tankTouchInput: {drive: {active: boolean}; aim: {x: number; active: boolean}; firing: boolean};
    }).__tank2tankTouchInput);
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [drive, {id: 2, x, y}]});
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{...drive, y: y - 28}, {id: 2, x: x - 40, y}]});
    await expect.poll(async () => (await input()).aim.x).toBeLessThan(-0.7);
    expect(await input()).toMatchObject({ drive: {active: true}, firing: true });
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await expect.poll(input).toMatchObject({ drive: {active: false}, aim: {active: false}, firing: false });
    expect(errors).toEqual([]);
  } finally { await relay.stop(); }
});
