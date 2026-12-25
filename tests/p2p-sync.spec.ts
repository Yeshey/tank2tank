import { expect, test, type Page } from '@playwright/test';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { realE2eErrors } from '../src/lib/bitswapProbe';
import { getChunkWalls, getChunksAround } from '../src/lib/maze';
import { pointInsideWall } from '../src/lib/spawnNearPeers';

/**
 * Real two-browser P2P polygon synchronization & resilience E2E test:
 *   1. Both browsers agree on identical nearby polygons (no phantom/invisible polygons).
 *   2. Non-authority browser shoots a polygon owned by the other browser:
 *      - Sees prompt local HP drop on first shot (optimistic local prediction)
 *      - Earns exact finite XP (never infinite hit-XP farming)
 *      - Both browsers converge to DEAD.
 *   3. Far-away departure & return: peer drives 300u away while the other kills a
 *      polygon, then returns and immediately sees it DEAD.
 *   4. Abrupt context close (no clean `bye`): survivor seamlessly takes over and
 *      kills a polygon previously owned by the dropped peer (zero invincible polygons).
 */

let relay: TestRelay | null = null;

test.beforeAll(async () => {
  relay = await startTestRelay(0);
});

test.afterAll(async () => {
  await relay?.stop();
});

interface EntityRow {
  entityId: string;
  kind: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  x: number;
  z: number;
  owned?: boolean;
}

async function join(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  return errors;
}

async function getEntities(page: Page): Promise<EntityRow[]> {
  return await page.evaluate(() => {
    const w = window as unknown as { __tank2tankEntities?: () => EntityRow[] };
    return typeof w.__tank2tankEntities === 'function' ? w.__tank2tankEntities() : [];
  });
}

async function getPoints(page: Page): Promise<number> {
  return await page.evaluate(() => {
    const txt = document.querySelector('[data-testid="sandbox-points-value"]')?.textContent ?? '0';
    return Number((txt.match(/\d+/) ?? ['0'])[0]);
  });
}

function pickClearFiringSpot(tx: number, tz: number): [number, number] {
  const walls = getChunksAround(tx, tz, 1).flatMap(([cx, cz]) => getChunkWalls(cx, cz));
  const dirs: ReadonlyArray<[number, number]> = [
    [-4.5, 0],
    [4.5, 0],
    [0, -4.5],
    [0, 4.5],
    [-3.5, -3.5],
    [3.5, 3.5],
    [-3.5, 3.5],
    [3.5, -3.5],
  ];
  for (const [dx, dz] of dirs) {
    let blocked = false;
    for (const frac of [0.35, 0.65, 1.0]) {
      if (pointInsideWall(tx + dx * frac, tz + dz * frac, walls, 1.2)) {
        blocked = true;
        break;
      }
    }
    if (!blocked) return [tx + dx, tz + dz];
  }
  return [tx - 4.5, tz];
}

async function shootPolygonToDeath(page: Page, entityId: string, maxShots = 14) {
  let firstShotHpBefore: number | null = null;
  let firstShotHpAfter: number | null = null;
  let shots = 0;
  const ptsBefore = await getPoints(page);

  for (let s = 0; s < maxShots; s++) {
    const ent = (await getEntities(page)).find((e) => e.entityId === entityId) ?? null;
    if (!ent || !ent.alive) break;
    if (firstShotHpBefore === null) firstShotHpBefore = ent.hp;

    const [sx, sz] = pickClearFiringSpot(ent.x, ent.z);
    await page.evaluate(
      ([x, z]) => {
        (window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => void })
          .__tank2tankTeleport?.(x, 0.5, z);
      },
      [sx, sz] as const,
    );
    await page.waitForTimeout(s === 0 ? 700 : 350);

    const px = await page.evaluate((id) => {
      const w = window as unknown as {
        __tank2tankEntities?: () => EntityRow[];
        __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number } | null;
      };
      const e = (w.__tank2tankEntities?.() ?? []).find((row) => row.entityId === id);
      if (!e || typeof w.__tank2tankProject !== 'function') return null;
      return w.__tank2tankProject(e.x, 0.5, e.z);
    }, entityId);

    if (px && Number.isFinite(px.x) && Number.isFinite(px.y)) {
      await page.mouse.move(px.x, px.y);
      await page.waitForTimeout(s === 0 ? 1100 : 500);
      await page.mouse.down();
      await page.waitForTimeout(120);
      await page.mouse.up();
      shots += 1;
      await page.waitForTimeout(850);
      if (firstShotHpAfter === null) {
        const after1 = (await getEntities(page)).find((e) => e.entityId === entityId) ?? null;
        firstShotHpAfter = after1 ? after1.hp : 0;
      }
    }
  }

  const finalEnt = (await getEntities(page)).find((e) => e.entityId === entityId) ?? null;
  const ptsAfter = await getPoints(page);
  return {
    shots,
    firstShotHpBefore,
    firstShotHpAfter,
    finalAlive: finalEnt?.alive ?? false,
    finalHp: finalEnt?.hp ?? 0,
    ptsBefore,
    ptsAfter,
  };
}

test('polygons stay synchronized across non-authority kills, leave/return, and abrupt disconnects', async ({ browser }) => {
  test.setTimeout(300_000);
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  const errorsA = await join(pageA, 'SyncAlpha');
  const errorsB = await join(pageB, 'SyncBravo');

  try {
    // 1. Discover each other over libp2p
    await expect.poll(async () => {
      const [ra, rb] = await Promise.all([
        pageA.getByTestId('remote-count').innerText().catch(() => '0'),
        pageB.getByTestId('remote-count').innerText().catch(() => '0'),
      ]);
      return Number(ra) >= 1 && Number(rb) >= 1;
    }, { timeout: 60_000, intervals: [1000] }).toBe(true);

    // Park both peers near origin so they share chunk (0,0)
    await pageA.evaluate(() => (window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => void }).__tank2tankTeleport?.(0, 0.5, 0));
    await pageB.evaluate(() => (window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => void }).__tank2tankTeleport?.(10, 0.5, 0));

    // 2. Both browsers must see the exact same alive polygons in chunk-0-0
    let targetForNonAuth: { entityId: string; shooter: 'A' | 'B' } | null = null;
    await expect.poll(async () => {
      const [ea, eb] = await Promise.all([getEntities(pageA), getEntities(pageB)]);
      const polyA = ea.filter((e) => e.kind === 'polygon' && e.alive && e.entityId.startsWith('chunk-0-0-'));
      const polyB = eb.filter((e) => e.kind === 'polygon' && e.alive && e.entityId.startsWith('chunk-0-0-'));
      const idsA = polyA.map((e) => e.entityId).sort();
      const idsB = polyB.map((e) => e.entityId).sort();
      if (idsA.length >= 2 && JSON.stringify(idsA) === JSON.stringify(idsB)) {
        const nonAuthA = polyA.find((e) => e.owned === false);
        const nonAuthB = polyB.find((e) => e.owned === false);
        if (nonAuthA) targetForNonAuth = { entityId: nonAuthA.entityId, shooter: 'A' };
        else if (nonAuthB) targetForNonAuth = { entityId: nonAuthB.entityId, shooter: 'B' };
        return targetForNonAuth !== null;
      }
      return false;
    }, { timeout: 25_000, intervals: [1000] }).toBe(true);

    // 3. Non-authority peer shoots & kills the polygon with prompt local HP drop and finite XP
    const shooterPage = targetForNonAuth!.shooter === 'A' ? pageA : pageB;
    const authPage = targetForNonAuth!.shooter === 'A' ? pageB : pageA;
    const shotRes = await shootPolygonToDeath(shooterPage, targetForNonAuth!.entityId, 12);
    expect(shotRes.firstShotHpBefore).not.toBeNull();
    expect(shotRes.firstShotHpAfter).toBeLessThan(shotRes.firstShotHpBefore!);
    expect(shotRes.finalAlive).toBe(false);
    expect(shotRes.ptsAfter).toBeGreaterThan(shotRes.ptsBefore);
    expect(shotRes.ptsAfter - shotRes.ptsBefore).toBeLessThan(300);

    // Authority peer converges to DEAD
    await expect.poll(async () => {
      const e = (await getEntities(authPage)).find((row) => row.entityId === targetForNonAuth!.entityId);
      return !e || !e.alive;
    }, { timeout: 15_000, intervals: [500] }).toBe(true);

    // 4. Far-away departure & return: B drives to (300, 0) while A kills another polygon, then B returns
    await pageB.evaluate(() => (window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => void }).__tank2tankTeleport?.(300, 0.5, 0));
    await pageB.waitForTimeout(2000);
    const leavePoly = (await getEntities(pageA)).find(
      (e) => e.kind === 'polygon' && e.alive && Math.hypot(e.x, e.z) < 55,
    );
    expect(leavePoly).toBeDefined();
    const leaveKill = await shootPolygonToDeath(pageA, leavePoly!.entityId, 14);
    expect(leaveKill.finalAlive).toBe(false);

    // B returns to (0, 0) and must immediately see leavePoly as DEAD
    await pageB.evaluate(() => (window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => void }).__tank2tankTeleport?.(0, 0.5, 0));
    await expect.poll(async () => {
      const e = (await getEntities(pageB)).find((row) => row.entityId === leavePoly!.entityId);
      return !e || !e.alive;
    }, { timeout: 15_000, intervals: [500] }).toBe(true);

    // 5. Abrupt disconnect: pick a polygon owned by B (so A is non-authority), kill B's context abruptly
    let bOwnedId: string | null = null;
    await expect.poll(async () => {
      const ea = await getEntities(pageA);
      const found = ea.find((e) => e.kind === 'polygon' && e.alive && e.owned === false && Math.hypot(e.x, e.z) < 75);
      if (found) bOwnedId = found.entityId;
      return bOwnedId !== null;
    }, { timeout: 15_000, intervals: [500] }).toBe(true);

    await ctxB.close();
    const postDropRes = await shootPolygonToDeath(pageA, bOwnedId!, 14);
    expect(postDropRes.firstShotHpBefore).not.toBeNull();
    expect(postDropRes.firstShotHpAfter).toBeLessThan(postDropRes.firstShotHpBefore!);
    expect(postDropRes.finalAlive).toBe(false);

    expect(realE2eErrors(errorsA)).toEqual([]);
    expect(realE2eErrors(errorsB)).toEqual([]);
  } finally {
    await ctxA.close().catch(() => undefined);
    await ctxB.close().catch(() => undefined);
  }
});
