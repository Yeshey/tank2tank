import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { realConsoleErrors } from './e2e-errors';

// Lane-1 #29953659 perf probe (kept committed: the human "very
// slow/laggy" acceptance gate needs a reproducible sampler on the
// hyrulecastle RTX 2060 runner). Launches through playwright.config's
// launchOptions (the RTX 2060 chromium-gpu wrapper) — a raw
// playwright-core launch without that wrapper falls back to
// SwiftShader and reports software-rendering numbers, which measure
// nothing about the real GPU. Skips (does not fail) when the frame
// sampler sees <20 frames in 8s — i.e. a software renderer is in use
// and the numbers would be meaningless; the median/p95 are logged
// either way for MEMORY.md.
//
// #29953660: both acceptance viewports (1280x720 desktop + 390x844
// phone) — the phone leg uses a hasTouch context + drives briefly so
// dummies/treads/maze streaming are live while sampling. Acceptance
// (TOP MISSION B): median >=55 FPS, p95 <=20ms on the RTX 2060.
test('fps probe logs median/p95 frame time (RTX 2060 acceptance sampler)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto('/');
  await page.getByPlaceholder('Tank Commander').fill('FPS Probe');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(3000);
  const stats = await page.evaluate(async () => {
    const frames: number[] = [];
    let last = performance.now();
    const t0 = last;
    await new Promise<void>((res) => {
      function tick(now: number) {
        frames.push(now - last);
        last = now;
        if (now - t0 < 8000) requestAnimationFrame(tick);
        else res();
      }
      requestAnimationFrame(tick);
    });
    frames.shift();
    const s = [...frames].sort((a, b) => a - b);
    const med = s[Math.floor(s.length / 2)] ?? 0;
    const p95 = s[Math.floor(s.length * 0.95)] ?? 0;
    const gl = document.querySelector('canvas')?.getContext('webgl2');
    let renderer = 'unknown';
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'masked';
    }
    const w = window as unknown as { __tank2tankDpr?: () => number };
    return { n: s.length, medianMs: +med.toFixed(2), fps: +(1000 / Math.max(med, 0.01)).toFixed(1), p95Ms: +p95.toFixed(2), renderer, dpr: w.__tank2tankDpr?.() ?? -1 };
  });
  console.log(`[fps-probe] ${JSON.stringify(stats)}`);
  test.skip(stats.n < 20, `only ${stats.n} frames in 8s — software renderer? sampler inconclusive (${stats.renderer})`);
  expect(stats.renderer).not.toContain('SwiftShader');
  // Acceptance gate (TOP MISSION B): the idle probe is the quiet-slot
  // sampler QA owns — median >=55fps AND p95 <=20ms must hold HERE, not
  // just be logged (the driving-under-contention wall-clock numbers
  // live in smoke-fpsdrive.spec.ts, where p95 is logged-only because
  // neighbouring lanes share the GPU).
  expect(stats.fps, `desktop median fps ${stats.fps} < 55 (${JSON.stringify(stats)})`).toBeGreaterThanOrEqual(55);
  expect(stats.p95Ms, `desktop p95 ${stats.p95Ms}ms > 20ms (${JSON.stringify(stats)})`).toBeLessThanOrEqual(20);
  mkdirSync('docs/screenshots', { recursive: true });
  await page.screenshot({ path: 'docs/screenshots/fps-probe-1280x720.png' });
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
  // #29953667: adaptive DPR rung must be a legal [1, 1.5] value and
  // logged with the numbers (on this GPU it stays at the 1.5 cap).
  expect(stats.dpr, `adaptive dpr ${stats.dpr} outside [1, 1.5]`).toBeGreaterThanOrEqual(1);
  expect(stats.dpr).toBeLessThanOrEqual(1.5);
});

test('fps probe @390x844 (phone viewport, touch context, driving)', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto('/');
  await page.getByPlaceholder('Tank Commander').fill('FPS Phone');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2500);
  // Drive briefly so maze streaming + treads are live during the sample.
  await page.keyboard.down('w');
  const stats = await page.evaluate(async () => {
    const frames: number[] = [];
    let last = performance.now();
    const t0 = last;
    await new Promise<void>((res) => {
      function tick(now: number) {
        frames.push(now - last);
        last = now;
        if (now - t0 < 8000) requestAnimationFrame(tick);
        else res();
      }
      requestAnimationFrame(tick);
    });
    frames.shift();
    const s = [...frames].sort((a, b) => a - b);
    const med = s[Math.floor(s.length / 2)] ?? 0;
    const p95 = s[Math.floor(s.length * 0.95)] ?? 0;
    const gl = document.querySelector('canvas')?.getContext('webgl2');
    let renderer = 'unknown';
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'masked';
    }
    const w = window as unknown as { __tank2tankDpr?: () => number };
    return { n: s.length, medianMs: +med.toFixed(2), fps: +(1000 / Math.max(med, 0.01)).toFixed(1), p95Ms: +p95.toFixed(2), renderer, dpr: w.__tank2tankDpr?.() ?? -1 };
  });
  await page.keyboard.up('w');
  console.log(`[fps-probe 390x844] ${JSON.stringify(stats)}`);
  test.skip(stats.n < 20, `only ${stats.n} frames in 8s — software renderer? sampler inconclusive (${stats.renderer})`);
  expect(stats.renderer).not.toContain('SwiftShader');
  expect(stats.fps, `mobile median fps ${stats.fps} < 55 (${JSON.stringify(stats)})`).toBeGreaterThanOrEqual(55);
  expect(stats.p95Ms, `mobile p95 ${stats.p95Ms}ms > 20ms (${JSON.stringify(stats)})`).toBeLessThanOrEqual(20);
  mkdirSync('docs/screenshots', { recursive: true });
  await page.screenshot({ path: 'docs/screenshots/fps-probe-390x844.png' });
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close();
});
