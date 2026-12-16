import { expect, test } from '@playwright/test';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';

// Lane 12 audio E2E: the mute toggle exists, defaults to sound-on with
// NO AudioContext created yet (lazy), a real fire gesture creates the
// context and schedules the fire cue, and muting silences + persists.
// Headless Chromium's AudioContext runs 'running' after a gesture, so
// playCount is observable via the __tank2tankAudio diagnostic surface.
// Mount pattern mirrors tests/smoke.spec.ts (hermetic relay, canvas
// wait past Suspense + the joining sandbox gate).

let relay: TestRelay | null = null;

test.beforeAll(async () => {
  relay = await startTestRelay();
});

test.afterAll(async () => {
  await relay?.stop();
});

test('audio mute toggle: lazy init, fire cue, mute persists', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('QA Tank');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });

  const toggle = page.getByTestId('audio-mute-toggle');
  await expect(toggle).toBeVisible({ timeout: 10_000 });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  const audioState = () =>
    page.evaluate(() => {
      const w = window as unknown as {
        __tank2tankAudio?: () => { muted: boolean; playCount: number; hasContext: boolean } | null;
      };
      return w.__tank2tankAudio?.() ?? null;
    });

  // Lazy: merely entering the arena (and even the mute button being
  // mounted) must NOT have created an AudioContext yet.
  await expect.poll(async () => (await audioState())?.hasContext ?? null, { timeout: 10_000 }).toBe(false);

  // Real gesture: fire exactly like tests/smoke.spec.ts (move + down/up
  // after the reload pill reads READY). The pointerdown unlocks the
  // context and the shot schedules the 'fire' cue.
  await expect.poll(async () => page.evaluate(() =>
    document.querySelector('[data-testid="hp-pill"]')?.textContent ?? ''),
    { timeout: 30_000 }).toContain('READY');
  await page.mouse.move(1000, 380);
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(async () => (await audioState())?.playCount ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
  expect((await audioState())?.hasContext).toBe(true);

  // Toggle mute: aria flips, localStorage persists '1', further fire
  // gestures schedule nothing new.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const persisted = await page.evaluate(() => localStorage.getItem('tank2tank.audioMuted'));
  expect(persisted).toBe('1');
  const before = (await audioState())?.playCount ?? 0;
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  expect((await audioState())?.playCount ?? 0).toBe(before);

  // Unmute plays the ui blip and persists '0'.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => localStorage.getItem('tank2tank.audioMuted'))).toBe('0');
  await expect.poll(async () => (await audioState())?.playCount ?? 0, { timeout: 10_000 }).toBeGreaterThan(before);

  expect(pageErrors).toEqual([]);
});
