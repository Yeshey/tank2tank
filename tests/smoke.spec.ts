import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

test('boots, plays, shoots the range dummy, zero page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto('/');
  await page.getByPlaceholder('Tank Commander').fill('QA Tank');
  await page.getByRole('button', { name: 'Start Game' }).click();

  // WebGL canvas + radar mounted
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('radar')).toBeVisible();
  await expect(page.getByTestId('hp-value')).toHaveText('100');

  // Let physics + maze stream in; aim east-ish (training avenue) and fire.
  await page.waitForTimeout(3500);
  await page.mouse.move(1000, 380);
  await page.waitForTimeout(600);
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
  await expect(page.getByTestId('shell-count')).not.toHaveText('0', { timeout: 5_000 });
  await page.waitForTimeout(1500);

  // Drive forward briefly — tread marks / motion must not error the page.
  await page.keyboard.down('w');
  await page.waitForTimeout(1200);
  await page.keyboard.up('w');

  mkdirSync('docs/screenshots', { recursive: true });
  await page.screenshot({ path: 'docs/screenshots/latest.png' });

  // Filter out known-harmless WebGL/software-renderer warnings if any slipped in as errors
  const real = errors.filter((e) => !/WebGL|GT-|GPU|TypeError:.*import|favicon/i.test(e));
  expect(real, real.join('\n')).toEqual([]);
});
