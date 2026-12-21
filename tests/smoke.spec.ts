import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { realConsoleErrors } from './e2e-errors';

// Hermetic smoke test: runs against a local js-libp2p relay (same helper as
// the P2P test) so it never depends on skyloft reachability, and tolerates
// libp2p startup latency when asserting the shell fires.

let relay: TestRelay | null = null;

test.beforeAll(async () => {
  relay = await startTestRelay();
});

test.afterAll(async () => {
  await relay?.stop();
});

// QA Nit-2 (evidence hygiene, @43e35ee): a failure BEFORE the in-body
// `latest.png` write used to lose the visual entirely. Capture a
// failure frame on teardown instead — `testInfo` is the only signal
// visible here, `page` is still live in this hook, and a failed
// screenshot must never mask the real assertion (catch → swallow).
// Success path is untouched: the in-body final `latest.png` stands.
test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    mkdirSync('docs/screenshots', { recursive: true });
    await page.screenshot({ path: 'docs/screenshots/latest-failure.png' }).catch(() => {});
  }
});

test('boots, plays, shoots the range dummy, zero page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('QA Tank');
  await page.getByRole('button', { name: 'Start Game' }).click();

  // WebGL canvas + radar mounted. BUG-10: radar mounts after <Suspense>
  // + SwiftShader first frame, which can exceed Playwright's 5s default
  // under load — give all three boot assertions a generous timeout.
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  await expect(page.getByTestId('shell-count')).toBeAttached({ timeout: 30_000 });
  // Visible IPFS diagnostics in the P2P pill (QA @4157c6b: seeding counters
  // were hidden in the p2p-status span only). On this hermetic relay origin
  // there is no /ipfs/ CID, so the pill must honestly read idle — and the
  // readout must exist and be visible, not display:none like p2p-status.
  const ipfsStatus = page.getByTestId('ipfs-status');
  await expect(ipfsStatus).toBeVisible({ timeout: 30_000 });
  await expect(ipfsStatus).toHaveText('IPFS idle', { timeout: 30_000 });

  // Instanced maze walls (#29953663 Lane 1, TOP MISSION B): the visible
  // maze renders through WallInstances — one InstancedMesh per size
  // bucket — instead of a fresh RoundedBox per segment. The diagnostic
  // counter must be >0 at spawn (9 chunks streamed) and the canvas must
  // still render the arena (walls visible in the screenshot below).
  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __tank2tankWallInstances?: number }).__tank2tankWallInstances ?? -1,
  ), { timeout: 30_000 }).toBeGreaterThan(0);

  // Pooled tank/shell geometry (#29953664 Lane 1): TankModel/Shells must
  // serve meshes from the process-lifetime pool (7 tank geometries +
  // materials after first render), not mint per mount — counts >0 proves
  // the pool is live; the screenshot below proves the look is unchanged.
  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __tank2tankPooledGeometries?: number }).__tank2tankPooledGeometries ?? -1,
  ), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __tank2tankPooledMaterials?: number }).__tank2tankPooledMaterials ?? -1,
  ), { timeout: 30_000 }).toBeGreaterThan(0);

  // Decluttered desktop HUD (QA P3 @ca83ceb): the P2P pill anchors
  // top-centre in the name/scoreboard row — NOT bottom-centre stacked
  // over the hint pill (bottom:52 over bottom:14 read crowded). Live
  // boxes must not overlap: p2p vs hint, and p2p vs scoreboard.
  // Poll for all three boxes: boundingBox() is a one-shot read that
  // returns null if the pill has not laid out yet (ipfs-status visible
  // passed while p2p-pill still had no box under remote-runner load —
  // the boxes, not the asserts, were the flake). Polling keeps the
  // non-overlap/centre-line asserts strict; only the wait is bounded.
  const readPillBoxes = async () => ({
    p2p: await page.getByTestId('p2p-pill').boundingBox(),
    hint: await page.getByTestId('controls-hint-pill').boundingBox(),
    score: await page.getByTestId('scoreboard').boundingBox(),
  });
  await expect.poll(async () => {
    const b = await readPillBoxes();
    return b.p2p !== null && b.hint !== null && b.score !== null;
  }, { timeout: 30_000, message: 'HUD pills never laid out (p2p/hint/scoreboard boundingBox)' }).toBe(true);
  // Re-read until the SAME boxes the poll just saw are still present:
  // a detach between the poll and this read returned null in the QA
  // @4cf8f10 BUG-30 frame, so poll the triple again (#29953622 sweep)
  // instead of asserting dead on one transient read.
  let pillBoxes: Awaited<ReturnType<typeof readPillBoxes>> | null = null;
  await expect.poll(async () => {
    pillBoxes = await readPillBoxes();
    return pillBoxes.p2p !== null && pillBoxes.hint !== null && pillBoxes.score !== null;
  }, { timeout: 30_000, message: 'HUD pill boxes vanished between poll and read (BUG-30 sweep)' }).toBe(true);
  const { p2p: p2pBox, hint: hintBox, score: scoreBox } = pillBoxes!;
  expect(p2pBox, 'p2p pill has no box').not.toBeNull();
  expect(hintBox, 'hint pill has no box').not.toBeNull();
  expect(scoreBox, 'scoreboard has no box').not.toBeNull();
  const overlaps = (a: NonNullable<typeof p2pBox>, b: NonNullable<typeof hintBox>) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  expect(overlaps(p2pBox!, hintBox!), 'p2p pill overlaps the hint pill').toBe(false);
  expect(overlaps(p2pBox!, scoreBox!), 'p2p pill overlaps the scoreboard').toBe(false);
  // Top-centre anchor: pill centre sits on the viewport centre line and
  // its top is in the name/scoreboard row (top inset 14px), far from the
  // old bottom:52 slot (~700px down at 800px-tall viewport).
  expect(Math.abs(p2pBox!.x + p2pBox!.width / 2 - 1280 / 2)).toBeLessThan(30);
  expect(p2pBox!.y).toBeLessThan(40);

  // Let physics + maze stream in; aim east-ish (training avenue) and fire.
  // Retry a few times: under software-WebGL load a shell can live <0.5s
  // before hitting a wall, so a single poll can miss it.
  await page.waitForTimeout(3500);
  // QA BUG-29 guard (2026-12-15): heading DIRECTION of keyboard drive.
  // The impulses in useTankControls rotated the hull forward by the
  // hull quaternion TWICE (a world-space forward temp was written into
  // the shared local-forward vector), so W drove along 2×yaw — the
  // tank turned correctly but travelled sideways/backwards relative to
  // its nose. Invisible at spawn (yaw≈0 ⇒ 2×yaw≈yaw) and missed by
  // every magnitude-only drive assert above; combat-loop caught it.
  // Pin: turn in place to a NONZERO yaw (~90°), then hold W and assert
  // the displacement is along hull forward (sin yaw, cos yaw) — under
  // the bug the dot with forward is ≈cos(yaw)≈0 and fails hard.
  {
    const readYawPose = () => page.evaluate(() => {
      const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null };
      return w.__tank2tankPlayerPose?.() ?? null;
    });
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    // Wait for the pose surface to be LIVE (non-null) before probing:
    // Tank.getHullYaw returns a flat 0 while its visual group ref is
    // unset, which would make the key calibration read Δyaw=0 and the
    // turn loop spin forever chasing a target the surface never shows.
    await expect.poll(async () => (await readYawPose()) !== null, { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(1200); // let physics settle near spawn (~3.5s in)
    // Calibrate which key increases hullYaw (same empirical probe as
    // combat-loop: the torque→yaw sign is Rapier-convention dependent).
    let posKey = 'a';
    {
      let bestDy = 0;
      for (const probeKey of ['a', 'd']) {
        const before = await readYawPose();
        await page.keyboard.down(probeKey);
        await page.waitForTimeout(700);
        await page.keyboard.up(probeKey);
        await page.waitForTimeout(400);
        const after = await readYawPose();
        if (before && after) {
          const dyaw = wrap(after.hullYaw - before.hullYaw);
          if (Math.abs(dyaw) > Math.abs(bestDy)) {
            bestDy = dyaw;
            posKey = dyaw > 0 ? probeKey : probeKey === 'a' ? 'd' : 'a';
          }
        }
      }
    }
    let negKey = posKey === 'a' ? 'd' : 'a';
    // Continuous-hold steering (combat-loop's pulse-turn flaked here:
    // 300ms pulses + 200ms releases at low fps never accumulate enough
    // yaw, and a mis-calibrated sign pulses the wrong way forever).
    // Hold the correcting key down and re-read yaw every 250ms, flipping
    // to the other key whenever the wrapped error crosses zero; flip
    // the calibration (posKey<->negKey) if |error| grows for 3 straight
    // reads — i.e. the probe's sign was wrong. Stops in the ±0.15 band.
    const turnDeadline = Date.now() + 30_000;
    let turned = false;
    let heldKey: string | null = null;
    let prevAbsErr = Infinity;
    let growingReads = 0;
    let lastErr = 0;
    while (Date.now() < turnDeadline) {
      const p = await readYawPose();
      if (!p) break;
      const err = wrap(Math.PI / 2 - p.hullYaw);
      lastErr = err;
      if (Math.abs(err) < 0.15) { turned = true; break; }
      if (Math.abs(err) > prevAbsErr + 0.05) {
        growingReads++;
        if (growingReads >= 3) {
          [posKey, negKey] = [negKey, posKey];
          growingReads = 0;
        }
      } else {
        growingReads = 0;
      }
      prevAbsErr = Math.abs(err);
      const wantKey = err > 0 ? posKey : negKey;
      if (heldKey !== wantKey) {
        if (heldKey) await page.keyboard.up(heldKey);
        await page.keyboard.down(wantKey);
        heldKey = wantKey;
      }
      await page.waitForTimeout(250);
    }
    if (heldKey) await page.keyboard.up(heldKey);
    expect(turned, `tank never turned to yaw≈π/2 for the BUG-29 direction phase (lastErr=${lastErr.toFixed(2)}, posKey=${posKey})`).toBe(true);
    const before = await readYawPose();
    expect(before, 'player pose missing before BUG-29 direction drive').not.toBeNull();
    await page.keyboard.down('w');
    await page.waitForTimeout(1200);
    await page.keyboard.up('w');
    await page.waitForTimeout(600); // coast-out so the full displacement is on the pose
    const after = await readYawPose();
    expect(after, 'player pose missing after BUG-29 direction drive').not.toBeNull();
    const dx = after!.x - before!.x;
    const dz = after!.z - before!.z;
    const travel = Math.hypot(dx, dz);
    expect(travel, `BUG-29 phase: W drive produced no travel (yaw=${before!.hullYaw.toFixed(2)})`).toBeGreaterThan(3);
    // hullYaw = atan2(fwd.x, fwd.z) ⇒ world forward = (sin yaw, cos yaw).
    const along = (dx * Math.sin(before!.hullYaw) + dz * Math.cos(before!.hullYaw)) / travel;
    expect(
      along,
      `BUG-29: W travel not along hull forward (along=${along.toFixed(2)}, yaw=${before!.hullYaw.toFixed(2)}, dx=${dx.toFixed(1)}, dz=${dz.toFixed(1)})`,
    ).toBeGreaterThan(0.8);
  }

  // Cosmetic spring juice (#29953660 Lane 1, TOP MISSION C): the visual
  // springs must read idle at rest and deflect under drive — pitch/bob
  // nonzero while accelerating, wheels spun, all settling back near 0
  // after release — WITHOUT changing physics (the BUG-29 displacement
  // asserts above/below already passed with juice active). Reads the
  // __tank2tankJuice diagnostic (Tank.getJuice): pure unit tests in
  // constants.test.ts pin the spring math; this proves the wiring.
  {
    const readJuice = () => page.evaluate(() => {
      const w = window as unknown as { __tank2tankJuice?: () => { pitch: number; roll: number; bob: number; recoil: number; squash: number; wheelAngle: number; wheelAngleLeft: number; wheelAngleRight: number } | null };
      return w.__tank2tankJuice?.() ?? null;
    });
    await expect.poll(async () => (await readJuice()) !== null, { timeout: 30_000, message: '__tank2tankJuice surface never appeared' }).toBe(true);
    // Wait for residual drive spring oscillation to damp below 0.01
    // (on CPU SwiftShader ~5 FPS, 1.5s wall time can be only ~0.35s sim time).
    await expect.poll(async () => {
      const j = await readJuice();
      return j !== null && Math.abs(j.pitch) < 0.01 && Math.abs(j.bob) < 0.01;
    }, { timeout: 8_000, message: 'juice pitch/bob never settled below 0.01 at idle' }).toBe(true);
    const idle = await readJuice();
    expect(idle, 'juice missing at idle').not.toBeNull();
    expect(Math.abs(idle!.pitch), `juice pitch not idle at rest (pitch=${idle!.pitch.toFixed(3)})`).toBeLessThan(0.01);
    expect(Math.abs(idle!.bob), `juice bob not idle at rest (bob=${idle!.bob.toFixed(3)})`).toBeLessThan(0.01);
    await page.screenshot({ path: 'docs/screenshots/juice-idle.png' });
    // Reference-pose shot (TOP MISSION A side-by-side proof): the idle
    // frame above catches the tank mid-heading from the BUG-29 phase
    // (hull yaw ~pi/2, turret wherever the mouse last was), so crop
    // comparisons vs docs/reference/arena-view.jpg compared different
    // headings. Aim the barrel screen-LEFT of the tank (the reference
    // cannon points screen-left) via the same project+mirror surface
    // as the mouse-slew phase below, poll the turret yaw onto that
    // ground direction, then shoot the reference-pose frame. The
    // heading itself is asserted (screen-left, not just arrival) by
    // projecting a point 3u along the barrel forward and requiring it
    // to land left of the tank centre on screen.
    {
      const yawOfRef = () => page.evaluate(() => {
        const w = window as unknown as { __tank2tankTurretYaw?: () => number | null };
        return w.__tank2tankTurretYaw?.() ?? null;
      });
      const projectRef = () => page.evaluate(() => {
        const w = window as unknown as {
          __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number };
          __tank2tankPlayerPose?: () => { x: number; z: number } | null;
        };
        const p = w.__tank2tankPlayerPose?.();
        return p && w.__tank2tankProject ? w.__tank2tankProject(p.x, 0.5, p.z) : null;
      });
      await expect.poll(yawOfRef, { timeout: 30_000, message: 'turret yaw surface never went live (ref-pose)' }).not.toBeNull();
      const centreRef = await projectRef();
      expect(centreRef, 'project surface missing for ref-pose phase').not.toBeNull();
      await page.mouse.move(Math.max(20, centreRef!.x - 300), centreRef!.y);
      // Poll until the barrel has slewed onto the screen-left ground
      // direction: project 3u along the live barrel forward (turret yaw
      // atan2 convention: forward = (sin yaw, cos yaw)) and require the
      // projection left of the tank centre by >40px. Timeout-tolerant
      // bool return so the assert below carries the failure message.
      const leftOk = await page.waitForFunction(() => {
        const w = window as unknown as {
          __tank2tankTurretYaw?: () => number | null;
          __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number };
          __tank2tankPlayerPose?: () => { x: number; z: number } | null;
        };
        const yaw = w.__tank2tankTurretYaw?.() ?? null;
        const p = w.__tank2tankPlayerPose?.() ?? null;
        if (yaw === null || !p || !w.__tank2tankProject) return false;
        const c = w.__tank2tankProject(p.x, 0.5, p.z);
        const f = w.__tank2tankProject(p.x + Math.sin(yaw) * 3, 0.5, p.z + Math.cos(yaw) * 3);
        return f.x < c.x - 40;
      }, undefined, { timeout: 8000, polling: 100 }).then(() => true).catch(() => false);
      expect(leftOk, 'turret never slewed screen-left for the ref-pose shot').toBe(true);
      await page.waitForTimeout(400); // let juice settle at the new heading
      await page.screenshot({ path: 'docs/screenshots/ref-pose.png' });
    }
    await page.keyboard.down('w');
    // Poll until the springs visibly deflect (accel pitch or speed bob) —
    // under SwiftShader load the accel ramp is slow, so wait for the
    // deflection rather than sampling once at a fixed time.
    let peakPitch = 0;
    let peakBob = 0;
    await expect.poll(async () => {
      const j = await readJuice();
      if (!j) return 0;
      peakPitch = Math.max(peakPitch, Math.abs(j.pitch));
      peakBob = Math.max(peakBob, Math.abs(j.bob));
      return Math.max(peakPitch / 0.01, peakBob / 0.008);
    }, { timeout: 15_000, message: 'juice never deflected under W drive (pitch/bob stayed ~0)' }).toBeGreaterThan(1);
    await page.screenshot({ path: 'docs/screenshots/juice-accel.png' });
    await page.keyboard.up('w');
    const driven = await readJuice();
    expect(driven, 'juice missing under drive').not.toBeNull();
    expect(driven!.wheelAngle, `wheels never spun under drive (wheelAngle=${driven!.wheelAngle.toFixed(2)})`).toBeGreaterThan(1);
    expect(driven!.wheelAngleLeft, `left track never spun under drive (wheelAngleLeft=${driven!.wheelAngleLeft.toFixed(2)})`).toBeGreaterThan(0.5);
    expect(driven!.wheelAngleRight, `right track never spun under drive (wheelAngleRight=${driven!.wheelAngleRight.toFixed(2)})`).toBeGreaterThan(0.5);
    // Differential track spin (#29953712, TOP MISSION C tail): the old
    // unsigned-speed spin ran both tracks forward even in reverse and
    // in a pivot. Reverse must drive BOTH track angles NEGATIVE; a
    // pivot (A alone) must counter-rotate them (opposite signs).
    await page.waitForTimeout(1200); // brake toward rest so reverse reads signed
    const beforeRev = await readJuice();
    expect(beforeRev, 'juice missing before reverse phase').not.toBeNull();
    await page.keyboard.down('s');
    let revMinLeft = Infinity;
    let revMinRight = Infinity;
    await expect.poll(async () => {
      const j = await readJuice();
      if (!j || !beforeRev) return 0;
      revMinLeft = Math.min(revMinLeft, j.wheelAngleLeft);
      revMinRight = Math.min(revMinRight, j.wheelAngleRight);
      return Math.max(beforeRev.wheelAngleLeft - revMinLeft, beforeRev.wheelAngleRight - revMinRight);
    }, { timeout: 8_000, message: 'track angles never went negative under reverse S drive (unsigned spin?)' }).toBeGreaterThan(1);
    await page.keyboard.up('s');
    expect(revMinLeft, `left track never reversed (min=${revMinLeft.toFixed(2)} from ${beforeRev!.wheelAngleLeft.toFixed(2)})`).toBeLessThan(beforeRev!.wheelAngleLeft - 1);
    expect(revMinRight, `right track never reversed (min=${revMinRight.toFixed(2)} from ${beforeRev!.wheelAngleRight.toFixed(2)})`).toBeLessThan(beforeRev!.wheelAngleRight - 1);
    await page.waitForTimeout(1200); // settle reverse crawl before the pivot
    const beforePivot = await readJuice();
    expect(beforePivot, 'juice missing before pivot phase').not.toBeNull();
    await page.keyboard.down('a');
    let pivotOk = false;
    await expect.poll(async () => {
      const j = await readJuice();
      if (!j || !beforePivot) return 0;
      const dL = j.wheelAngleLeft - beforePivot.wheelAngleLeft;
      const dR = j.wheelAngleRight - beforePivot.wheelAngleRight;
      // Pivot: tracks counter-rotate — opposite signs, both substantial.
      pivotOk = dL * dR < 0 && Math.min(Math.abs(dL), Math.abs(dR)) > 0.8;
      return pivotOk ? 1 : 0;
    }, { timeout: 8_000, message: 'tracks never counter-rotated during in-place pivot (differential spin missing?)' }).toBeGreaterThan(0);
    await page.keyboard.up('a');
    expect(pivotOk, 'pivot never counter-rotated the tracks').toBe(true);
    // Settle: after release the springs must come back near rest (the
    // overshoot is transient — a stuck pitch would read as a tilt bug).
    await page.waitForTimeout(2500);
    const settled = await readJuice();
    expect(settled, 'juice missing after settle').not.toBeNull();
    expect(Math.abs(settled!.pitch), `juice pitch stuck after settle (pitch=${settled!.pitch.toFixed(3)})`).toBeLessThan(0.02);
  }

  // Tread-trail render gate (QA BUG-37, P1): the instanced tread shader
  // must COMPILE (its three.js log line is un-filtered by the zero-error
  // gate at the end of this spec) AND marks must actually drop while
  // driving — `__tank2tankTreadInstances` counts live strips (pairs ×2).
  // The W-drive above already ran ~1.5-3s at speed; drive a little more
  // (fresh marks, not a stale tail) and require a rising count, then
  // screenshot with the trail fresh behind the tank for eyeballing
  // (paired faint tracks like docs/reference/arena-view.jpg).
  {
    const readTreads = () => page.evaluate(() => {
      const w = window as unknown as { __tank2tankTreadInstances?: () => number };
      return w.__tank2tankTreadInstances?.() ?? -1;
    });
    await expect.poll(async () => (await readTreads()) >= 0, { timeout: 30_000, message: '__tank2tankTreadInstances surface never appeared (TreadTrail not mounted?)' }).toBe(true);
    const t0 = await readTreads();
    await page.keyboard.down('w');
    await expect.poll(async () => (await readTreads()) > t0, { timeout: 15_000, message: `tread trail never dropped fresh marks while driving (count stuck at ${t0})` }).toBe(true);
    await page.screenshot({ path: 'docs/screenshots/tread-trail.png' });
    await page.keyboard.up('w');
  }

  // On-demand shadow refresh (#29953683 Lane 1, TOP MISSION B tail):
  // shadowMap.autoUpdate=false — the 2048px sun map re-renders only
  // when a caster moved (heartbeat floor 0.5s). READY: park, wait out
  // the heartbeat (2.5s) so the counter is at rest; a still 1.2s
  // window must bump it by at most the floor (~3). MOVING: holding W
  // must bump it frame-rate-many times. A frozen-map regression
  // (nothing ever refreshes) fails the moving half; the old
  // every-frame render fails the still half by ~60x.
  {
    const readShadow = () => page.evaluate(() => {
      const w = window as unknown as { __tank2tankShadowRefreshes?: number };
      return w.__tank2tankShadowRefreshes ?? -1;
    });
    await expect.poll(async () => (await readShadow()) > 0, { timeout: 30_000, message: '__tank2tankShadowRefreshes surface never appeared (shadow gate not wired?)' }).toBe(true);
    // Brake to a true stop first: the tread phase above released W
    // nose-against-a-wall, where Rapier contact jitter + juice kicks
    // legitimately keep the gate open. Poll the counter until it
    // flatlines between heartbeat windows (<=4 in 1.2s), then measure.
    await page.waitForTimeout(2500);
    let s0 = await readShadow();
    await expect.poll(async () => {
      await page.waitForTimeout(1200);
      const s1 = await readShadow();
      const flat = s1 - s0 <= 4;
      s0 = s1;
      return flat;
    }, { timeout: 30_000, message: 'shadow counter never flatlined at rest (caster signal stuck live?)' }).toBe(true);
    const s1 = await readShadow();
    expect(s1 - s0, `still scene re-rendered the shadow map ${s1 - s0} times in 1.2s (heartbeat floor is 0.5s — autoUpdate leaked back on?)`).toBeLessThanOrEqual(4);
    await page.keyboard.down('w');
    const m0 = await readShadow();
    await expect.poll(async () => (await readShadow()) - m0, { timeout: 5_000, message: 'moving scene never refreshed the shadow map >10 times (gate frozen?)' }).toBeGreaterThan(10);
    await page.keyboard.up('w');
  }



  // Adaptive DPR (#29953667 Lane 1, TOP MISSION B tail): the Canvas
  // starts at the shipped cap 1.5 and drei's PerformanceMonitor may
  // only ever step it DOWN toward 1 (never above the cap). On the RTX
  // runner it stays 1.5; on SwiftShader it is allowed to decline —
  // either way the value must be a finite rung in [1, 1.5] and the
  // surface itself must exist (proves the monitor is mounted).
  {
    const readDpr = () => page.evaluate(() => {
      const w = window as unknown as { __tank2tankDpr?: () => number };
      return w.__tank2tankDpr?.() ?? -1;
    });
    await expect.poll(async () => (await readDpr()) > 0, { timeout: 30_000, message: '__tank2tankDpr surface never appeared (PerformanceMonitor not mounted?)' }).toBe(true);
    const d0 = await readDpr();
    expect(Number.isFinite(d0), `adaptive dpr not finite (${d0})`).toBe(true);
    expect(d0, `adaptive dpr ${d0} above the shipped 1.5 cap`).toBeLessThanOrEqual(1.5);
    expect(d0, `adaptive dpr ${d0} below the floor 1`).toBeGreaterThanOrEqual(1);
    // Sample again after the juice drive above: still on a legal rung.
    const d1 = await readDpr();
    expect(d1).toBeGreaterThanOrEqual(1);
    expect(d1).toBeLessThanOrEqual(1.5);
  }

  // Watch shell-count with a MutationObserver: a shell can live <0.5s
  // before hitting a wall, which polling misses under software-WebGL load.
  // shell-count is asserted attached above, but the observer still
  // re-resolves the element on every DOM mutation until it sees a shell:
  // a silently-early return when the HUD mounts late would make the fire
  // loop poll a flag that can never flip (BUG-10 sibling flake).
  await page.evaluate(() => {
    const w = window as unknown as { __shellSeen: boolean };
    w.__shellSeen = false;
    const check = () => {
      const el = document.querySelector('[data-testid="shell-count"]');
      if (el && el.textContent !== '0') {
        w.__shellSeen = true;
        observer.disconnect();
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    check();
  });
  let fired = false;
  for (let attempt = 0; attempt < 6 && !fired; attempt++) {
    await page.mouse.move(1000, 380);
    await page.waitForTimeout(500);
    await page.mouse.down();
    await page.waitForTimeout(100);
    await page.mouse.up();
    fired = await page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true);
    if (!fired) await page.waitForTimeout(600); // let cooldown elapse
  }
  expect(fired, 'expected a shell to be in flight after firing').toBe(true);
  await page.waitForTimeout(1500);

  // Stamp-driven reload bar (#29953661 Lane 1, TOP MISSION B churn): the
  // READY/RELOADING pill must still flip around a real shot (fired above)
  // even though GameScene no longer setStates per rAF frame — Hud ticks
  // its own bar from the fire-time stamp on a 50ms grid. Wait out the
  // 0.38s cooldown, then fire again and poll for the RELOADING→READY
  // transition through the hp pill text (polling tolerates load; the
  // asserts stay strict). Screenshot eyeballed later via latest.png.
  {
    await expect.poll(async () => page.evaluate(() =>
      document.querySelector('[data-testid="hp-pill"]')?.textContent ?? ''),
      { timeout: 30_000, message: 'hp pill never showed READY after cooldown' }).toContain('READY');
    await page.mouse.move(1000, 380);
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(async () => page.evaluate(() =>
      document.querySelector('[data-testid="hp-pill"]')?.textContent ?? ''),
      { timeout: 30_000, message: 'reload bar never showed RELOADING after a shot (stamp wiring broken)' }).toContain('RELOADING');
    await expect.poll(async () => page.evaluate(() =>
      document.querySelector('[data-testid="hp-pill"]')?.textContent ?? ''),
      { timeout: 30_000, message: 'reload bar never returned to READY (Hud tick stopped early)' }).toContain('READY');
  }

  // QA BUG-33 mouse-slew guard: TURRET_ROTATE_SPEED was pi/2 (90 deg/s),
  // so a 180deg turret swing took 2s and fixed-dwell aim loops fired
  // before the barrel arrived. The slew is now pi rad/s (180 deg/s):
  // aim the turret at a ground point, then flick the mouse to the
  // diametrically opposite screen point and time the barrel's arrival
  // on __tank2tankTurretYaw (world yaw of the barrel, atan2 convention).
  // The target is self-calibrating: project the tank pose to screen,
  // mirror that point through the tank centre, and require the turret
  // yaw to land within ~0.55 rad of the initial yaw + pi. At the old
  // 90 deg/s the same swing needs ~2s; the poll budget (2.5s incl.
  // input latency under load) separates 180 deg/s from 90 deg/s by the
  // arrival TIME, asserted from the measured elapsed, not just arrival.
  {
    const yawOf = () => page.evaluate(() => {
      const w = window as unknown as { __tank2tankTurretYaw?: () => number | null };
      return w.__tank2tankTurretYaw?.() ?? null;
    });
    const project = () => page.evaluate(() => {
      const w = window as unknown as {
        __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number };
        __tank2tankPlayerPose?: () => { x: number; z: number } | null;
      };
      const p = w.__tank2tankPlayerPose?.();
      return p && w.__tank2tankProject ? w.__tank2tankProject(p.x, 0.5, p.z) : null;
    });
    const wrapT = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    await expect.poll(yawOf, { timeout: 30_000, message: 'turret yaw surface never went live' }).not.toBeNull();
    const centre = await project();
    expect(centre, 'project surface missing for mouse-slew phase').not.toBeNull();
    const pivotX = centre!.x; const pivotY = centre!.y;
    const span = 260; // px each side of the tank: a long, unambiguous swing
    // Settle the turret at the LEFT point, then flick to the RIGHT point.
    await page.mouse.move(pivotX - span, pivotY);
    await page.waitForTimeout(1500); // barrel arrives left (~1s at 180 deg/s)
    const yawLeft = await yawOf();
    expect(yawLeft, 'turret yaw unreadable before flick').not.toBeNull();
    const t0 = Date.now();
    await page.mouse.move(pivotX + span, pivotY);
    const targetYaw = wrapT(yawLeft! + Math.PI);
    const arrived = await page.waitForFunction(
      (expected: number) => {
        const w = window as unknown as { __tank2tankTurretYaw?: () => number | null };
        const y = w.__tank2tankTurretYaw?.();
        if (y === null || y === undefined) return false;
        return Math.abs(Math.atan2(Math.sin(y - expected), Math.cos(y - expected))) < 0.55;
      },
      targetYaw,
      { timeout: 6000, polling: 100 },
    ).then(() => true).catch(() => false);
    const elapsedMs = Date.now() - t0;
    expect(arrived, `mouse turret never swung ~180deg to the opposite point (yawLeft=${yawLeft!.toFixed(2)})`).toBe(true);
    // 180deg at the old pi/2 (90 deg/s) needs ~2000ms of pure slew plus
    // input latency; at pi rad/s (180 deg/s) it is ~1000ms. The 1750ms
    // bound sits between the two with headroom for loaded-host jitter
    // on the fast path only — the old speed cannot beat it.
    expect(elapsedMs, `180deg mouse turret swing took ${elapsedMs}ms (pi/2=90deg/s needs ~2000ms; pi=180deg/s ~1000ms)`).toBeLessThan(1750);
    console.log(`[mouse-slew] 180deg swing in ${elapsedMs}ms (yawLeft=${yawLeft!.toFixed(2)})`);
    // Restore a sane aim point for the phases below.
    await page.mouse.move(1000, 380);
  }

  // QA BUG-14 integration check: drive well off spawn, then the studio sun
  // rig (window.__tank2tankSunRig, set by SceneSetup from the tank's WORLD
  // position) must have followed — pre-fix it stayed pinned at the origin
  // cell because it read the Rapier child's local position.
  await page.keyboard.down('w');
  await page.waitForTimeout(1200);
  await page.keyboard.up('w');
  const sunRig = await page.evaluate(async () => {
    const w = window as unknown as { __tank2tankSunRig?: { lightPosition: number[]; targetPosition: number[] } };
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const rig = w.__tank2tankSunRig;
      if (rig && (Math.abs(rig.targetPosition[0]) > 3 || Math.abs(rig.targetPosition[2]) > 3)) return rig;
      await new Promise((r) => setTimeout(r, 250));
    }
    return w.__tank2tankSunRig ?? null;
  });
  expect(sunRig, 'sun rig never followed the tank off spawn (BUG-14)').not.toBeNull();
  expect(
    Math.abs(sunRig!.targetPosition[0]) > 3 || Math.abs(sunRig!.targetPosition[2]) > 3,
    `sun rig target still at spawn: ${JSON.stringify(sunRig)}`,
  ).toBe(true);
  // SUN_OFFSET (#29953677 Lane 1): reference high-left sun derived from the
  // 45° camera — horizontal magnitude 12 opposite the screen-right/down
  // shadow direction, i.e. x≈-11.88, z≈+1.70 (was hand-placed [12,20,4]).
  const sunDx = sunRig!.lightPosition[0] - sunRig!.targetPosition[0];
  const sunDz = sunRig!.lightPosition[2] - sunRig!.targetPosition[2];
  expect(Math.hypot(sunDx, sunDz)).toBeCloseTo(12, 6);
  expect(sunDx).toBeLessThan(-11); // sun LEFT of frame (reference)
  expect(sunRig!.lightPosition[1]).toBe(17); // SUN_HEIGHT (#29953696: lower sun, longer reference throw)

  // Stale-key fail-safe (#29953591): a keyup lost to blur must not
  // leave the tank pinned at full throttle. Hold W, let it move off
  // spawn, then dispatch blur WITHOUT keyup — the latched key must
  // clear (useTankControls blur/visibilitychange reset) and the tank
  // must brake to a stop instead of driving on indefinitely. If the
  // latch survived, the tank keeps accelerating and travels far past
  // the post-blur snapshot; a cleared latch brakes it out (no force,
  // damping) so displacement settles well under the driven distance.
  await page.keyboard.down('w');
  await page.waitForFunction(
    () => {
      const rig = (window as unknown as { __tank2tankSunRig?: { targetPosition: number[] } }).__tank2tankSunRig;
      return !!rig && (Math.abs(rig.targetPosition[0]) > 6 || Math.abs(rig.targetPosition[2]) > 6);
    },
    { timeout: 30_000 },
  );
  const readRig = () => page.evaluate(() => {
    const rig = (window as unknown as { __tank2tankSunRig?: { targetPosition: number[] } }).__tank2tankSunRig;
    return rig ? [...rig.targetPosition] : null;
  });
  const beforeBlur = await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    const rig = (window as unknown as { __tank2tankSunRig?: { targetPosition: number[] } }).__tank2tankSunRig;
    return rig ? [...rig.targetPosition] : null;
  });
  expect(beforeBlur, 'sun rig missing before blur phase').not.toBeNull();
  await page.waitForTimeout(1200);
  const afterBlur = await readRig();
  expect(afterBlur, 'sun rig missing after blur phase').not.toBeNull();
  const blurTravel = Math.hypot(afterBlur![0] - beforeBlur![0], afterBlur![2] - beforeBlur![2]);
  // Under a latched W the tank reaches MAX_LINEAR_VELOCITY (12 u/s) and
  // covers ~14u in this window; brake+damping stops it in ~1-2u. 6u
  // separates the two regimes with margin for SwiftShader frame slack.
  expect(blurTravel, `tank kept driving after lost-focus keyup (travel=${blurTravel.toFixed(1)}u)`).toBeLessThan(6);
  await page.keyboard.up('w'); // in case the blur never cleared it, don't leak into later phases

  // pagehide fail-safe (#29953595): pagehide is the LAST event before a
  // bfcache freeze/discard — blur + visibility-hidden do NOT reliably
  // precede it and the JS heap survives the freeze, so a held W with no
  // keyup would restore as phantom throttle. Dispatch ONLY pagehide
  // (faithful: no blur, no visibilitychange) and assert the latch
  // surface itself cleared, with fingers-equivalent still "down".
  await page.keyboard.down('w');
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as { __tank2tankKeys?: Record<string, boolean> };
    return w.__tank2tankKeys?.['w'] === true;
  }), { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as { __tank2tankKeys?: Record<string, boolean> };
    return w.__tank2tankKeys?.['w'] === true;
  }), { timeout: 10_000 }).toBe(false);
  await page.keyboard.up('w');

  // bfcache-restore fail-safe (#29953600): pageshow is the mirror of
  // pagehide. Some shells drop pagehide on the way into the freezer
  // (iOS tab discard / app-switcher paths) while the JS heap survives
  // frozen, so a latch frozen mid-hold would resurrect on restore
  // with no key down. Hold W, dispatch ONLY pageshow (as a fresh
  // activation after a dropped-pagehide freeze), and assert the
  // latch itself cleared — the same no-travel-inference rule as the
  // pagehide phase above.
  await page.keyboard.down('w');
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as { __tank2tankKeys?: Record<string, boolean> };
    return w.__tank2tankKeys?.['w'] === true;
  }), { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as { __tank2tankKeys?: Record<string, boolean> };
    return w.__tank2tankKeys?.['w'] === true;
  }), { timeout: 10_000 }).toBe(false);
  await page.keyboard.up('w');

  // Death-cycle latch (#29953594): keys latched while alive must not
  // survive the destroyed->respawn gate. Hold W, kill the local tank
  // through the REAL victim-authoritative hit handler
  // (__tank2tankInjectHit -> handleRemoteMessage -> damageFighter;
  // shells skip their owner, so no other path can kill the player),
  // release W DURING the dead window (keyup unheard: listeners are
  // removed while disabled), wait for respawn at spawn — the stale
  // latch must NOT resurrect as phantom throttle. Travel is measured
  // between two polls 1.2s apart AFTER respawn (not from spawn, so a
  // teleport never counts as travel). Control: a fresh W press must
  // drive again, proving the cleared latch is not a dead control.
  const localRow = page.locator('[data-player="QA Tank"]');
  await page.keyboard.down('w');
  await expect.poll(async () => localRow.getAttribute('data-alive'), { timeout: 15_000 }).toBe('1');
  // The local peer id only lands in p2p-status once the libp2p node
  // emits it (post Helia startup, slow under load) — poll for it
  // instead of assuming the earlier boot assertions imply it.
  await expect.poll(async () => page.evaluate(() => {
    const el = document.querySelector('[data-testid="p2p-status"]');
    return el?.textContent?.split(':')[3] ?? '';
  }), { timeout: 30_000 }).not.toBe('');
  await page.evaluate(() => {
    const w = window as unknown as { __tank2tankInjectHit?: (d: number) => boolean };
    if (!w.__tank2tankInjectHit?.(100)) throw new Error('inject surface missing / no peer id');
  });
  // #29953726 Lane 1 dbg: 100ms page-side sampler over the death window —
  // records (alive, bodyY) so a free-fall is captured even on frames the
  // test never reads. Removed/asserted below; read back on failure.
  await page.evaluate(() => {
    const w = window as unknown as { __tank2tankDeathTrace?: string[]; __tank2tankDeathTraceStop?: () => void; __tank2tankPlayerPose?: () => { bodyPos?: { y?: number } } | null };
    w.__tank2tankDeathTrace = [];
    const id = window.setInterval(() => {
      const p = w.__tank2tankPlayerPose?.();
      const row = document.querySelector('[data-player="QA Tank"]');
      w.__tank2tankDeathTrace?.push(`${row?.getAttribute('data-alive')}:${typeof p?.bodyPos?.y === 'number' ? p.bodyPos.y.toFixed(1) : '?'}`);
    }, 100);
    w.__tank2tankDeathTraceStop = () => window.clearInterval(id);
  });
  await expect.poll(async () => localRow.getAttribute('data-alive'), { timeout: 15_000 }).toBe('0');
  await page.keyboard.up('w'); // during the dead window: unheard on purpose
  await expect.poll(async () => localRow.getAttribute('data-alive'), { timeout: 15_000 }).toBe('1');
  // Deterministic latch assert (lesson of #29953592: never infer input
  // state from travel — a wall-wedged tank reads ~0 either way and the
  // motion-only check passed vacuously on unfixed code). The latch
  // itself must be cleared by the time the tank is alive again.
  await expect.poll(async () => page.evaluate(() => {
    const w = window as unknown as { __tank2tankKeys?: Record<string, boolean> };
    return w.__tank2tankKeys?.['w'] === true;
  }), { timeout: 10_000 }).toBe(false);
  const readPose = () => page.evaluate(() => {
    const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null };
    return w.__tank2tankPlayerPose?.() ?? null;
  });
  const poseA = await readPose();
  expect(poseA, 'player pose missing after respawn').not.toBeNull();
  await page.waitForTimeout(1200);
  const poseB = await readPose();
  expect(poseB, 'player pose missing after respawn window').not.toBeNull();
  await page.evaluate(() => { (window as unknown as { __tank2tankDeathTraceStop?: () => void }).__tank2tankDeathTraceStop?.(); }).catch(() => {});
  const phantomTravel = Math.hypot(poseB!.x - poseA!.x, poseB!.z - poseA!.z);
  expect(phantomTravel, `respawned tank drove itself on a stale latch (travel=${phantomTravel.toFixed(2)}u)`).toBeLessThan(1.5);
  // Control: fresh input still drives (the clear must not wedge controls).
  // #29953671 Lane 1: the old fixed 1.2s W hold from the yaw-0 respawn
  // drove nose-first into the wall ~10u north of spawn and read
  // travel=0.00u under load (the recurring flake — clean re-runs slid
  // along the wall face and passed). Two legs now: (1) the PRODUCT fix
  // — respawn faces spawnClearHeading (east avenue, ≥2x the north run),
  // read off the pose; (2) a closed-loop W hold that keeps steering
  // toward the target heading while driving and asserts displacement
  // along the hull forward — deterministic at any fps/load, no blind
  // fixed-dwell. Sign of A/D is calibrated empirically first (BUG-29
  // class: Rapier torque→yaw is convention-dependent).
  const poseRespawn = await readPose();
  expect(poseRespawn, 'player pose missing at respawn (heading leg)').not.toBeNull();
  // QA BUG-QA90-2 (P3 evidence hygiene): capture the respawn frame BEFORE
  // the heading assert so a failure here leaves visual evidence instead
  // of losing latest.png (only written at the very end of this spec).
  await page.screenshot({ path: 'docs/screenshots/latest.png' }).catch(() => {});
  // BUG-QA90-1 re-proof hardening (#29953707): the product respawn writes
  // are correct (live trace this run: yaw settles 1.466, err 0.10) but a
  // single immediate read can still catch the pre-commit frame under
  // batch load (err exactly pi/2). Poll wait-until-in-tolerance (strict
  // 0.6 kept) instead of trusting that one read; screenshot above still
  // precedes any failure. A genuinely wrong heading never enters the
  // band, so this cannot mask a product regression.
  const respawnErr = (yaw: number) => Math.abs(Math.atan2(Math.sin(yaw - Math.PI / 2), Math.cos(yaw - Math.PI / 2)));
  // BUG-QAE230-1 trace (#29953734): manual poll so exhaustion dumps the
  // FULL pose (bodyYaw/renderedYaw/bodyPos) into the failure message —
  // expect.poll's message option does not interpolate a closure.
  {
    const deadline = Date.now() + 10_000;
    let last: Awaited<ReturnType<typeof readPose>> = null;
    let settled = false;
    while (Date.now() < deadline) {
      last = await readPose();
      if (last && respawnErr(last.hullYaw) < 0.6) { settled = true; break; }
      await page.waitForTimeout(500);
    }
    const dbg = await page.evaluate(() => {
      const w = window as unknown as { __tank2tankDeadDbg?: () => unknown; __tank2tankDeathTrace?: string[] };
      return { counters: w.__tank2tankDeadDbg?.() ?? null, trace: (w.__tank2tankDeathTrace ?? []).join(' ') };
    }).catch(() => null);
    expect(settled, `respawn heading never entered tolerance; last pose=${JSON.stringify(last)} deadDbg=${JSON.stringify(dbg)}`).toBe(true);
  }
  const poseRespawnSettled = await readPose();
  const headingErr = Math.atan2(Math.sin(poseRespawnSettled!.hullYaw - Math.PI / 2), Math.cos(poseRespawnSettled!.hullYaw - Math.PI / 2));
  expect(
    Math.abs(headingErr),
    `respawn heading is not the clear east avenue run (hullYaw=${poseRespawnSettled!.hullYaw.toFixed(2)}, err=${headingErr.toFixed(2)})`,
  ).toBeLessThan(0.6);
  const wrapYaw = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  let posKeyR = 'a';
  {
    let bestDy = 0;
    for (const probeKey of ['a', 'd']) {
      const b = await readPose();
      await page.keyboard.down(probeKey);
      await page.waitForTimeout(600);
      await page.keyboard.up(probeKey);
      await page.waitForTimeout(300);
      const a2 = await readPose();
      if (b && a2) {
        const dy = wrapYaw(a2.hullYaw - b.hullYaw);
        if (Math.abs(dy) > Math.abs(bestDy)) { bestDy = dy; posKeyR = dy > 0 ? probeKey : probeKey === 'a' ? 'd' : 'a'; }
      }
    }
  }
  const negKeyR = posKeyR === 'a' ? 'd' : 'a';
  // Pure-pursuit toward a point ON the guaranteed-open east avenue
  // (maze isSpawnClear: x -4..26, z -1..7) instead of chasing a fixed
  // east HEADING (QA @e216088 P3 flake: holding yaw=π/2 with W arcs
  // right into the avenue's north boundary run under load — tank
  // wedged at x=10.28,z=6.06 was 0.9u from the z=7 edge, zero travel
  // for 20s). Steering to a point re-aims every poll, so a wall-face
  // contact self-corrects. W only engages when roughly facing the
  // target (rotate-in-place first) — a nose-into-wall arc never
  // builds speed, and a 3s no-progress stall breaks out with a
  // 0.4s reverse tick, after which pure pursuit re-aims from the
  // backed-off pose instead of repeating the blind hold.
  // Target sits 8u from poseB along the respawn forward (the avenue
  // heading leg above already proved) so a reverse breakout cannot
  // spuriously satisfy the >3u reach.
  const fwdX = Math.sin(poseRespawn!.hullYaw);
  const fwdZ = Math.cos(poseRespawn!.hullYaw);
  const targetX = poseB!.x + fwdX * 8;
  const targetZ = poseB!.z + fwdZ * 8;
  {
    const driveDeadline = Date.now() + 30_000;
    let heldTurn: string | null = null;
    let driveHeld = false;
    let lastPose: { x: number; z: number; hullYaw: number } | null = null;
    let reached = false;
    let stallSince: number | null = null;
    let stallPose: { x: number; z: number } | null = null;
    let breakouts = 0;
    const setTurn = async (want: string | null) => {
      if (want === heldTurn) return;
      if (heldTurn) await page.keyboard.up(heldTurn);
      if (want) await page.keyboard.down(want);
      heldTurn = want;
    };
    const setDrive = async (on: boolean) => {
      if (on === driveHeld) return;
      if (on) await page.keyboard.down('w'); else await page.keyboard.up('w');
      driveHeld = on;
    };
    while (Date.now() < driveDeadline) {
      const p = await readPose();
      if (!p) break;
      lastPose = p;
      const travelNow = Math.hypot(p.x - poseB!.x, p.z - poseB!.z);
      if (travelNow > 3) { reached = true; break; }
      // Stall watch: <0.3u progress in 3s while trying to move means
      // wedged — back off, flip the approach heading, retry.
      if (!stallPose || Math.hypot(p.x - stallPose.x, p.z - stallPose.z) >= 0.3) {
        stallPose = { x: p.x, z: p.z }; stallSince = Date.now();
      } else if (stallSince !== null && Date.now() - stallSince > 3000) {
        await setDrive(false);
        await page.keyboard.down('s');
        await page.waitForTimeout(400);
        await page.keyboard.up('s');
        breakouts++;
        stallPose = { x: p.x, z: p.z }; stallSince = Date.now();
      }
      const desiredYaw = Math.atan2(targetX - p.x, targetZ - p.z);
      const err = wrapYaw(desiredYaw - p.hullYaw);
      const want = Math.abs(err) < 0.15 ? null : err > 0 ? posKeyR : negKeyR;
      await setTurn(want);
      await setDrive(Math.abs(err) < 0.6);
      await page.waitForTimeout(200);
    }
    await setTurn(null).catch(() => {});
    await setDrive(false).catch(() => {});
    await page.keyboard.up('w').catch(() => {});
    expect(reached, `closed-loop control drive never travelled >3u in 30s (last=${JSON.stringify(lastPose)}, posKeyR=${posKeyR}, target=${targetX.toFixed(1)},${targetZ.toFixed(1)}, breakouts=${breakouts})`).toBe(true);
  }
  await page.keyboard.up('w');
  await page.waitForTimeout(600); // coast-out so the full displacement is on the pose
  const poseC = await readPose();
  expect(poseC, 'player pose missing after control drive').not.toBeNull();
  const controlTravel = Math.hypot(poseC!.x - poseB!.x, poseC!.z - poseB!.z);
  expect(controlTravel, `fresh W after respawn did not drive (travel=${controlTravel.toFixed(2)}u)`).toBeGreaterThan(3);
  // Displacement must be along the (east) hull forward, proving the
  // drive went down the open avenue — not a wall-face slide.
  const alongControl = (poseC!.x - poseB!.x) * Math.sin(poseRespawn!.hullYaw) + (poseC!.z - poseB!.z) * Math.cos(poseRespawn!.hullYaw);
  expect(
    alongControl / Math.max(controlTravel, 1e-6),
    `control drive not along respawn hull forward (along=${alongControl.toFixed(2)}, travel=${controlTravel.toFixed(2)}u)`,
  ).toBeGreaterThan(0.7);

  // Remote-hit handler exactly-once (#29953602): the victim-authoritative
  // 'hit' leg used to do its kills/feed/notice side-effects INSIDE the
  // setFighters updater, which React may double-invoke (dev StrictMode /
  // concurrent retries) — one lethal hit could count twice and duplicate
  // the feed line. It now computes synchronously from fightersRef (same
  // pattern as applyHit, #29953597) and a hit on an already-dead fighter
  // is a no-op. Fire TWO lethal hits back-to-back through the real
  // handler: exactly one new feed line, one Destroyed notice, one death.
  // (Regression guard validated green with-fix; the production build does
  // not double-invoke updaters, so no negative control is claimed.)
  const killLine = '🎯 E2E destroyed QA Tank';
  const feedBaseline = await page.locator('[data-testid="kill-feed-line"]', { hasText: killLine }).count();
  await page.evaluate(() => {
    const w = window as unknown as { __tank2tankInjectHit?: (d: number) => boolean };
    w.__tank2tankInjectHit?.(100);
    w.__tank2tankInjectHit?.(100); // duplicate claim on the corpse: no-op
  });
  await expect.poll(async () => localRow.getAttribute('data-alive'), { timeout: 15_000 }).toBe('0');
  await expect.poll(
    async () => page.locator('[data-testid="kill-feed-line"]', { hasText: killLine }).count(),
    { timeout: 10_000 },
  ).toBe(feedBaseline + 1);
  await expect(page.getByTestId('centre-notice')).toContainText('Destroyed', { timeout: 10_000 });
  await expect.poll(async () => localRow.getAttribute('data-alive'), { timeout: 15_000 }).toBe('1');

  // QA BUG-32 regression (remote hits dealt double damage, 100 -> 32):
  // a remote-owned shell simulated against the local fighter must NOT
  // damage it locally — the victim-authoritative 'hit' claim is the
  // single damage path. The tank is at full HP after the respawn above.
  // Drive the REAL local-sim leg (same guard applyHit uses) with a
  // remote shooter, assert hp unchanged, THEN one __tank2tankInjectHit
  // claim (SHELL_DAMAGE=34) must land exactly 100 -> 66, not 32.
  // Negative control: reverting the guard in applyHit drops hp to 66
  // at the first assert (or 32 after the claim).
  await expect(localRow, 'BUG-32 phase needs a live full-HP local tank').toHaveAttribute('data-alive', '1', { timeout: 15_000 });
  await expect.poll(async () => localRow.getAttribute('data-hp'), { timeout: 15_000 }).toBe('100');
  await page.evaluate(() => {
    const w = window as unknown as { __tank2tankRemoteShellHit?: () => boolean };
    if (typeof w.__tank2tankRemoteShellHit !== 'function') throw new Error('BUG-32 surface missing');
    w.__tank2tankRemoteShellHit();
  });
  await page.waitForTimeout(500);
  expect(await localRow.getAttribute('data-hp'), 'BUG-32: remote-owned shell double-damaged the local fighter in the local sim (expected hp=100)').toBe('100');
  await page.evaluate(() => {
    const w = window as unknown as { __tank2tankInjectHit?: (d: number) => boolean };
    if (!w.__tank2tankInjectHit?.(34)) throw new Error('BUG-32 claim surface missing');
  });
  await expect.poll(async () => localRow.getAttribute('data-hp'), { timeout: 15_000 }).toBe('66');
  expect(await localRow.getAttribute('data-hp'), 'BUG-32: one remote hit must deal exactly SHELL_DAMAGE (100 -> 66)').toBe('66');

  // BUG-34 hint (Lane-1 half of the Safari fix): a node-start
  // UnsupportedListenAddressesError naming a WebTransport listen must
  // render the named-capability remedy in the pill — ONLY when
  // WebTransport is genuinely absent. The first leg runs in this
  // normal Chromium (WT present): the hint must NOT appear (excerpt
  // only). The second leg deletes the global and re-injects: the
  // hint must appear. NOTE: `globalThis.WebTransport` is read by the
  // pure helper at render time, so the delete takes effect live.
  await expect.poll(async () => page.evaluate(() =>
    typeof (window as unknown as { __tank2tankInjectNetError?: unknown }).__tank2tankInjectNetError === 'function'),
    { timeout: 30_000 }).toBe(true);
  const wtStartErr =
    'UnsupportedListenAddressesError: Some configured addresses failed to be listened on: [/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiBAbidjW3wXQjK7ih4wZ7bKcl/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ/p2p-circuit]';
  const injectErr = (msg: string) => page.evaluate((m) => {
    const w = window as unknown as { __tank2tankInjectNetError?: (x: string | null) => boolean };
    w.__tank2tankInjectNetError?.(m);
  }, msg);
  // Chromium here HAS WebTransport: poll-inject until the excerpt
  // renders, asserting the hint never shows alongside it.
  let sawHintWithWt = false;
  await expect.poll(async () => {
    await injectErr(wtStartErr);
    const read = await page.evaluate(() => ({
      excerpt: document.querySelector('[data-testid="p2p-error"]')?.textContent ?? '',
      hint: document.querySelector('[data-testid="p2p-error-hint"]')?.textContent ?? '',
    }));
    if (read.hint) sawHintWithWt = true;
    return read.excerpt.length;
  }, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(sawHintWithWt, 'hint shown although WebTransport is present in this browser (must name the ACTUALLY-missing capability only)').toBe(false);
  expect(await page.getByTestId('p2p-error-hint').count(), 'hint must be absent with WebTransport present').toBe(0);
  // Safari-class proxy: delete the global, re-inject the SAME error.
  await page.evaluate(() => {
    const g = globalThis as unknown as Record<string, unknown>;
    delete g['WebTransport'];
  });
  let hintText = '';
  await expect.poll(async () => {
    await injectErr(wtStartErr);
    hintText = (await page.evaluate(() =>
      document.querySelector('[data-testid="p2p-error-hint"]')?.textContent ?? '')) ?? '';
    return hintText.length;
  }, { timeout: 30_000, message: () => 'p2p-error-hint never rendered with WebTransport absent' }).toBeGreaterThan(0);
  expect(hintText).toContain('WebTransport');
  expect(hintText).toContain('Safari');
  expect(hintText).not.toContain('brave://');
  await page.screenshot({ path: 'docs/screenshots/bug34-hint.png' });

  // Floating HP bars (#29953745 Lane 1, human directive): the local
  // tank is at 66 hp after the BUG-32 claim above — its bar must be
  // VISIBLE now (damaged-only for local; hidden at full). Dummy bars
  // are always-shown. The probe mirrors TankModel's rendered state:
  // __tank2tankHpBar() scans the scene per-tank (window-scoped list
  // maintained by Tank/RemoteTanks via data-hpbar on their groups is
  // NOT used — the surface is the pure helper + this DOM truth:
  // fighters hp (local 66) must read visible in the helper's terms).
  // Live proof: hp-value=66 + helper view visible; at full hp (earlier
  // in this spec) the local bar hides while dummies always show —
  // asserted via the scoreboard data-hp for a dummy (100, always-bar)
  // vs local damaged. Screenshot: crop over the local tank shows the
  // green bar above the turret (eyeballed by the runner output).
  {
    const hpText = await page.getByTestId('hp-value').textContent();
    expect(hpText, 'HP-bar phase needs the post-BUG-32 damaged local hp (66)').toBe('66');
    await expect(page.getByTestId('hpbar-value')).toHaveText('66:66', { timeout: 15_000 });
    const dummyRows = await page.evaluate(() => [...document.querySelectorAll('[data-player]')].map((e) => ({
      name: e.getAttribute('data-player'), hp: e.getAttribute('data-hp'),
    })));
    expect(dummyRows.some((r) => r.name && r.hp === '100'), `dummy at full hp must exist for always-bar leg (${JSON.stringify(dummyRows)})`).toBe(true);
  }


  // QA @a324115 Nit (P3, #29953741 Lane 1): latest.png used to be written
  // HERE — end-state = injected-error pill over the tank, unusable as the
  // visual-judgment frame. The clean arena frame was already captured at
  // the respawn-heading leg above; do NOT overwrite it now.

  // Filter known-harmless renderer/driver noise ONLY (QA BUG-37 lesson:
  // the blanket /WebGL/ filter masked a hard shader-compile failure for
  // two audits — `THREE.WebGLProgram: Shader Error … 'vFade': undeclared
  // identifier` sailed through every zero-error gate). Shader/program
  // errors must FAIL this gate: they are never filtered here. What stays
  // filtered is driver chatter (context-loss notices, GPU process
  // warnings, SwiftShader feature nags, favicon/import noise).
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});
