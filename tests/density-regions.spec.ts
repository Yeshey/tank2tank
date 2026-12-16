import { expect, test } from '@playwright/test';
import { getChunkWalls, regionDensityForChunk, chunkOfWorld } from '../src/lib/maze';

// Visual proof of regional density (2026-12-16): teleport the solo tank
// into an `open` region and a `maze` region, screenshot both. The maze
// region must render visibly more wall length in frame than open.

test('density regions render: maze region denser than open region', async ({ browser }) => {
  test.setTimeout(240_000);
  // Pick probe chunks per class from the live generator (same seed both sides).
  const findChunk = (name: string): [number, number] => {
    for (let r = 4; r < 14; r++)
      for (let cx = -r; cx < r; cx++) for (let cz = -r; cz < r; cz++) {
        if (Math.max(Math.abs(cx), Math.abs(cz)) !== r - 1) continue;
        if (regionDensityForChunk(cx, cz).name === name) return [cx, cz];
      }
    throw new Error(`no chunk with density ${name}`);
  };
  const wallLenNear = (wx: number, wz: number) => {
    const [cx, cz] = chunkOfWorld(wx, wz);
    let len = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const w of getChunkWalls(cx + dx, cz + dz)) len += Math.max(w.size[0], w.size[2]);
    }
    return len;
  };
  const [ocx, ocz] = findChunk('open');
  const [mcx, mcz] = findChunk('maze');
  const chunkWorld = 48;
  const openAt = [(ocx + 0.5) * chunkWorld, (ocz + 0.5) * chunkWorld] as const;
  const mazeAt = [(mcx + 0.5) * chunkWorld, (mcz + 0.5) * chunkWorld] as const;
  const openLen = wallLenNear(openAt[0], openAt[1]);
  const mazeLen = wallLenNear(mazeAt[0], mazeAt[1]);
  console.log(`[density] open@${openAt} len=${openLen.toFixed(0)} maze@${mazeAt} len=${mazeLen.toFixed(0)}`);
  expect(mazeLen).toBeGreaterThan(openLen * 1.3);

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByPlaceholder('Tank Commander').fill('DensityProbe');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  // Wait for the join gate to unlock (sandbox dissolve) so teleports land in the arena.
  await page.waitForTimeout(6000);
  const teleport = async (x: number, z: number) => {
    // Probe may return boolean (stash slice) or the placed translation
    // (spatial slice) — success = either truthy shape. Retry while the
    // rigid body is mid-respawn.
    let ok: unknown = false;
    for (let i = 0; i < 10 && !ok; i++) {
      ok = await page.evaluate(([tx, tz]) => {
        const w = window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => unknown };
        return w.__tank2tankTeleport?.(tx, 1.2, tz) ?? false;
      }, [x, z] as const).catch(() => false);
      if (!ok) await page.waitForTimeout(800);
    }
    expect(ok, `teleport to ${x},${z}`).toBeTruthy();
    await page.waitForTimeout(1800); // chunk streaming settle
  };
  await teleport(openAt[0], openAt[1]);
  await page.screenshot({ path: 'docs/screenshots/density-open.png' });
  await teleport(mazeAt[0], mazeAt[1]);
  await page.screenshot({ path: 'docs/screenshots/density-maze.png' });
  expect(errors).toEqual([]);
});
