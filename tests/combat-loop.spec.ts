import { expect, test } from '@playwright/test';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { realConsoleErrors } from './e2e-errors';

// Combat-loop E2E (QA @4157c6b residual "destroyed-tank ease not
// E2E-exercised"): the smoke spec only proves a shell EXISTS after
// firing. This spec drives the full local loop against the east-avenue
// training dummy (Range Orange):
//   hit (scoreboard HP drops) -> kill (💀 + kill feed + kills=1) ->
//   respawn (dummy alive again at full HP under the same row).
// Steering/aiming are closed-loop on live world state via the
// __tank2tank* diagnostic surfaces (player pose, dummy pos, camera
// projection) — no guessed screen coordinates or key timings. The
// dummy sits ~18u east of spawn, outside the pulled-back 45° frame's
// clean pan reach, so the test first drives toward it (turning with
// A/D toward the hull-yaw error) until it projects on-screen.

let relay: TestRelay | null = null;

test.beforeAll(async () => {
  // Port 0 (BUG-16): combat-loop was the last spec still pinning a fixed
  // relay port (14003), colliding with concurrent worktree agents.
  relay = await startTestRelay();
});

test.afterAll(async () => {
  await relay?.stop();
});

const DUMMY = 'Range Orange'; // [18, 0.5, 3] on the east training avenue

type Pose = { x: number; z: number; hullYaw: number };
type Pt = { x: number; y: number; z: number };

test('hit -> kill -> respawn against the training dummy, zero page errors', async ({ page }) => {
  // Drive+turn+aimed-kill under SwiftShader on a loaded host exceeds
  // the suite's 120s default (see run history) — this one loop gets 5min.
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('QA Tank');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  await page.waitForTimeout(3500);

  const pose = (): Promise<Pose | null> =>
    page.evaluate(() => {
      const w = window as unknown as { __tank2tankPlayerPose?: () => Pose | null };
      return w.__tank2tankPlayerPose?.() ?? null;
    });
  const dummyPos = (): Promise<{ x: number; z: number } | null> =>
    page.evaluate(() => {
      const w = window as unknown as { __tank2tankDummyPos?: () => { x: number; z: number } | null };
      return w.__tank2tankDummyPos?.() ?? null;
    });
  const projectDummy = async (): Promise<Pt | null> =>
    page.evaluate(() => {
      const w = window as unknown as {
        __tank2tankProject?: (x: number, y: number, z: number) => Pt;
        __tank2tankDummyPos?: () => { x: number; z: number } | null;
      };
      const pos = w.__tank2tankDummyPos?.();
      const px = pos ? w.__tank2tankProject?.(pos.x, 0.5, pos.z) : undefined;
      return px ?? null;
    });

  const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  // SIGN: getHullYaw = atan2(fwd.x, fwd.z) with fwd = local -Z under the
  // hull quaternion. For rotation.y=θ, fwd = (−sinθ, 0, −cosθ), so
  // hullYaw = θ+π (wrapped) and driving forward moves along
  // (sin hullYaw, cos hullYaw) — the convention remoteWorld
  // extrapolation uses. Heading toward a target in THIS convention is
  // atan2(−dx, −dz). atan2(dx,dz) drives 180° away (two failed runs
  // drove north/north-west past the dummy).
  const desiredYaw = (from: { x: number; z: number }, to: { x: number; z: number }) =>
    Math.atan2(-(to.x - from.x), -(to.z - from.z));

  // Turn-in-place to face EAST, then drive the clear avenue.
  // Drive-while-turning pure pursuit failed repeatedly: the spawn
  // plaza is ringed by maze walls just outside the 10u clear radius,
  // and a north-facing tank pinned itself against the ring wall
  // (z stuck at −10.2..−12, x frozen) while steering pulses at
  // SwiftShader frame rates barely nudged yaw. Turning in place has
  // no wall contact, and the east avenue (x∈(−4,26), z∈(−1,7) always
  // open) is the guaranteed-clear route to the dummy at (18, 3).
  // East in this convention: forward=(sin yaw, cos yaw)=(+1,0) ⇒
  // yaw=+π/2. The A/D→yaw sign is calibrated EMPIRICALLY in place
  // (probe each key 600ms, keep the larger |Δyaw|), because the
  // torque→yaw sign depends on the Rapier rotation convention.
  const steerKeyFor = (sign: number, posKey: string) =>
    sign > 0 ? posKey : posKey === 'a' ? 'd' : 'a';
  let steerPositiveErrKey = 'a';
  {
    await page.waitForTimeout(1200); // physics settled at spawn
    let bestDy = 0;
    for (const probeKey of ['a', 'd']) {
      const before = await pose();
      await page.keyboard.down(probeKey);
      await page.waitForTimeout(700);
      await page.keyboard.up(probeKey);
      await page.waitForTimeout(400);
      const after = await pose();
      if (before && after) {
        const dyaw = wrapAngle(after.hullYaw - before.hullYaw);
        if (Math.abs(dyaw) > Math.abs(bestDy)) {
          bestDy = dyaw;
          steerPositiveErrKey = dyaw > 0 ? probeKey : probeKey === 'a' ? 'd' : 'a';
        }
      }
    }
  }
  // Rotate in place until facing east (yaw ≈ +π/2), max ~20s.
  const turnDeadline = Date.now() + 20_000;
  while (Date.now() < turnDeadline) {
    const p = await pose();
    if (!p) break;
    const err = wrapAngle(Math.PI / 2 - p.hullYaw);
    if (Math.abs(err) < 0.12) break;
    const key = steerKeyFor(Math.sign(err), steerPositiveErrKey);
    await page.keyboard.down(key);
    await page.waitForTimeout(300);
    await page.keyboard.up(key);
    await page.waitForTimeout(200);
  }
  const driveDeadline = Date.now() + 40_000;
  let onScreen = false;
  await page.keyboard.down('w');
  while (Date.now() < driveDeadline) {
    const px = await projectDummy();
    if (px && px.x > 80 && px.x < 1200 && px.y > 80 && px.y < 720) {
      onScreen = true;
      break;
    }
    const p = await pose();
    const d = await dummyPos();
    if (p && d) {
      // Phase 1: until x within 3u of dummy.x, hold east. Phase 2:
      // pure pursuit of the dummy bearing.
      const targetYaw = Math.abs(p.x - d.x) > 3 ? Math.PI / 2 : desiredYaw(p, d);
      const err = wrapAngle(targetYaw - p.hullYaw);
      if (Math.abs(err) > 0.18) {
        const key = steerKeyFor(Math.sign(err), steerPositiveErrKey);
        await page.keyboard.down(key);
        await page.waitForTimeout(300);
        await page.keyboard.up(key);
      }
    }
    await page.waitForTimeout(300);
  }
  await page.keyboard.up('w');
  await page.waitForTimeout(600);
  const pxAfterDrive = await projectDummy();
  expect(
    onScreen || (pxAfterDrive && pxAfterDrive.x > 0 && pxAfterDrive.x < 1280 && pxAfterDrive.y > 0 && pxAfterDrive.y < 800),
    `dummy never came on-screen; px=${JSON.stringify(pxAfterDrive)} pose=${JSON.stringify(await pose())}`,
  ).toBeTruthy();

  // ---- Aim + fire bursts until the dummy's HP moves ----
  // Single settle (proven): one long wait lets BOTH the camera pan
  // (exp. damping ~4.3/s) and the turret swing (π/2 rad/s) converge;
  // repeated re-centring chases the pan and starves the turret.
  const fireAtDummy = async () => {
    const px = await projectDummy();
    if (!px) return false;
    await page.mouse.move(px.x, px.y);
    await page.waitForTimeout(2500);
    const steady = await projectDummy();
    if (steady) await page.mouse.move(steady.x, steady.y);
    await page.waitForTimeout(800);
    await page.mouse.down();
    await page.waitForTimeout(120);
    await page.mouse.up();
    return true;
  };

  const dummyRow = page.locator(`[data-testid="scoreboard"] [data-player="${DUMMY}"]`);
  await expect(dummyRow).toBeAttached({ timeout: 30_000 });

  expect(await fireAtDummy(), 'projection surface never became ready').toBe(true);
  let hpNow = Number(await dummyRow.getAttribute('data-hp'));
  for (let burst = 0; burst < 5 && hpNow >= 100; burst++) {
    await page.waitForTimeout(1200);
    await fireAtDummy();
    await page.waitForTimeout(900);
    hpNow = Number(await dummyRow.getAttribute('data-hp'));
  }
  if (hpNow >= 100) {
    const d = {
      pose: await pose(),
      dummy: await dummyPos(),
      px: await projectDummy(),
      shellCount: await page.getByTestId('shell-count').textContent(),
    };
    throw new Error(`dummy HP never dropped after aimed bursts; diag=${JSON.stringify(d)}`);
  }
  // Sanity only, NOT a hard assert (BUG-22 sibling race, seen at
  // load ~18 this run): under load each burst stretches to ~6s, so
  // the hit bursts can themselves kill the dummy (alive=0, 💀) before
  // this line — failing here would discard a proven hit+kill. The HP
  // drop above is the hit proof; the kill loop below re-kills the
  // respawned dummy and its observer captures that feed line.
  void (await dummyRow.getAttribute('data-alive'));

  // ---- Kill: keep firing until the dummy dies ----
  // Race (proven by failure @load-13): RESPAWN_DELAY=2.5s is SHORTER
  // than one full fireAtDummy cycle (~4s), so a kill can land and the
  // dummy respawn UNSEEN between loop-top checks — worst case we then
  // observe alive=0, poll data-hp with the 5s default, and read 100
  // (already respawned). Aim is converged by now (tank, camera pan and
  // turret all settled; dummy parked), so quick shots + 250ms polls of
  // alive/kills between bursts catch the 2.5s dead window. The kills
  // counter increment is the persistent backstop record of the kill.
  const localRow = page.locator('[data-testid="scoreboard"] [data-player="QA Tank"]');
  const killsBefore = Number(await localRow.getAttribute('data-kills'));
  const quickFireAtDummy = async () => {
    const px = await projectDummy();
    if (!px) return false;
    await page.mouse.move(px.x, px.y);
    await page.waitForTimeout(400);
    const steady = await projectDummy();
    if (steady) await page.mouse.move(steady.x, steady.y);
    await page.waitForTimeout(150);
    await page.mouse.down();
    await page.waitForTimeout(100);
    await page.mouse.up();
    return true;
  };
  let observedDead = false;
  // QA BUG-22 (Lane 1): the in-poll capture below still flakes in a
  // batch under host load — between one quickFire cycle (~1s of
  // evaluate round-trips at load 10+) and the next <=250ms poll, the
  // 5s-life feed line can be born AND expire. Capture at the source
  // instead, exactly like smoke's shell observer: a MutationObserver
  // on document.body records any kill-feed-line containing
  // 'destroyed' the instant React commits it, so poll latency can
  // never lose it. Installed BEFORE the first kill-phase shot (any
  // earlier burst only wounded — hp was 100->dropped, alive still 1),
  // re-resolving lines on every mutation (feed mounts lazily) and
  // disconnecting on first sight. The persisted kills-counter poll
  // remains the backstop proof; after the loop the captured text is
  // asserted (with one bounded live poll as fallback only, never as
  // the primary capture).
  await page.evaluate(() => {
    const w = window as unknown as { __killFeedSeen: string };
    w.__killFeedSeen = '';
    const check = () => {
      if (w.__killFeedSeen) return;
      const lines = [...document.querySelectorAll('[data-testid="kill-feed-line"]')]
        .map((el) => el.textContent ?? '')
        .filter((t) => t.includes('destroyed'));
      if (lines.length) {
        w.__killFeedSeen = lines.join('\n');
        observer.disconnect();
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    check();
  });
  const killFeedSeen = (): Promise<string> =>
    page.evaluate(
      () => (window as unknown as { __killFeedSeen?: string }).__killFeedSeen ?? '',
    );
  // BUG-17 (QA @eaf3173): capture the kill-feed text in the SAME <=250ms
  // poll that observes death. The feed line lives only
  // KILL_FEED_LIFE_SECONDS=5s; under host load the old post-loop
  // `toContainText` poll started after detection lag had already eaten
  // most of that window and expired (2/2 QA failures at the old :245,
  // product kill path proven correct). Reading textContent here is
  // timeout-free, so the captured string is asserted after the loop.
  let capturedFeed = '';
  const feedTexts = async () =>
    page.getByTestId('kill-feed-line').allTextContents().catch(() => [] as string[]);
  const killDeadline = Date.now() + 90_000;
  while (!observedDead && Date.now() < killDeadline) {
    await quickFireAtDummy();
    for (let i = 0; i < 6 && !observedDead; i++) {
      // Feed capture is observer-owned now (BUG-22); this poll only
      // watches the durable alive/kills transitions.
      if ((await dummyRow.getAttribute('data-alive')) === '0') observedDead = true;
      else if (Number(await localRow.getAttribute('data-kills')) > killsBefore) observedDead = true;
      else await page.waitForTimeout(250);
    }
  }
  expect(observedDead, 'dummy never died after repeated aimed hits').toBe(true);
  // BUG-17: the old two-read `data-hp='0'` assert is dropped — hp=0 only
  // holds inside the 2.5s dead window (same transition as alive=0), so
  // under load it read 100 (already respawned) after the kill was
  // proven. The kills-counter increment + captured feed below are the
  // persistent proofs; respawn asserts cover the rest.
  capturedFeed = await killFeedSeen();
  if (!capturedFeed) {
    // Observer missed nothing if the line is still live (same-commit
    // race normal case); one short bounded poll covers it. Kept as
    // fallback only — the observer above is the primary capture.
    await expect
      .poll(async () => (await feedTexts()).join('\n'), { timeout: 5_000 })
      .toContain('destroyed');
  }
  expect(capturedFeed || (await feedTexts()).join('\n'), 'kill-feed line never appeared').toContain('destroyed');
  // ≥ killsBefore+1, not exactly 1: burst fire at the weapon cadence
  // can land a further killing shell on the respawned dummy.
  await expect
    .poll(async () => Number(await localRow.getAttribute('data-kills')), { timeout: 10_000 })
    .toBeGreaterThanOrEqual(killsBefore + 1);

  // ---- Respawn: alive again at full HP under the same identity ----
  await expect(dummyRow, 'dummy never respawned at full HP').toHaveAttribute('data-alive', '1', { timeout: 15_000 });
  await expect(dummyRow).toHaveAttribute('data-hp', '100', { timeout: 15_000 });

  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});
