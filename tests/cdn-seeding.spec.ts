import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapQuery, startTestRelay } from './relay';
import type { NetStatus } from '../src/lib/netClient';

test('a CDN browser seeds another browser, which can play after the seeder leaves', async ({ browser, baseURL }) => {
  test.setTimeout(300_000);
  const temp = mkdtempSync(join(tmpdir(), 'tank2tank-cdn-'));
  const relay = await startTestRelay();
  const a = await browser.newContext({ serviceWorkers: 'block' });
  const b = await browser.newContext({ serviceWorkers: 'block' });

  try {
    const output = join(temp, 'release');
    const cid = execFileSync('scripts/prepare-cdn-release.sh', ['dist', output], { encoding: 'utf8' }).trim();
    const prefix = baseURL!;
    const car = `${prefix}/assets/release-${cid}.car`;
    const bootstrap = JSON.parse(readFileSync(join(output, 'site/bootstrap.json'), 'utf8'));
    bootstrap.bootstrap = [relay.addr];
    for (const ctx of [a, b]) {
      await ctx.route(`${prefix}/bootstrap.json`, (route) => route.fulfill({ json: bootstrap }));
      await ctx.route('**/ipfs/**', (route) => route.abort());
    }
    let archiveRequests = 0;
    await a.route(car, (route) => {
      archiveRequests++;
      return route.fulfill({ path: join(output, 'site/assets', `release-${cid}.car`) });
    });
    await b.route(car, (route) => route.abort());

    async function enter(page: Page, name: string) {
      await page.goto(`${prefix}/${bootstrapQuery(relay.addr)}`);
      await page.getByPlaceholder('Tank Commander').fill(name);
      await page.getByRole('button', { name: 'Start Game' }).click();
      await expect(page.getByTestId('join-stage-value')).toHaveText('ready', { timeout: 60_000 });
    }
    const seedStatus = (page: Page) => page.evaluate(() => {
      const status = (window as Window & { __tank2tankNetStatus?: NetStatus }).__tank2tankNetStatus;
      return {
        seeded: status?.ipfsSeeded,
        incomplete: status?.ipfsWalkIncomplete,
        blocks: status?.ipfsBlocksSeeded,
        transports: status?.transports,
      };
    });
    const fields = async (page: Page) => (await page.getByTestId('p2p-status').textContent())!.trim().split(':');
    const alpha = await a.newPage();
    const diagnostics = (page: Page) => {
      page.on('response', async (response) => {
        if (response.url().endsWith('/bootstrap.json')) {
          const metadata = await response.json().catch(() => null);
          console.info('bootstrap response', response.status(), metadata?.cid, metadata?.releaseCar);
        }
        if (response.url().endsWith('.car')) console.info('archive response', response.status());
      });
      page.on('console', (message) => {
        if (message.text().startsWith('[ipfsSeed]')) console.info(message.text());
      });
      page.on('pageerror', (error) => console.error(error.message));
    };
    diagnostics(alpha);
    await enter(alpha, 'Seed Alpha');
    await expect.poll(() => seedStatus(alpha), { timeout: 100_000 }).toMatchObject({ seeded: true, incomplete: false });
    expect(archiveRequests).toBe(1);

    const bravo = await b.newPage();
    diagnostics(bravo);
    await enter(bravo, 'Seed Bravo');
    await expect(bravo.getByTestId('scoreboard')).toContainText('Seed Alpha', { timeout: 60_000 });
    await expect.poll(async () => {
      const [first, second] = await Promise.all([seedStatus(alpha), seedStatus(bravo)]);
      return [...(first.transports ?? []), ...(second.transports ?? [])];
    }, { timeout: 60_000 }).toContain('webrtc');
    await expect.poll(() => seedStatus(bravo), { timeout: 120_000 }).toMatchObject({ seeded: true, incomplete: false });
    expect((await seedStatus(bravo)).blocks).toBe((await seedStatus(alpha)).blocks);
    expect(Number((await fields(alpha))[8])).toBeGreaterThan(0);

    await a.close();
    await expect(bravo.getByTestId('scoreboard')).not.toContainText('Seed Alpha', { timeout: 35_000 });
    await bravo.bringToFront();
    const pose = () => bravo.evaluate(() => (window as Window & {
      __tank2tankPlayerPose: () => { x: number; z: number };
    }).__tank2tankPlayerPose());
    const before = await pose();
    await bravo.keyboard.down('KeyW');
    try {
      await expect.poll(async () => {
        const current = await pose();
        return Math.hypot(current.x - before.x, current.z - before.z);
      }, { timeout: 15_000 }).toBeGreaterThan(0.25);
    } finally {
      await bravo.keyboard.up('KeyW');
    }
    expect((await fields(bravo))[0]).toBe('online');
  } finally {
    await Promise.allSettled([a.close(), b.close(), relay.stop()]);
    rmSync(temp, { recursive: true, force: true });
  }
});
