import { ARENA_VIEW_WIDTH } from '../src/constants';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { realConsoleErrors } from './e2e-errors';

// Mobile playability (human directive 2026-12-14): 390x844 touch viewport
// must show the twin thumbsticks (right = unified AIM · FIRE, no separate
// FIRE button), drive + aim + auto-fire with
// simultaneous multi-touch (two dispatchTouchEvent streams at once),
// keep the HUD/radar non-overlapping, and boot with zero page errors.

let relay: TestRelay | null = null;
test.beforeAll(async () => { relay = await startTestRelay(); });
test.afterAll(async () => { await relay?.stop(); });

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

/** `boundingBox()` does not wait and returns null while a box settles on a
 *  loaded SwiftShader host (QA P3 @3d68165: landscape first attempt died on
 *  null). Poll until the box is real before any geometry assert. */
async function boxWhenReady(page: Page, id: string, timeout = 15_000) {
  let box: { x: number; y: number; width: number; height: number } | null = null;
  await expect.poll(async () => {
    box = await page.getByTestId(id).boundingBox();
    return box !== null;
  }, { timeout }).toBe(true);
  return box!;
}

/** While-held occlusion (#29953617 residual): a FLOATING stick spawned
 *  at the TOP of its zone must not cover radar/HP/scoreboard/hint.
 *  Compares the live deflected stick box against the live HUD boxes
 *  (the at-rest checker above only sees the corner ghosts). */
async function expectFloatingSticksClearHud(page: Page) {
  const hits = await page.evaluate(() => {
    const rect = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect() ?? null;
    const sticks = [rect('drive-stick'), rect('aim-stick')].filter(Boolean) as DOMRect[];
    const hud = ['radar', 'hp-pill', 'scoreboard', 'controls-hint-pill']
      .map((id) => ({ id, r: rect(id) })).filter((x) => x.r && x.r.width > 0);
    const out: string[] = [];
    for (const s of sticks) for (const h of hud) {
      const r = h.r!;
      if (s.left < r.right && r.left < s.right && s.top < r.bottom && r.top < s.bottom)
        out.push(`floating stick x ${h.id} (stick top ${s.top.toFixed(0)} bottom ${s.bottom.toFixed(0)} vs ${h.id} top ${r.top.toFixed(0)} bottom ${r.bottom.toFixed(0)})`);
    }
    return out;
  });
  expect(hits, `floating stick occludes HUD while held: ${hits.join('; ')}`).toEqual([]);
}


/** Shipped-spawn heading pin (QA @f36c850 BUG-QA-F36-1): faa118b moved
 *  the fresh-mount hull yaw to -PI/4 (forward = screen-left, reported
 *  hullYaw 45deg in the pose diag) for the broadside silhouette. The
 *  direction proofs below were written against the old +Z spawn
 *  (yaw 180deg) where several bounds discriminate tank-relative vs
 *  screen-relative drive; at -PI/4, stick-LEFT is hull-aligned and
 *  the down-left diagonal is ~45deg off hull-forward, so simply
 *  re-pointing the precondition at 45deg would silently lose those
 *  negative controls. Correct contract: (a) PIN the shipped heading
 *  (a silent revert of the silhouette pose fails here, not in a
 *  screenshot), then (b) calibrate-turn to +Z (yaw pi) with the
 *  keyboard before pushing sticks, restoring the exact geometry the
 *  bounds below were derived for. Screen-relative semantics are
 *  heading-independent; the turn only re-creates the discriminating
 *  start geometry. Wrap-aware: yawDeg = |yaw| in [0,360). */
const SHIPPED_SPAWN_YAW_DEG = 45; // |-PI/4| in degrees (pose-diag convention)
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
async function expectShippedSpawnYaw(p: { hullYaw: number }, what: string) {
  const yawDeg = Math.abs(((p.hullYaw * 180) / Math.PI) % 360);
  expect(Math.abs(yawDeg - SHIPPED_SPAWN_YAW_DEG), `${what}: shipped spawn heading changed (yaw=${yawDeg.toFixed(1)}deg, expected ~${SHIPPED_SPAWN_YAW_DEG}deg = -PI/4 silhouette pose; update the direction-suite geometry deliberately if faa118b heading changes again)`).toBeLessThan(5);
}
/** Calibrate-turn to +Z (hullYaw ~pi) before a direction push: probe
 *  which key raises yaw (smoke BUG-29 pattern), then continuous-hold
 *  steer with live sign-flip recovery, settle-poll to <0.2 rad stable.
 *  Returns the pre-push pose (possibly moved off exact spawn — the
 *  push displacement is measured from THERE, walls near spawn are
 *  recon via the calibration path itself; turning in place barely
 *  translates). */
async function calibrateTurnToPlusZ(page: Page) {
  const poseOf = () => page.evaluate(() => {
    const w = window as unknown as {
      __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
    };
    return w.__tank2tankPlayerPose?.() ?? null;
  });
  await expect.poll(async () => (await poseOf()) !== null, { timeout: 30_000 }).toBe(true);
  let posKey = 'a';
  {
    let bestDy = 0;
    for (const probeKey of ['a', 'd']) {
      const b = await poseOf();
      await page.keyboard.down(probeKey);
      await page.waitForTimeout(700);
      await page.keyboard.up(probeKey);
      await page.waitForTimeout(400);
      const a = await poseOf();
      if (b && a) {
        const dyaw = wrapPi(a.hullYaw - b.hullYaw);
        if (Math.abs(dyaw) > Math.abs(bestDy)) {
          bestDy = dyaw;
          posKey = dyaw > 0 ? probeKey : probeKey === 'a' ? 'd' : 'a';
        }
      }
    }
  }
  let negKey = posKey === 'a' ? 'd' : 'a';
  const steer = async () => {
    let heldKey: string | null = null;
    let prevAbsErr = Infinity;
    let growingReads = 0;
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const cur = await poseOf();
      if (!cur) break;
      const err = wrapPi(Math.PI - cur.hullYaw);
      if (Math.abs(err) < 0.15) break;
      if (Math.abs(err) > prevAbsErr + 0.05) {
        growingReads++;
        if (growingReads >= 3) { [posKey, negKey] = [negKey, posKey]; growingReads = 0; }
      } else growingReads = 0;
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
  };
  await steer();
  // Settle: residual yaw rate after keyup can drift ~0.35 rad; poll
  // until in-band AND stable, re-steering on drift (arbitrary-heading
  // proof pattern above).
  let settled = false;
  for (let attempt = 0; attempt < 4 && !settled; attempt++) {
    let prevYaw = (await poseOf())?.hullYaw ?? 0;
    let stableOut = 0;
    const settleDeadline = Date.now() + 8_000;
    while (Date.now() < settleDeadline) {
      await page.waitForTimeout(500);
      const cur = await poseOf();
      if (!cur) break;
      const errNow = Math.abs(wrapPi(Math.PI - cur.hullYaw));
      const dyaw = Math.abs(wrapPi(cur.hullYaw - prevYaw));
      prevYaw = cur.hullYaw;
      if (errNow < 0.2 && dyaw < 0.02) { settled = true; break; }
      if (errNow >= 0.35) break;
      if (dyaw < 0.02 && ++stableOut >= 2) break;
      if (dyaw >= 0.02) stableOut = 0;
    }
    if (!settled) await steer();
  }
  if (!settled) {
    // QA @9e8ec89 note (load-sensitivity, NOT a direction regression):
    // under 4-way parallel GPU load the continuous-hold steer above
    // overshoots between its 250ms polls by more than the 0.15 rad
    // deadband (hull yaw rate ~2.5 rad/s x poll+game latency), the
    // settle loop exhausts its 4 attempts, and the final poll below
    // then faces a hull still rotating through the band — its 15s
    // timeout is the exact failure QA recorded (title failed before
    // any direction assertion; solo 10/10). Finisher: tap-creep —
    // short 80ms key pulses in the correct direction with a full
    // brake/settle read between pulses — whose per-pulse step
    // (~0.1-0.2 rad even at load) can NEVER overshoot past the band
    // the way a held key does, and which only runs when the quiet-
    // host path above has already failed, so solo behaviour and
    // every assertion downstream are unchanged. posKey/negKey here
    // are the probes' already-verified increasing/decreasing keys,
    // re-derived from the first tap by the same growing-error sign
    // check as steer(); the target band is the SAME <0.25 rad the
    // final poll asserts (strictness unchanged, only the route).
    let creepPosKey = posKey;
    let creepNegKey = negKey;
    let prevAbs = Infinity;
    let signVerified = false;
    const creepDeadline = Date.now() + 60_000;
    while (Date.now() < creepDeadline) {
      const cur = await poseOf();
      if (!cur) break;
      const err = wrapPi(Math.PI - cur.hullYaw);
      if (Math.abs(err) < 0.2) { settled = true; break; }
      const tapKey = err > 0 ? creepPosKey : creepNegKey;
      await page.keyboard.down(tapKey);
      await page.waitForTimeout(80);
      await page.keyboard.up(tapKey);
      await page.waitForTimeout(600); // brake + settle read between taps
      const after = await poseOf();
      if (after) {
        const absAfter = Math.abs(wrapPi(Math.PI - after.hullYaw));
        if (!signVerified && absAfter > prevAbs + 0.05 && Math.abs(err) > 0.35) {
          [creepPosKey, creepNegKey] = [creepNegKey, creepPosKey];
        }
        if (absAfter < Math.abs(err)) signVerified = true;
        prevAbs = absAfter;
        if (absAfter < 0.2) { settled = true; break; }
      }
    }
    expect(settled, 'calibrateTurnToPlusZ: tap-creep finisher never landed hullYaw within 0.2 rad of +Z (continuous-hold steer overshoot under parallel load; see QA @9e8ec89 note)').toBe(true);
  }
  await expect.poll(async () => {
    const cur = await poseOf();
    return cur ? Math.abs(wrapPi(Math.PI - cur.hullYaw)) : Infinity;
  }, { timeout: 15_000, intervals: [250, 500, 1000] }).toBeLessThan(0.25);
}

async function expectNonOverlappingHud(page: Page, width: number, height: number) {
  // Every visible HUD/stick box inside the viewport and pairwise disjoint
  // (scoreboard + hp-pill + hint included — the landscape radar used to
  // slide under the scoreboard in the 390px-tall frame).
  const overlap = await page.evaluate(() => {
    const ids = ['drive-stick', 'aim-stick', 'radar', 'p2p-pill', 'scoreboard', 'hp-pill', 'controls-hint-pill', 'upgrade-toggle', 'landscape-prompt'];
    const boxes: { id: string; r: DOMRect }[] = [];
    for (const id of ids) {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (el) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) boxes.push({ id, r }); }
    }
    const hits: string[] = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r;
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
        hits.push(`${boxes[i].id} x ${boxes[j].id}`);
    }
    return { hits, boxes: boxes.map(({ id, r }) => ({ id, left: r.left, top: r.top, right: r.right, bottom: r.bottom })) };
  });
  expect(overlap.hits, `overlapping HUD: ${overlap.hits.join(', ')}`).toEqual([]);
  for (const b of overlap.boxes) {
    expect(b.left, `${b.id} off left edge`).toBeGreaterThanOrEqual(-1);
    expect(b.top, `${b.id} off top edge`).toBeGreaterThanOrEqual(-1);
    expect(b.right, `${b.id} off right edge`).toBeLessThanOrEqual(width + 1);
    expect(b.bottom, `${b.id} off bottom edge`).toBeLessThanOrEqual(height + 1);
  }
}

test('mobile 390x844: twin sticks drive+aim+fire multi-touch, HUD non-overlapping, zero errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('MobileTank');
  await expect(page.getByTestId('controls-hint')).toContainText('Touch twin sticks');
  await page.getByRole('button', { name: 'Start Game' }).tap();

  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('touch-controls')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 }); // mounts after <Suspense> under SwiftShader — generous like smoke
  await expect(page.getByTestId('aim-stick')).toBeVisible({ timeout: 30_000 }); // mounts after <Suspense> under SwiftShader — generous like smoke
  // Unified AIM · FIRE (human directive): NO separate FIRE button.
  await expect(page.getByTestId('fire-button')).toHaveCount(0);
  await expect(page.getByTestId('aim-stick')).toContainText('AIM · FIRE');
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 }); // mounts after <Suspense> under SwiftShader — generous like smoke
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });

  await expectNonOverlappingHud(page, 390, 844);
  // Full-size, fully-visible HUD on a real 390x844 phone (#29953637):
  // containment+overlap alone would pass a collapsed 1px radar (it fits
  // the viewport and overlaps nothing). Pin the rendered sizes: radar
  // 104px square (touchLayoutCss portrait design), scoreboard at its
  // 118px min-width, HP pill at its 168px touch width — an occluded or
  // shrunk HUD fails here even if it stays inside the frame.
  const radarBox = await boxWhenReady(page, 'radar');
  expect(Math.min(radarBox.width, radarBox.height), `radar collapsed on 390x844: ${radarBox.width}x${radarBox.height}`).toBeGreaterThanOrEqual(103);
  const scoreBox = await boxWhenReady(page, 'scoreboard');
  expect(scoreBox.width, `scoreboard shrunk below its 118px touch min-width on 390x844: ${scoreBox.width}`).toBeGreaterThanOrEqual(117);
  expect(scoreBox.height, `scoreboard collapsed on 390x844: ${scoreBox.height}`).toBeGreaterThanOrEqual(80);
  const hpBox = await boxWhenReady(page, 'hp-pill');
  expect(hpBox.width, `HP pill shrunk below its 168px touch width on 390x844: ${hpBox.width}`).toBeGreaterThanOrEqual(167);
  expect(hpBox.height, `HP pill collapsed on 390x844: ${hpBox.height}`).toBeGreaterThanOrEqual(40);

  // Portrait uses the same fitted 16:9 arena as landscape, without revealing
  // extra map above or below the player.
  await page.evaluate(() => { const w = window as unknown as { __tank2tankCamera?: unknown }; delete w.__tank2tankCamera; });
  await page.mouse.move(195, 422); // centre: pan ~0
  await expect.poll(async () => page.evaluate(() => {
    const w = window as unknown as { __tank2tankCamera?: { pullback?: number } };
    return w.__tank2tankCamera?.pullback ?? 0;
  }), { timeout: 30_000 }).toBe(1);
  const framing = await page.evaluate(() => {
    const w = window as unknown as {
      __tank2tankCamera?: { aspect: number; pullback: number; offset: number[]; pan: number[] };
      __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number };
      __tank2tankPlayerPose?: () => { x: number; z: number } | null;
    };
    const pose = w.__tank2tankPlayerPose?.() ?? { x: 0, z: 0 };
    const cam = w.__tank2tankCamera!;
    // camera-right ground axis from the live offset (same derivation as
    // cameraPanBasis.right): (oz, -ox)/|(ox,oz)|.
    const gx = cam.offset[0], gz = cam.offset[2];
    const gl = Math.hypot(gx, gz) || 1;
    const rx = gz / gl, rz = -gx / gl;
    const pts = [-10, 10].map((s) => {
      const p = w.__tank2tankProject!(pose.x + rx * s, 0, pose.z + rz * s);
      return { s, x: p.x, y: p.y };
    });
    return { aspect: cam.aspect, pts };
  });
  expect(framing.aspect).toBeCloseTo(16 / 9, 2);
  for (const p of framing.pts) {
    expect(p.x, `world point ${p.s}u lateral projected off-screen (x=${p.x.toFixed(0)})`).toBeGreaterThan(0);
    expect(p.x, `world point ${p.s}u lateral projected off-screen (x=${p.x.toFixed(0)})`).toBeLessThan(390);
    expect(p.y, `world point ${p.s}u lateral projected off-screen (y=${p.y.toFixed(0)})`).toBeGreaterThan(0);
    expect(p.y, `world point ${p.s}u lateral projected off-screen (y=${p.y.toFixed(0)})`).toBeLessThan(844);
  }
  expect(Math.abs(framing.pts[1].x - framing.pts[0].x)).toBeCloseTo(390 * 20 / ARENA_VIEW_WIDTH, 0);

  const drive = await boxWhenReady(page, 'drive-stick'); const aim = await boxWhenReady(page, 'aim-stick');

  // Shell spy (same MutationObserver pattern as smoke.spec).
  await page.evaluate(() => {
    const w = window as unknown as { __shellSeen: boolean };
    w.__shellSeen = false;
    const check = () => {
      const el = document.querySelector('[data-testid="shell-count"]');
      if (el && el.textContent !== '0') { w.__shellSeen = true; }
    };
    new MutationObserver(check).observe(document.body, { childList: true, characterData: true, subtree: true });
    check();
  });

  // Simultaneous multi-touch: dispatchTouchEvent with TWO active touch
  // points — left thumb holds drive-stick UP (screen-up), right thumb
  // holds aim-stick pushed fully UP-RIM. Unified AIM · FIRE: holding
  // the right stick aims AND auto-fires — asserted positively below
  // (shell spy trips while held, stops on release).
  const cdp = await page.context().newCDPSession(page);
  const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
  const acx = aim!.x + aim!.width / 2, acy = aim!.y + aim!.height / 2;
  // forward push (screen-up from drive centre) + aim push hard up-right rim
  await touch([{ id: 1, x: dcx, y: dcy }, { id: 2, x: acx, y: acy }], 'touchStart');
  await touch([{ id: 1, x: dcx, y: dcy - 48 }, { id: 2, x: acx + 34, y: acy - 34 }], 'touchMove');
  // (Stick-right is proven in the DEDICATED test below on a fresh page:
  // CDP touchEnd ends ALL points and a synthetic pointercancel does not
  // release a real captured finger (handlers are pointerId-guarded), so
  // an in-place up->right flip cannot be isolated in this test.)
  // Early-window screen-relative measurement (probe-verified): from
  // spawn the hull faces +Z; stick-up must displace along screenUp
  // within 1.5s (alongUp/travel ~0.9). The OLD tank-relative mapping
  // drives +Z here (alongUp/travel ~ -0.707) — clean separation.
  // Later windows are maze-wall-sensitive (probe: wall slide at
  // z~-4 after ~4s), so measure NOW, before any wall contact.
  await expect.poll(() => page.evaluate(() => {
    const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean } } }).__tank2tankTouchInput;
    return t ? t.drive.active : false;
  }), { timeout: 5_000 }).toBe(true);
  const early = await page.evaluate(async () => {
    const w = window as unknown as {
      __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
      __tank2tankCamera?: { offset: number[] };
    };
    const p0 = w.__tank2tankPlayerPose?.();
    await new Promise((r) => setTimeout(r, 1500));
    const p1 = w.__tank2tankPlayerPose?.();
    return { p0, p1, off: w.__tank2tankCamera?.offset };
  });
  expect(early.p0 && early.p1 && early.off, 'early pose/camera missing').toBeTruthy();
  const edx = early.p1!.x - early.p0!.x;
  const edz = early.p1!.z - early.p0!.z;
  const etravel = Math.hypot(edx, edz);
  const egl = Math.hypot(early.off![0], early.off![2]) || 1;
  const eUpX = -early.off![0] / egl, eUpZ = -early.off![2] / egl;
  const eAlongUp = edx * eUpX + edz * eUpZ;
  expect(etravel, `tank barely moved in early drive window (travel=${etravel.toFixed(2)}u)`).toBeGreaterThan(2);
  // Bound 0.5: the hull starts ~135 deg off the desired heading and
  // the turn transient arcs the chord (probe batches read 0.63-0.92);
  // tank-relative driving reads <= 0 here (hull faces +Z at spawn).
  // Majority-up-screen within 1.5s is the player-visible contract.
  expect(eAlongUp, `stick-up did not drive up-screen early (alongUp=${eAlongUp.toFixed(2)} travel=${etravel.toFixed(2)}; tank-relative would be negative)`).toBeGreaterThan(0.5 * etravel);
  // No sideways bound in this transient window: the 135 deg turn
  // arc legitimately chords diagonally (probe batches: |right| up
  // to 0.66*travel while alongUp stays majority-positive). The
  // SETTLED projection (right~0 when aligned) is pinned exactly by
  // the screenRelativeDriveAxes unit tests; here the contract is
  // up-screen-majority vs tank-relative's <= 0.
  await page.waitForTimeout(1000);
  const firedBySticks = await page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true);
  expect(firedBySticks, 'holding the unified AIM · FIRE stick must auto-fire while held').toBe(true);
  // Screen-relative drive (2026-12-14): stick-up held for 2.5s above
  // must move the tank UP-SCREEN regardless of hull heading. The
  // camera tracks the tank, so its own projected position stays
  // centred — measure the WORLD displacement instead: components
  // along the live camera ground basis (right / screenUp from the
  // camera offset, same derivation as cameraPanBasis). Screen-
  // relative driving aligns displacement with screenUp (right ~0);
  // the old tank-relative mapping drives along the hull forward
  // (-Z at spawn), whose right-component is ~-0.707*travel — FAIL.
  // Also prove the floating origin spawned at the thumb.
  const floating = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="drive-stick"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  });
  expect(floating, 'drive stick missing while held').not.toBeNull();
  expect(Math.abs(floating!.cx - dcx), 'drive stick did not float-spawn at the thumb x').toBeLessThan(30);
  expect(Math.abs(floating!.cy - dcy), 'drive stick did not float-spawn at the thumb y').toBeLessThan(30);
  // WHILE-HELD occlusion (#29953617): the drive stick is floating at
  // the thumb (centre of the floating box) — its box must clear the
  // radar/HP/scoreboard/hint live boxes right now, not just at rest.
  await expectFloatingSticksClearHud(page);
  // Zone-TOP spawn: press near the very top of the aim zone (right
  // half, y at the zone ceiling found from the live aim-stick ghost
  // top minus travel) and deflect hard — the spawned base must still
  // clear the radar. (Old 260px zone: base top 520 sat inside the
  // radar span 460-564.) Release finger 1 first to keep it single-
  // touch simple, then screenshot the held, deflected state.
  await touch([{ id: 1, x: dcx, y: dcy - 48 }], 'touchEnd');
  await page.waitForTimeout(300);
  const aimNow = await boxWhenReady(page, 'aim-stick');
  const azTopY = aimNow.y + aimNow.height / 2 - 120; // near zone ceiling
  const azx = Math.min(aimNow.x + aimNow.width / 2, 390 - 70);
  await touch([{ id: 60, x: azx, y: azTopY }], 'touchStart');
  await touch([{ id: 60, x: azx, y: azTopY - 44 }], 'touchMove');
  await page.waitForTimeout(400);
  await expectFloatingSticksClearHud(page);
  await page.screenshot({ path: 'test-results/mobile-floating-held.png' });
  await touch([{ id: 60, x: azx, y: azTopY - 44 }], 'touchEnd');
  // (The settled screen-relative displacement is asserted in the
  // early window above — later windows slide along maze walls.)
  // Turret flick timing (2026-12-14; bound tightened #29953632):
  // release aim, push it opposite, time the 180deg swing via the live
  // turret-yaw diagnostic. The old 2500ms bound passed even at 90 deg/s
  // (2000ms pure slew) — it could NOT separate the fix from the bug.
  // At 300 deg/s the swing is ~600ms pure slew; 1500ms leaves >2x
  // headroom for loaded-host latency while 90 deg/s cannot beat it.
  // The touchEnd above closed the CDP session, so the flick below
  // re-presses finger 2 fresh with a touchStart first.
  const yawOf = () => page.evaluate(() => {
    const w = window as unknown as { __tank2tankTurretYaw?: () => number | null };
    return w.__tank2tankTurretYaw?.() ?? null;
  });
  await touch([{ id: 2, x: acx, y: acy }], 'touchStart');
  await touch([{ id: 2, x: acx, y: acy - 48 }], 'touchMove');
  await page.waitForTimeout(1200); // settle aiming screen-up
  const yawStart = await yawOf();
  await touch([{ id: 2, x: acx, y: acy + 48 }], 'touchMove'); // flip 180 deg
  const t0 = Date.now();
  await expect.poll(async () => {
    const y = await yawOf();
    if (y === null || yawStart === null) return 99;
    let d = Math.abs(y - yawStart);
    if (d > Math.PI) d = 2 * Math.PI - d;
    return d;
  }, { timeout: 5_000 }).toBeGreaterThan(2.6); // >~150 deg of the flip
  const flickMs = Date.now() - t0;
  expect(flickMs, `180 deg touch-aim flick took ${flickMs}ms (300 deg/s expects ~600ms; old 90 deg/s needs >=2000ms pure slew)`).toBeLessThan(1500);
  await touch([{ id: 2, x: acx, y: acy + 48 }], 'touchEnd');
  // Isolated unified AIM · FIRE path: wait out cooldown (0.38s) + shell
  // life (2.2s) so no in-flight shell can trip the spy, reset it, then
  // hold the right stick alone via CDP touch. (Fingers 1+2 already
  // ended above; a second touchEnd with no active touch is a CDP
  // protocol error.) Release must stop firing immediately.
  await page.waitForTimeout(3000);
  await page.evaluate(() => { (window as unknown as { __shellSeen: boolean }).__shellSeen = false; });
  const fcx = acx, fcy = acy;
  await touch([{ id: 3, x: fcx, y: fcy }], 'touchStart');
  await touch([{ id: 3, x: fcx, y: fcy - 40 }], 'touchMove');
  await page.waitForTimeout(900);
  await touch([{ id: 3, x: fcx, y: fcy - 40 }], 'touchEnd');
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { firing: boolean } }).__tank2tankTouchInput;
      return t ? t.firing === false : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  await expect.poll(
    () => page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true),
    { timeout: 10_000 },
  ).toBe(true);

  // Two-finger AIM hold: finger A owns the right stick; finger B taps
  // the same zone (ignored — single-owner stick) and lifts off; firing
  // must continue from A alone (shell spy trips after B's release).
  // Note CDP `touchEnd` ends ALL points in that dispatch, so B's
  // release is a touchMove listing only A, then A ends.
  await page.waitForTimeout(3000); // drain in-flight shell + cooldown
  await page.evaluate(() => { (window as unknown as { __shellSeen: boolean }).__shellSeen = false; });
  await touch([{ id: 10, x: fcx, y: fcy }], 'touchStart');
  await touch([{ id: 10, x: fcx, y: fcy }, { id: 11, x: fcx + 12, y: fcy }], 'touchStart');
  await touch([{ id: 10, x: fcx, y: fcy - 40 }, { id: 11, x: fcx + 12, y: fcy }], 'touchMove');
  await page.waitForTimeout(500);
  await touch([{ id: 10, x: fcx, y: fcy - 40 }], 'touchMove'); // B lifted, A still down
  await expect.poll(
    () => page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true),
    { timeout: 10_000 },
  ).toBe(true);
  await touch([{ id: 10, x: fcx, y: fcy - 40 }], 'touchEnd');

  // Lost-focus fail-safe (#29953592): holding a stick across a blur
  // (call / app-switch) must not leave the tank driving forever —
  // the pointerup is never delivered, so TouchControls must release
  // on blur itself (mobile twin of the keyboard fix proven in
  // smoke.spec). Hold drive up, snapshot the sun rig, dispatch blur
  // with NO touchEnd, then assert the tank brakes (<6u in 1.2s; a
  // latched full-push stick covers ~14u at MAX_LINEAR_VELOCITY).
  await page.waitForTimeout(3000); // drain shells/cooldown first
  await touch([{ id: 20, x: dcx, y: dcy }], 'touchStart');
  await touch([{ id: 20, x: dcx, y: dcy - 48 }], 'touchMove');
  await page.waitForTimeout(400);
  const readRigEarly = () => page.evaluate(() => {
    const rig = (window as unknown as { __tank2tankSunRig?: { targetPosition: number[] } }).__tank2tankSunRig;
    return rig ? [...rig.targetPosition] : null;
  });
  const beforeBlur = await readRigEarly();
  expect(beforeBlur, 'sun rig missing before touch-blur phase').not.toBeNull();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  // Deterministic gate: the shared stick state itself must read
  // released while the physical finger is still down (travel below
  // is only a secondary, wall-sensitive symptom).
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active === false && t.firing === false) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  await page.waitForTimeout(1200);
  // Steady-state travel AFTER the release gate above (the tank coasts
  // ~7u on momentum between the pre-blur snapshot and the poll gate
  // under SwiftShader load — the singleton gate is the deterministic
  // contract; this only proves it actually braked afterwards).
  const coasted = await readRigEarly();
  expect(coasted, 'sun rig missing after touch-blur coast phase').not.toBeNull();
  await page.waitForTimeout(1200);
  const afterBlur = await readRigEarly();
  expect(afterBlur, 'sun rig missing after touch-blur phase').not.toBeNull();
  const blurTravel = Math.hypot(afterBlur![0] - coasted![0], afterBlur![2] - coasted![2]);
  expect(blurTravel, `tank kept driving after lost-focus touch (travel=${blurTravel.toFixed(1)}u)`).toBeLessThan(6);
  await touch([{ id: 20, x: dcx, y: dcy - 48 }], 'touchEnd'); // physical lift after the fact; stick already released

  // Lost-pointer-capture fail-safe: capture dropped with NO pointerup
  // (browser gesture interrupt / element disabled mid-hold) must
  // release too — the same latch shape as blur, via the one event
  // that always follows a capture drop. Hold drive+AIM·FIRE, fire
  // lostpointercapture at both controls (no touchEnd first), and
  // assert the singleton reads released while fingers are still down.
  await page.waitForTimeout(3000); // drain shells/cooldown first
  // Probe: record each control's real browser pointerId at pointerdown
  // (CDP touch ids do not map predictably; the handlers captured the
  // browser ids via setPointerCapture, so read them off the events).
  await page.evaluate(() => {
    const w = window as unknown as { __tank2tankProbePointerIds?: { testId: string; pointerId: number }[] };
    w.__tank2tankProbePointerIds = [];
    document.addEventListener('pointerdown', (e) => {
      const el = (e.target as Element | null)?.closest?.('[data-testid]');
      const testId = el?.getAttribute('data-testid');
      // Floating sticks (2026-12-14): the pointerdown target is the
      // `<id>-zone` half-band element (visual is pointer-events:none);
      // normalise zone -> stick id for the probe.
      const norm = testId?.replace(/-zone$/, '');
      if (norm === 'drive-stick' || norm === 'aim-stick')
        w.__tank2tankProbePointerIds!.push({ testId: norm, pointerId: (e as PointerEvent).pointerId });
    }, true);
  });
  await touch([{ id: 30, x: dcx, y: dcy }, { id: 31, x: fcx, y: fcy }], 'touchStart');
  await touch([{ id: 30, x: dcx, y: dcy - 48 }, { id: 31, x: fcx, y: fcy - 40 }], 'touchMove');
  await page.waitForTimeout(400);
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active && t.firing) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  const probeIds = await page.evaluate(() =>
    (window as unknown as { __tank2tankProbePointerIds?: { testId: string; pointerId: number }[] }).__tank2tankProbePointerIds ?? []);
  const driveId = probeIds.find((p) => p.testId === 'drive-stick')?.pointerId;
  const fireId = probeIds.find((p) => p.testId === 'aim-stick')?.pointerId;
  expect(typeof driveId, 'probe must record the drive-stick pointerdown').toBe('number');
  expect(typeof fireId, 'probe must record the aim-stick pointerdown').toBe('number');
  await page.evaluate((pairs) => {
    for (const [testId, pointerId] of pairs) {
      const el = document.querySelector(`[data-testid="${testId}-zone"], [data-testid="${testId}"]`);
      if (el) el.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId, bubbles: true, cancelable: true }));
    }
  }, [['drive-stick', driveId!], ['aim-stick', fireId!]] as [string, number][]);
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active === false && t.firing === false) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  await touch([{ id: 30, x: dcx, y: dcy - 48 }, { id: 31, x: fcx, y: fcy - 40 }], 'touchEnd');

  // pagehide fail-safe (#29953595): a bfcache freeze/discarding browser
  // fires pagehide as the LAST event — blur/visibility-hidden do not
  // reliably precede it, and the JS heap (pointer owners + singleton)
  // survives the freeze. Hold drive+AIM·FIRE, dispatch pagehide with NO
  // touchEnd/blur/visibilitychange, and the singleton must read
  // released (or it resurrects as phantom drive/fire on restore).
  await page.waitForTimeout(3000); // drain shells/cooldown first
  await touch([{ id: 40, x: dcx, y: dcy }, { id: 41, x: fcx, y: fcy }], 'touchStart');
  await touch([{ id: 40, x: dcx, y: dcy - 48 }, { id: 41, x: fcx, y: fcy - 40 }], 'touchMove');
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active && t.firing) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active === false && t.firing === false) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  await touch([{ id: 40, x: dcx, y: dcy - 48 }, { id: 41, x: fcx, y: fcy - 40 }], 'touchEnd');

  // bfcache-restore fail-safe (#29953600): pageshow is the mirror of
  // pagehide. A shell that drops pagehide into the freezer still
  // restores the frozen heap on pageshow, so a stick/AIM·FIRE held at
  // freeze time must not resurrect. Hold drive+AIM·FIRE, dispatch ONLY
  // pageshow (fresh activation, no blur/visibilitychange/pagehide),
  // and the singleton must read released — the stick owners are
  // dropped too, so a subsequent move of the still-down finger must
  // not re-acquire (same posture as the rotate phase).
  await page.waitForTimeout(3000); // drain shells/cooldown first
  await touch([{ id: 50, x: dcx, y: dcy }, { id: 51, x: fcx, y: fcy }], 'touchStart');
  await touch([{ id: 50, x: dcx, y: dcy - 48 }, { id: 51, x: fcx, y: fcy - 40 }], 'touchMove');
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active && t.firing) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active === false && t.firing === false) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  await touch([{ id: 50, x: dcx, y: dcy - 48 }, { id: 51, x: fcx, y: fcy - 40 }], 'touchMove');
  await page.waitForTimeout(400);
  const stillReleasedAfterPageshowMove = await page.evaluate(() => {
    const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
    return t ? (t.drive.active === false && t.firing === false) : false;
  });
  expect(stillReleasedAfterPageshowMove, 'still-down finger re-acquired a stick after bfcache restore (pageshow)').toBe(true);
  await touch([{ id: 50, x: dcx, y: dcy - 48 }, { id: 51, x: fcx, y: fcy - 40 }], 'touchEnd');

  // Hybrid-device mouse fire (Lane 1 #29953603): touchLayout is on
  // (maxTouchPoints>0), so the old `!touchLayout` gate on the window
  // mousedown silenced a real mouse click entirely — a touchscreen-
  // laptop / tablet-with-mouse player held the mouse in one hand and
  // could not fire with it. Fire is now pointerType-filtered ('mouse')
  // instead. A real CDP mouse press at arena centre (away from every
  // stick) must produce a shell on this touch layout.
  await page.waitForTimeout(3000); // drain shells/cooldown so the spy only sees this shot
  await page.evaluate(() => { (window as unknown as { __shellSeen: boolean }).__shellSeen = false; });
  await page.mouse.move(195, 300);
  await page.mouse.down();
  await expect.poll(
    () => page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true),
    { timeout: 10_000 },
  ).toBe(true);
  await page.mouse.up();

  // Tank actually moved off spawn under the drive stick (sun rig follows).
  const moved = await page.evaluate(async () => {
    const w = window as unknown as { __tank2tankSunRig?: { targetPosition: number[] } };
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const rig = w.__tank2tankSunRig;
      if (rig && (Math.abs(rig.targetPosition[0]) > 2 || Math.abs(rig.targetPosition[2]) > 2)) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  });
  expect(moved, 'drive stick did not move the tank off spawn').toBe(true);

  await page.screenshot({ path: 'test-results/mobile-390x844.png' });
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});

// SCREEN-RIGHT proof (#29953618, human-playtest direction): the
// 390x844 test above proves stick-UP in the early window; stick-RIGHT
// was only unit-pinned. Fresh page, spawn heading +Z (verified via
// hullYaw diag after calibrate-turn to +Z — see
// expectShippedSpawnYaw/calibrateTurnToPlusZ above): a hard right push must displace
// the tank majority along camera-right in 1.5s (tank-relative driving
// +Z reads alongRight 0). Bound 0.3: the 135deg turn transient arcs
// the chord (same probe lesson as stick-up; settled projection is
// unit-pinned). Also the eyeballed 390x844 screenshot for this run.
test('mobile 390x844 stick-right drives right-screen from shipped spawn (calibrated +Z)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('RightTank');
  await page.getByRole('button', { name: 'Start Game' }).tap();
  await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  const drive = await boxWhenReady(page, 'drive-stick');
  const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const poseOf = () => page.evaluate(() => {
    const w = window as unknown as {
      __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
      __tank2tankCamera?: { offset: number[] };
    };
    return { p: w.__tank2tankPlayerPose?.() ?? null, off: w.__tank2tankCamera?.offset ?? null };
  });
  // Wait for the pose diag (mounts after Suspense) BEFORE touching.
  await expect.poll(async () => (await poseOf()).p !== null, { timeout: 30_000 }).toBe(true);
  const before0 = await poseOf();
  await expectShippedSpawnYaw(before0.p!, 'stick-right');
  await calibrateTurnToPlusZ(page);
  // Re-snapshot after a settle beat: calibrate keyup drift must not be charged to the push.
  await page.waitForTimeout(400);
  await calibrateTurnToPlusZ(page).catch(() => undefined);
  const before = await poseOf();
  await touch([{ id: 70, x: dcx, y: dcy }], 'touchStart');
  await touch([{ id: 70, x: dcx + 48, y: dcy }], 'touchMove');
  await page.waitForTimeout(1500);
  const after = await poseOf();
  expect(after.p && after.off, 'stick-right pose/camera missing').toBeTruthy();
  const dx = after.p!.x - before.p!.x;
  const dz = after.p!.z - before.p!.z;
  const travel = Math.hypot(dx, dz);
  const gl = Math.hypot(after.off![0], after.off![2]) || 1;
  const alongRight = dx * (after.off![2] / gl) + dz * (-after.off![0] / gl);
  expect(travel, `tank barely moved stick-right (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
  expect(alongRight, `stick-right did not drive right-screen (alongRight=${alongRight.toFixed(2)} travel=${travel.toFixed(2)}; tank-relative +Z reads 0)`)
    .toBeGreaterThan(0.3 * travel);
  await page.screenshot({ path: 'test-results/mobile-stick-right-390x844.png' });
  await touch([{ id: 70, x: dcx + 48, y: dcy }], 'touchEnd');
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});

// SCREEN-DOWN + SCREEN-LEFT proofs (#29953628): stick-up/right were
// E2E-proven (#29953616-18) but down/left were unit-only — the one
// axis pair a player hits backing out of a corridor or dodging left.
// Fresh page, shipped -PI/4 spawn pinned then calibrate-turned
// to +Z (hullYaw~pi diag, camera at 45 deg:
// screenUp=[-0.707,-0.707], right=[0.707,-0.707]):
//  - stick-DOWN must displace along -screenUp ([0.707,0.707]) within
//    1.5s (alongDown/travel > 0.5). Tank-relative driving reads <= 0
//    here (hull faces +Z=[0,1], alongDown ~ -0.707*travel) and a
//    flipped-y regression would read DOWN as up-screen — both fail.
//  - stick-LEFT must displace majority along -right ([-0.707,0.707])
//    within 1.5s (alongLeft/travel > 0.3, same 135deg-transient bound
//    as stick-right; a flipped-x regression reads strongly positive
//    alongRight instead). Tank-relative +Z reads alongLeft ~0.
// Separate pages per direction: CDP touchEnd ends ALL points and
// drive displacement can't be isolated in-place (see stick-right
// test comment) — plus spawn heading must be verified fresh.
for (const dir of [
  { name: 'down', dx: 0, dy: 48, axis: 'alongDown' as const, bound: 0.5 },
  { name: 'left', dx: -48, dy: 0, axis: 'alongLeft' as const, bound: 0.3 },
]) {
  test(`mobile 390x844 stick-${dir.name} drives ${dir.name}-screen from shipped spawn (calibrated +Z)`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    await page.goto(`/${bootstrapQuery(relay!.addr)}`);
    await page.getByPlaceholder('Tank Commander').fill(`Dir${dir.name}Tank`);
    await page.getByRole('button', { name: 'Start Game' }).tap();
    await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
    const drive = await boxWhenReady(page, 'drive-stick');
    const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const poseOf = () => page.evaluate(() => {
      const w = window as unknown as {
        __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
        __tank2tankCamera?: { offset: number[] };
      };
      return { p: w.__tank2tankPlayerPose?.() ?? null, off: w.__tank2tankCamera?.offset ?? null };
    });
    await expect.poll(async () => (await poseOf()).p !== null, { timeout: 30_000 }).toBe(true);
    const before0 = await poseOf();
    await expectShippedSpawnYaw(before0.p!, 'direction');
    await calibrateTurnToPlusZ(page);
    // Re-snapshot after a settle beat: calibrate's keyup can leave residual
    // yaw drift / physics frames that must not be charged to the push.
    await page.waitForTimeout(400);
    await calibrateTurnToPlusZ(page).catch(() => undefined);
    const before = await poseOf();
    await touch([{ id: 80, x: dcx, y: dcy }], 'touchStart');
    await touch([{ id: 80, x: dcx + dir.dx, y: dcy + dir.dy }], 'touchMove');
    await page.waitForTimeout(1500);
    const after = await poseOf();
    expect(after.p && after.off, `stick-${dir.name} pose/camera missing`).toBeTruthy();
    const dx = after.p!.x - before.p!.x;
    const dz = after.p!.z - before.p!.z;
    const travel = Math.hypot(dx, dz);
    const gl = Math.hypot(after.off![0], after.off![2]) || 1;
    const upX = -after.off![0] / gl, upZ = -after.off![2] / gl;
    const rightX = after.off![2] / gl, rightZ = -after.off![0] / gl;
    const alongDown = -(dx * upX + dz * upZ);
    const alongLeft = -(dx * rightX + dz * rightZ);
    const along = dir.axis === 'alongDown' ? alongDown : alongLeft;
    expect(travel, `tank barely moved stick-${dir.name} (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
    expect(along, `stick-${dir.name} did not drive ${dir.name}-screen (${dir.axis}=${along.toFixed(2)} travel=${travel.toFixed(2)}; tank-relative/y-flipped reads <= 0)`)
      .toBeGreaterThan(dir.bound * travel);
    await page.screenshot({ path: `test-results/mobile-stick-${dir.name}-390x844.png` });
    await touch([{ id: 80, x: dcx + dir.dx, y: dcy + dir.dy }], 'touchEnd');
    const real = realConsoleErrors(errors);
    expect(real, real.join('\n')).toEqual([]);
  });
}

// SCREEN-DIAGONAL proof (#29953629): the only deflection class where
// both stick axes are non-zero at once — the everyday phone gesture
// (push "up-right" toward where you want to go). Cardinals up/right/
// down/left are E2E-proven (#29953616-18/#29953628) but each exercises
// one axis; a sign error in either axis of the basis sum passes all
// four cardinals' mirrors only if... it doesn't: flipped-x passes
// up/down but fails left/right. The diagonal instead pins the SUM:
// at the 45deg camera (screenUp=[-.707,-.707], right=[.707,-.707]) an
// up-right push maps to desired ground dir right+screenUp=[0,-1]
// (world -Z) — exactly opposite the +Z spawn heading, so a correct
// screen-relative drive reverses straight up-right on screen with
// ~zero hull turn. Legacy tank-relative axes (throttle +.707 along
// +Z, turn -.707) drive down-left and read strongly negative along
// [0,-1]; a flipped-x or flipped-y regression reads ~0 along it
// (desired [-1,0] / [1,0]). Bound 0.5*travel, same 1.5s window.
test('mobile 390x844 stick-up-right drives up-right-screen from shipped spawn (calibrated +Z)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('DiagTank');
  await page.getByRole('button', { name: 'Start Game' }).tap();
  await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  const drive = await boxWhenReady(page, 'drive-stick');
  const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const poseOf = () => page.evaluate(() => {
    const w = window as unknown as {
      __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
    };
    return w.__tank2tankPlayerPose?.() ?? null;
  });
  await expect.poll(async () => (await poseOf()) !== null, { timeout: 30_000 }).toBe(true);
  const before0 = await poseOf();
  await expectShippedSpawnYaw(before0!, 'stick-diagonal');
  await calibrateTurnToPlusZ(page);
  // Re-snapshot after a settle beat: calibrate keyup drift must not be charged to the push.
  await page.waitForTimeout(400);
  await calibrateTurnToPlusZ(page).catch(() => undefined);
  const before = await poseOf();
  // 48px diagonal push (34,34) — same throw length as the cardinals.
  await touch([{ id: 90, x: dcx, y: dcy }], 'touchStart');
  await touch([{ id: 90, x: dcx + 34, y: dcy - 34 }], 'touchMove');
  await page.waitForTimeout(1500);
  const after = await poseOf();
  expect(after, 'stick-up-right pose missing').toBeTruthy();
  const dx = after!.x - before!.x;
  const dz = after!.z - before!.z;
  const travel = Math.hypot(dx, dz);
  const alongUpRight = -dz; // desired ground dir is world -Z at 45deg (see above)
  expect(travel, `tank barely moved stick-up-right (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
  expect(alongUpRight, `stick-up-right did not drive up-right-screen (dx=${dx.toFixed(2)} dz=${dz.toFixed(2)} travel=${travel.toFixed(2)}; tank-relative reads strongly negative, flipped-axis reads ~0)`)
    .toBeGreaterThan(0.5 * travel);
  await page.screenshot({ path: 'test-results/mobile-stick-up-right-390x844.png' });
  await touch([{ id: 90, x: dcx + 34, y: dcy - 34 }], 'touchEnd');
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});

// Down-left is the antipode of the up-right proof above: a (-34,+34)px
// push maps to desired ground dir -right-screenUp=[0,+1] (world +Z) —
// the calibrated +Z heading itself, so a correct screen-relative drive
// drives straight down-left on screen with ~zero hull turn. Legacy
// tank-relative axes (throttle -.707 along +Z = reverse, turn -.707)
// drive up-right and read strongly negative along [0,+1]; a flipped-x
// or flipped-y regression reads ~0 along it (desired [1,0] / [-1,0]).
// Bound 0.5*travel, same 1.5s window, fresh page (CDP touchEnd lesson).
test('mobile 390x844 stick-down-left drives down-left-screen from shipped spawn (calibrated +Z)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('DiagTank');
  await page.getByRole('button', { name: 'Start Game' }).tap();
  await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  const drive = await boxWhenReady(page, 'drive-stick');
  const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const poseOf = () => page.evaluate(() => {
    const w = window as unknown as {
      __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
    };
    return w.__tank2tankPlayerPose?.() ?? null;
  });
  await expect.poll(async () => (await poseOf()) !== null, { timeout: 30_000 }).toBe(true);
  const before0 = await poseOf();
  await expectShippedSpawnYaw(before0!, 'stick-diagonal');
  await calibrateTurnToPlusZ(page);
  // Re-snapshot after a settle beat: calibrate keyup drift must not be charged to the push.
  await page.waitForTimeout(400);
  await calibrateTurnToPlusZ(page).catch(() => undefined);
  const before = await poseOf();
  // 48px diagonal push (-34,+34) — same throw length as the cardinals.
  await touch([{ id: 91, x: dcx, y: dcy }], 'touchStart');
  await touch([{ id: 91, x: dcx - 34, y: dcy + 34 }], 'touchMove');
  await page.waitForTimeout(1500);
  const after = await poseOf();
  expect(after, 'stick-down-left pose missing').toBeTruthy();
  const dx = after!.x - before!.x;
  const dz = after!.z - before!.z;
  const travel = Math.hypot(dx, dz);
  const alongDownLeft = dz; // desired ground dir is world +Z at 45deg (see above)
  expect(travel, `tank barely moved stick-down-left (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
  expect(alongDownLeft, `stick-down-left did not drive down-left-screen (dx=${dx.toFixed(2)} dz=${dz.toFixed(2)} travel=${travel.toFixed(2)}; tank-relative reads strongly negative, flipped-axis reads ~0)`)
    .toBeGreaterThan(0.5 * travel);
  await page.screenshot({ path: 'test-results/mobile-stick-down-left-390x844.png' });
  await touch([{ id: 91, x: dcx - 34, y: dcy + 34 }], 'touchEnd');
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});

// TURNING-diagonal proofs (#29953631): the remaining antipode pair
// up-left/down-right — the only deflections that ask for a 90deg turn
// (desired ground +-1,0 at the 45deg camera: screenUp+(-right)=[-1.414,0],
// -screenUp+right=[1.414,0]). The up-right/down-left pair (#29953629/30)
// map to [0,-1]/[0,+1] = the spawn heading / its reverse with ~zero turn.
// Here the hull MUST slew 90deg before full drive; the 1.5s window +
// 0.3*travel bound (same 135deg-transient bound as stick-right/left)
// leaves room for that transient while still failing a dead/absent
// screen-relative mapping (a flipped-x regression reads ~0 along the
// desired axis, tank-relative reads dz-dominant).
for (const dir of [
  { name: 'up-left', dx: -34, dy: -34, target: [-1, 0] as [number, number] },
  { name: 'down-right', dx: 34, dy: 34, target: [1, 0] as [number, number] },
]) {
  test(`mobile 390x844 stick-${dir.name} drives ${dir.name}-screen from shipped spawn (calibrated +Z)`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    await page.goto(`/${bootstrapQuery(relay!.addr)}`);
    await page.getByPlaceholder('Tank Commander').fill('DiagTank');
    await page.getByRole('button', { name: 'Start Game' }).tap();
    await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
    const drive = await boxWhenReady(page, 'drive-stick');
    const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const poseOf = () => page.evaluate(() => {
      const w = window as unknown as {
        __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
      };
      return w.__tank2tankPlayerPose?.() ?? null;
    });
    await expect.poll(async () => (await poseOf()) !== null, { timeout: 30_000 }).toBe(true);
    const before0 = await poseOf();
    await expectShippedSpawnYaw(before0!, 'direction-diagonal');
    await calibrateTurnToPlusZ(page);
    // Re-snapshot after a settle beat: calibrate's keyup can leave residual
    // yaw drift / physics frames that must not be charged to the push.
    await page.waitForTimeout(400);
    await calibrateTurnToPlusZ(page).catch(() => undefined);
    const before = await poseOf();
    await touch([{ id: 92, x: dcx, y: dcy }], 'touchStart');
    await touch([{ id: 92, x: dcx + dir.dx, y: dcy + dir.dy }], 'touchMove');
    await page.waitForTimeout(1500);
    const after = await poseOf();
    expect(after, `stick-${dir.name} pose missing`).toBeTruthy();
    const dx = after!.x - before!.x;
    const dz = after!.z - before!.z;
    const travel = Math.hypot(dx, dz);
    const along = dx * dir.target[0] + dz * dir.target[1];
    expect(travel, `tank barely moved stick-${dir.name} (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
    expect(along, `stick-${dir.name} did not drive ${dir.name}-screen (along=${along.toFixed(2)} dx=${dx.toFixed(2)} dz=${dz.toFixed(2)} travel=${travel.toFixed(2)}; 90deg transient bound 0.3*travel; tank-relative reads dz-dominant, flipped-axis reads ~0)`)
      .toBeGreaterThan(0.3 * travel);
    await page.screenshot({ path: `test-results/mobile-stick-${dir.name}-390x844.png` });
    await touch([{ id: 92, x: dcx + dir.dx, y: dcy + dir.dy }], 'touchEnd');
    const real = realConsoleErrors(errors);
    expect(real, real.join('\n')).toEqual([]);
  });
}

test('mobile rotate mid-game: portrait 390x844 -> landscape 844x390 re-lays HUD live, non-overlapping, sticks survive', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('RotateTank');
  await page.getByRole('button', { name: 'Start Game' }).tap();
  await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
  await expectNonOverlappingHud(page, 390, 844);
  const portraitRadar = await boxWhenReady(page, 'radar');
  // Rotate: resize + orientationchange (Playwright setViewportSize fires resize).
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
  // Landscape geometry must arrive live (radar under scoreboard, shrunk sticks).
  // Poll via boxWhenReady, not a raw boundingBox(): under remote-runner
  // load the one-shot read returns null mid-resize (BUG-30 class — this
  // was the last raw read in the spec, #29953624 Lane 1).
  await expect.poll(async () => {
    const r = await boxWhenReady(page, 'radar', 5_000).catch(() => null);
    return r ? Math.round(r.width) : -1;
  }, { timeout: 15_000 }).toBeLessThan(Math.round(portraitRadar!.width));
  await expectNonOverlappingHud(page, 844, 390);
  const radar = await boxWhenReady(page, 'radar');
  const scoreboard = await boxWhenReady(page, 'scoreboard');
  expect(radar.y, 'radar must clear the scoreboard after live rotate').toBeGreaterThanOrEqual(scoreboard.y + scoreboard.height);
  await expect(page.getByTestId('drive-stick')).toBeVisible();
  await expect(page.getByTestId('fire-button')).toHaveCount(0); // unified AIM · FIRE — no separate button

  // Rotate-with-thumbs-down fail-safe (#29953598, sixth leg of
  // #29953591-95): hold drive+AIM·FIRE in LANDSCAPE, rotate back to
  // PORTRAIT mid-hold (no touchEnd — fingers physically still down,
  // as on a real rotate). The layout-signature flip remounts
  // TouchControls (key=signature), so the singleton must read
  // released even though no pointerup/cancel ever fires; without the
  // remount the old stick owner/id set survives and the finger's next
  // move re-latches phantom drive/fire.
  const land = await boxWhenReady(page, 'drive-stick');
  const landFire = await boxWhenReady(page, 'aim-stick');
  const lcdx = land.x + land.width / 2, ldcy = land.y + land.height / 2;
  const lfcx = landFire.x + landFire.width / 2, lfcy = landFire.y + landFire.height / 2;
  const cdp2 = await page.context().newCDPSession(page);
  const touch2 = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp2.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const lcdPush = Math.min(land.width, 96) / 2 - 4;
  await touch2([{ id: 50, x: lcdx, y: ldcy }, { id: 51, x: lfcx, y: lfcy }], 'touchStart');
  await touch2([{ id: 50, x: lcdx, y: ldcy - lcdPush }, { id: 51, x: lfcx, y: lfcy }], 'touchMove');
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active && t.firing) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active === false && t.firing === false) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  // Negative control inside the test: the same physical finger still
  // down must NOT re-acquire after the flip (its moves fail the
  // pointerId check against the remounted null owner). CDP touchMove
  // at the (now portrait) drive stick with finger 50 still active.
  const port = await boxWhenReady(page, 'drive-stick');
  const pcx = port.x + port.width / 2, pcy = port.y + port.height / 2;
  await touch2([{ id: 50, x: pcx, y: pcy - 48 }, { id: 51, x: lfcx, y: lfcy - 30 }], 'touchMove');
  await page.waitForTimeout(800);
  const stillReleased = await page.evaluate(() => {
    const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
    return t ? (t.drive.active === false && t.firing === false) : false;
  });
  expect(stillReleased, 'still-down finger re-acquired a stick after rotate flip').toBe(true);
  await touch2([{ id: 50, x: pcx, y: pcy - 48 }, { id: 51, x: lfcx, y: lfcy - 30 }], 'touchEnd');
  await page.screenshot({ path: 'test-results/mobile-rotated-844x390.png' });
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});

test.describe('mobile landscape 844x390', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('mobile 844x390: twin sticks drive+aim+fire multi-touch, HUD non-overlapping, zero errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

    await page.goto(`/${bootstrapQuery(relay!.addr)}`);
    await page.getByPlaceholder('Tank Commander').fill('LandscapeTank');
    await page.getByRole('button', { name: 'Start Game' }).tap();

    await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('aim-stick')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('aim-stick')).toContainText('AIM · FIRE');
    await expect(page.getByTestId('fire-button')).toHaveCount(0);
    await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });

    // Short-landscape geometry: shrunk sticks, radar tucked under the
    // scoreboard, HP/hint row clear of the sticks — nothing overlaps (incl. the
    // scoreboard the portrait lift used to slide the radar under).
    await expectNonOverlappingHud(page, 844, 390);
    const radar = await boxWhenReady(page, 'radar');
    const scoreboard = await boxWhenReady(page, 'scoreboard');
    expect(radar.y, 'radar must clear the scoreboard in landscape').toBeGreaterThanOrEqual(scoreboard.y + scoreboard.height);
    // Unified AIM · FIRE stick keeps the full stick-base size in
    // landscape too (96px design) — measured live, not unit-only.
    const aimAtRest = await boxWhenReady(page, 'aim-stick');
    expect(Math.min(aimAtRest!.width, aimAtRest!.height), `landscape AIM · FIRE stick must measure >=95px (got ${aimAtRest!.width}x${aimAtRest!.height})`).toBeGreaterThanOrEqual(95);

    const drive = await boxWhenReady(page, 'drive-stick');
    const aim = await boxWhenReady(page, 'aim-stick');

    await page.evaluate(() => {
      const w = window as unknown as { __shellSeen: boolean };
      w.__shellSeen = false;
      const check = () => {
        const el = document.querySelector('[data-testid="shell-count"]');
        if (el && el.textContent !== '0') { w.__shellSeen = true; }
      };
      new MutationObserver(check).observe(document.body, { childList: true, characterData: true, subtree: true });
      check();
    });

    const cdp = await page.context().newCDPSession(page);
    const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
    const acx = aim!.x + aim!.width / 2, acy = aim!.y + aim!.height / 2;
    const push = Math.min(drive!.width, 96) / 2 - 4;
    await touch([{ id: 1, x: dcx, y: dcy }, { id: 2, x: acx, y: acy }], 'touchStart');
    await touch([{ id: 1, x: dcx, y: dcy - push }, { id: 2, x: acx + push * 0.7, y: acy - push * 0.7 }], 'touchMove');
    await page.waitForTimeout(500);
    // WHILE-HELD occlusion, landscape (#29953618): portrait proved a
    // floating stick never covers radar/HP/scoreboard/hint (#29953617);
    // landscape has its own floatZonePx/radar tuck — prove it live too
    // incl. a zone-top aim spawn (deflect hard up from the zone ceiling).
    await expectFloatingSticksClearHud(page);
    const aimNow = await boxWhenReady(page, 'aim-stick');
    const azTopY = aimNow.y + aimNow.height / 2 - 110; // near landscape zone ceiling (148px band)
    const azx = Math.min(aimNow.x + aimNow.width / 2, 844 - 60);
    await touch([{ id: 1, x: dcx, y: dcy - push }, { id: 60, x: azx, y: azTopY }], 'touchStart');
    await touch([{ id: 1, x: dcx, y: dcy - push }, { id: 60, x: azx, y: azTopY - 34 }], 'touchMove');
    await page.waitForTimeout(400);
    await expectFloatingSticksClearHud(page);
    await page.screenshot({ path: 'test-results/mobile-floating-held-844x390.png' });
    await touch([{ id: 60, x: azx, y: azTopY - 34 }], 'touchEnd');
    await touch([{ id: 1, x: dcx, y: dcy - push }], 'touchStart');
    await touch([{ id: 1, x: dcx, y: dcy - push }], 'touchMove');
    await page.waitForTimeout(1600);
    const firedBySticks = await page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true);
    expect(firedBySticks, 'holding the unified AIM · FIRE stick must auto-fire while held (landscape)').toBe(true);
    // Isolated unified AIM · FIRE path: release both thumbs, wait out
    // cooldown (0.38s) + shell life (2.2s), reset the spy, hold the
    // right stick alone; release must stop firing immediately.
    await touch([{ id: 1, x: dcx, y: dcy - push }, { id: 2, x: acx + push * 0.7, y: acy - push * 0.7 }], 'touchEnd');
    await page.waitForTimeout(3000);
    await page.evaluate(() => { (window as unknown as { __shellSeen: boolean }).__shellSeen = false; });
    const fcx = acx, fcy = acy;
    await touch([{ id: 3, x: fcx, y: fcy }], 'touchStart');
    await touch([{ id: 3, x: fcx, y: fcy - push * 0.7 }], 'touchMove');
    await page.waitForTimeout(900);
    await touch([{ id: 3, x: fcx, y: fcy - push * 0.7 }], 'touchEnd');
    await expect.poll(
      () => page.evaluate(() => {
        const t = (window as unknown as { __tank2tankTouchInput?: { firing: boolean } }).__tank2tankTouchInput;
        return t ? t.firing === false : false;
      }),
      { timeout: 5_000 },
    ).toBe(true);
    await expect.poll(
      () => page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true),
      { timeout: 10_000 },
    ).toBe(true);

    const moved = await page.evaluate(async () => {
      const w = window as unknown as { __tank2tankSunRig?: { targetPosition: number[] } };
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const rig = w.__tank2tankSunRig;
        if (rig && (Math.abs(rig.targetPosition[0]) > 2 || Math.abs(rig.targetPosition[2]) > 2)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    });
    expect(moved, 'drive stick did not move the tank off spawn').toBe(true);

    await page.screenshot({ path: 'test-results/mobile-844x390.png' });
    const real = realConsoleErrors(errors);
    expect(real, real.join('\n')).toEqual([]);
  });
});

// LANDSCAPE screen-relative drive proofs (#29953633): the 8-point
// compass matrix is portrait-only — the 844x390 twin-sticks test
// above asserts only that the tank MOVES off spawn (sun-rig target),
// so a landscape-only screen-flip (e.g. a pan-basis regression keyed
// to the landscape camera aspect) would pass it while driving the
// wrong way on the orientation phones game in. Fresh page per
// direction (CDP touchEnd ends ALL points; spawn heading re-verified
// per page). Same bounds as portrait: up >0.5*travel (135deg turn
// transient; tank-relative +Z reads -0.707), right >0.3*travel
// (tank-relative +Z reads ~0). Camera offset diag gives the live
// pan basis exactly as in the portrait proofs.
for (const dir of [
  { name: 'up', dx: 0, dy: -48, bound: 0.5 },
  { name: 'right', dx: 48, dy: 0, bound: 0.3 },
]) {
  test(`mobile 844x390 stick-${dir.name} drives ${dir.name}-screen from shipped spawn (calibrated +Z)`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    await page.goto(`/${bootstrapQuery(relay!.addr)}`);
    await page.getByPlaceholder('Tank Commander').fill(`Land${dir.name}`);
    await page.getByRole('button', { name: 'Start Game' }).tap();
    await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
    const drive = await boxWhenReady(page, 'drive-stick');
    const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const poseOf = () => page.evaluate(() => {
      const w = window as unknown as {
        __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
        __tank2tankCamera?: { offset: number[] };
      };
      return { p: w.__tank2tankPlayerPose?.() ?? null, off: w.__tank2tankCamera?.offset ?? null };
    });
    await expect.poll(async () => (await poseOf()).p !== null, { timeout: 30_000 }).toBe(true);
    const before0 = await poseOf();
    await expectShippedSpawnYaw(before0.p!, 'direction');
    await calibrateTurnToPlusZ(page);
    // Re-snapshot after a settle beat: calibrate's keyup can leave residual
    // yaw drift / physics frames that must not be charged to the push.
    await page.waitForTimeout(400);
    await calibrateTurnToPlusZ(page).catch(() => undefined);
    const before = await poseOf();
    await touch([{ id: 71, x: dcx, y: dcy }], 'touchStart');
    await touch([{ id: 71, x: dcx + dir.dx, y: dcy + dir.dy }], 'touchMove');
    await page.waitForTimeout(1500);
    const after = await poseOf();
    expect(after.p && after.off, `landscape stick-${dir.name} pose/camera missing`).toBeTruthy();
    const dx = after.p!.x - before.p!.x;
    const dz = after.p!.z - before.p!.z;
    const travel = Math.hypot(dx, dz);
    const gl = Math.hypot(after.off![0], after.off![2]) || 1;
    const alongRight = dx * (after.off![2] / gl) + dz * (-after.off![0] / gl);
    const alongUp = dx * (-after.off![0] / gl) + dz * (-after.off![2] / gl);
    const along = dir.name === 'up' ? alongUp : alongRight;
    expect(travel, `tank barely moved landscape stick-${dir.name} (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
    expect(along, `landscape stick-${dir.name} did not drive ${dir.name}-screen (along=${along.toFixed(2)} travel=${travel.toFixed(2)}; tank-relative +Z reads ${dir.name === 'up' ? 'alongUp ~-0.707*travel' : 'alongRight ~0'})`)
      .toBeGreaterThan(dir.bound * travel);
    await page.screenshot({ path: `test-results/mobile-land-stick-${dir.name}-844x390.png` });
    await touch([{ id: 71, x: dcx + dir.dx, y: dcy + dir.dy }], 'touchEnd');
    const real = realConsoleErrors(errors);
    expect(real, real.join('\n')).toEqual([]);
  });
}

// Entry-screen fit (#29953601): the HomeScreen box's natural height
// (~447px) overflowed a short-landscape phone (844x390) — probe showed
// box top -9px / bottom 399px with the page locked overflow:hidden, so
// the title and touch hint clipped off-screen with no scroll to reach
// them. useTouchLayout must rescale it LIVE on rotate (signature is the
// re-render trigger) so the box fits at both orientations, on-screen:
// rotate on the entry screen only (no Start Game yet — the in-game HUD
// phases above already cover the arena side).
test.describe('mobile 844x390 entry screen', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('home screen box fits short landscape, rescales on rotate to portrait', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    await page.goto('/');
    const box = page.getByTestId('home-screen-box');
    await expect(box).toBeVisible({ timeout: 30_000 });
    const assertFits = async (w: number, h: number) => {
      // boxWhenReady polls: boundingBox() is a one-shot read that returns
      // null while the rescaled box settles after a rotate (BUG-30 class,
      // QA @4cf8f10) — only the wait is polled, the fit asserts unchanged.
      const r = await boxWhenReady(page, 'home-screen-box', 30_000);
      expect(r.x, 'home box off left edge').toBeGreaterThanOrEqual(-1);
      expect(r.y, 'home box off top edge (title clipped)').toBeGreaterThanOrEqual(-1);
      expect(r.x + r.width, 'home box off right edge').toBeLessThanOrEqual(w + 1);
      expect(r.y + r.height, 'home box off bottom edge (hint clipped)').toBeLessThanOrEqual(h + 1);
      // title + input + Start Game all actually visible, not just in the page flow
      await expect(page.getByRole('heading', { name: 'Tank2Tank' })).toBeVisible();
      await expect(page.getByPlaceholder('Tank Commander')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Start Game' })).toBeVisible();
      await expect(page.getByTestId('controls-hint')).toBeVisible();
    };
    await assertFits(844, 390);
    const landH = (await boxWhenReady(page, 'home-screen-box', 30_000)).height;
    // Visual-viewport shrink (#29953656 Lane 1): NO layout resize, NO
    // orientation flip — the on-screen keyboard shrinks
    // window.visualViewport.height. HomeScreen must rescale live and
    // the box must fit the VISIBLE height (250px), not the 390px
    // layout height. Simulated by overriding visualViewport.height +
    // firing its resize event; the component's own scale is read back
    // via the box height (must shrink vs the 390px-tall step, and fit).
    await page.evaluate(() => {
      const vv = window.visualViewport;
      if (!vv) return;
      Object.defineProperty(vv, 'height', { value: 250, configurable: true });
      vv.dispatchEvent(new Event('resize'));
    });
    await expect.poll(async () => Math.round((await boxWhenReady(page, 'home-screen-box', 2_000)).height), { timeout: 15_000 }).toBeLessThan(Math.round(landH));
    const shrunk = await boxWhenReady(page, 'home-screen-box', 30_000);
    expect(shrunk.height, 'box must fit the 250px visual viewport, not clip at the 390px layout height').toBeLessThanOrEqual(250);
    expect(shrunk.y, 'box top clipped under visual-viewport shrink').toBeGreaterThanOrEqual(-1);
    await expect(page.getByRole('heading', { name: 'Tank2Tank' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start Game' })).toBeVisible();
    // Restore the real visualViewport (rotate phase below resizes for real).
    await page.evaluate(() => {
      const vv = window.visualViewport;
      if (!vv) return;
      Object.defineProperty(vv, 'height', { value: window.innerHeight, configurable: true });
      vv.dispatchEvent(new Event('resize'));
    });
    // Rotate on the entry screen: box must rescale back up (taller in
    // portrait, still fully on-screen) instead of keeping the compact
    // landscape scale.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
    // Poll the HEIGHT via boxWhenReady too: a one-shot boundingBox()
    // can return null mid-rescale and the old `?? -1` silently failed
    // (BUG-30 class, swept #29953622) — poll boxWhenReady and compare
    // heights; the >landH assert is unchanged, only the read waits.
    await expect.poll(async () => Math.round((await boxWhenReady(page, 'home-screen-box', 2_000)).height), { timeout: 15_000 }).toBeGreaterThan(Math.round(landH));
    await assertFits(390, 844);
    await page.screenshot({ path: 'test-results/mobile-home-390x844.png' });
    const real = realConsoleErrors(errors);
    expect(real, real.join('\n')).toEqual([]);
  });
});

// MID-SCREEN floating spawn (#29953646, human directive 2026-12-14:
// "touch anywhere in their screen half spawns the stick"). Before
// this slice the zones were 176/148px bottom bands, so a thumb at
// mid-arena (y=380 on 390x844 — the natural place once the camera
// pulls back) hit NOTHING. Now the zone is full-height and the
// spawned origin clamps just below the lifted HUD row: the stick
// must visibly spawn there (base top >= hint bottom edge), clear
// radar/HP/scoreboard/hint while deflected, drive the tank, and
// release despawn. Screen-relative drive is re-proven from this
// mid-screen spawn (stick-up from a y=380 origin, same early-window
// up-screen contract as the corner tests).
test('mobile 390x844 mid-screen thumb spawns floating stick below HUD and drives', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('MidTank');
  await page.getByRole('button', { name: 'Start Game' }).tap();
  await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  const cdp = await page.context().newCDPSession(page);
  const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const poseOf = () => page.evaluate(() => {
    const w = window as unknown as {
      __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
      __tank2tankCamera?: { offset: number[] };
    };
    return { p: w.__tank2tankPlayerPose?.() ?? null, off: w.__tank2tankCamera?.offset ?? null };
  });
  await expect.poll(async () => (await poseOf()).p !== null, { timeout: 30_000 }).toBe(true);
  const before = await poseOf();
  // Mid-arena thumb on the LEFT half (x=90, y=380): inside the old
  // dead zone (176px band top was y=668). Deflect straight up.
  await touch([{ id: 100, x: 90, y: 380 }], 'touchStart');
  await touch([{ id: 100, x: 90, y: 332 }], 'touchMove');
  await expect.poll(() => page.evaluate(() => {
    const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean } } }).__tank2tankTouchInput;
    return t ? t.drive.active : false;
  }), { timeout: 5_000 }).toBe(true);
  // Spawned base: clamped just below the lifted HUD row — centre must
  // be at/below the hint bottom edge (844-240=604 + base/2 inset is
  // handled inside; assert base TOP clears the live hint box) and
  // far above the idle corner ghost (the old band could never spawn
  // a base this high).
  const spawned = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="drive-stick"]');
    const hint = document.querySelector('[data-testid="controls-hint-pill"]');
    if (!el || !hint) return null;
    const r = el.getBoundingClientRect(); const h = hint.getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, top: r.top, hintBottom: h.bottom };
  });
  expect(spawned, 'drive stick missing after mid-screen touch').not.toBeNull();
  expect(spawned!.top, `mid-screen spawn covers the hint row (stick top ${spawned!.top.toFixed(0)} vs hint bottom ${spawned!.hintBottom.toFixed(0)})`).toBeGreaterThanOrEqual(spawned!.hintBottom - 1);
  expect(spawned!.cy, `mid-screen thumb did not spawn a floating stick (centre y=${spawned!.cy.toFixed(0)}; idle ghost ~716, clamped spawn ~672)`).toBeLessThan(700);
  await expectFloatingSticksClearHud(page);
  await page.waitForTimeout(1500);
  const after = await poseOf();
  expect(after.p && after.off, 'mid-screen pose/camera missing').toBeTruthy();
  const dx = after.p!.x - before.p!.x;
  const dz = after.p!.z - before.p!.z;
  const travel = Math.hypot(dx, dz);
  const gl = Math.hypot(after.off![0], after.off![2]) || 1;
  const alongUp = dx * (-after.off![0] / gl) + dz * (-after.off![2] / gl);
  expect(travel, `tank barely moved from mid-screen spawn (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
  expect(alongUp, `mid-screen stick-up did not drive up-screen (alongUp=${alongUp.toFixed(2)} travel=${travel.toFixed(2)})`).toBeGreaterThan(0.5 * travel);
  await page.screenshot({ path: 'test-results/mobile-mid-screen-spawn-390x844.png' });
  await touch([{ id: 100, x: 90, y: 332 }], 'touchEnd');
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});

// MID-SCREEN DIRECTION FIDELITY (#29953647): the visual base clamps
// below the HUD row, but deflection must be measured from the RAW
// thumb-down point. Before this fix a mid-arena thumb (y=380 on
// 390x844) clamped its origin to y=668, so pushing RIGHT read as
// up-right (288px up-bias) — the exact "stick-up != up-screen"
// playtest complaint in floating form. Push RIGHT from the clamped
// spawn: the tank must travel right-screen-majority.
test('mobile 390x844 mid-screen stick-right drives right-screen (no clamp bias)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('MidRightTank');
  await page.getByRole('button', { name: 'Start Game' }).tap();
  await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  const cdp = await page.context().newCDPSession(page);
  const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const poseOf = () => page.evaluate(() => {
    const w = window as unknown as {
      __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
      __tank2tankCamera?: { offset: number[] };
    };
    return { p: w.__tank2tankPlayerPose?.() ?? null, off: w.__tank2tankCamera?.offset ?? null };
  });
  await expect.poll(async () => (await poseOf()).p !== null, { timeout: 30_000 }).toBe(true);
  const before = await poseOf();
  // Mid-arena LEFT-half thumb (90,380) -> clamped visual spawn below
  // the HUD row. Push RIGHT (+52px): a correct stick reads pure right;
  // the pre-fix clamped-origin stick read up-right.
  await touch([{ id: 101, x: 90, y: 380 }], 'touchStart');
  await touch([{ id: 101, x: 142, y: 380 }], 'touchMove');
  await expect.poll(() => page.evaluate(() => {
    const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean; x: number; y: number } } }).__tank2tankTouchInput;
    return t ? t.drive.active : false;
  }), { timeout: 5_000 }).toBe(true);
  // Direction fidelity at the singleton: pure right (x ~ +1, y ~ 0).
  // Pre-fix this read (~0.17, ~-0.98) — up-dominated.
  const vec = await page.evaluate(() => {
    const t = (window as unknown as { __tank2tankTouchInput?: { drive: { x: number; y: number } } }).__tank2tankTouchInput;
    return t ? { x: t.drive.x, y: t.drive.y } : null;
  });
  expect(vec, 'drive vector missing').not.toBeNull();
  expect(vec!.x, `mid-screen stick-right vector not right-dominant (x=${vec!.x.toFixed(2)} y=${vec!.y.toFixed(2)}; clamped-origin reads up-dominant)`).toBeGreaterThan(0.7);
  expect(Math.abs(vec!.y), `mid-screen stick-right vector biased up-screen (y=${vec!.y.toFixed(2)}; pre-fix ~-0.98)`).toBeLessThan(0.3);
  await page.waitForTimeout(1500);
  const after = await poseOf();
  expect(after.p && after.off, 'mid-screen pose/camera missing').toBeTruthy();
  const dx = after.p!.x - before.p!.x;
  const dz = after.p!.z - before.p!.z;
  const travel = Math.hypot(dx, dz);
  const gl = Math.hypot(after.off![0], after.off![2]) || 1;
  const rx = after.off![2] / gl, rz = -after.off![0] / gl; // screen-right ground dir
  const alongRight = dx * rx + dz * rz;
  expect(travel, `tank barely moved from mid-screen stick-right (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
  expect(alongRight, `mid-screen stick-right did not drive right-screen (alongRight=${alongRight.toFixed(2)} travel=${travel.toFixed(2)}; clamp-biased stick reads up-screen)`).toBeGreaterThan(0.5 * travel);
  await page.screenshot({ path: 'test-results/mobile-mid-screen-right-390x844.png' });
  await touch([{ id: 101, x: 142, y: 380 }], 'touchEnd');
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});

// LANDSCAPE MID-SCREEN FLOATING PROOFS (#29953648): #29953646/#29953647
// proved full-height floating spawns + raw-point deflection in PORTRAIT
// only. Landscape has its own clamp inputs (base 96px, hudClearBottom
// 196 on a 390px-tall frame -> minOriginY 194): a landscape-only wiring
// regression (wrong hudClearBottom fed, origin-relative deflection
// reverting in the landscape mount, centre swallowing the spawn)
// would pass every portrait proof and the corner-spawn landscape tests.
// Mid-arena left-half thumb (90,120): old shallow band could never spawn
// there (148px band top ~242); the clamped origin (~242) must clear the
// live HP/hint row, deflect from the RAW point, and drive up-screen.
// Fresh page per gesture (CDP touchEnd ends ALL points).
test.describe('mobile 844x390 mid-screen floating sticks', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('mobile 844x390 mid-screen thumb spawns floating stick below HUD and drives up-screen', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    await page.goto(`/${bootstrapQuery(relay!.addr)}`);
    await page.getByPlaceholder('Tank Commander').fill('LandMidTank');
    await page.getByRole('button', { name: 'Start Game' }).tap();
    await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
    const cdp = await page.context().newCDPSession(page);
    const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const poseOf = () => page.evaluate(() => {
      const w = window as unknown as {
        __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
        __tank2tankCamera?: { offset: number[] };
      };
      return { p: w.__tank2tankPlayerPose?.() ?? null, off: w.__tank2tankCamera?.offset ?? null };
    });
    await expect.poll(async () => (await poseOf()).p !== null, { timeout: 30_000 }).toBe(true);
    const before0 = await poseOf();
    await expectShippedSpawnYaw(before0.p!, 'direction');
    await calibrateTurnToPlusZ(page);
    // Re-snapshot after a settle beat: calibrate's keyup can leave residual
    // yaw drift / physics frames that must not be charged to the push.
    await page.waitForTimeout(400);
    await calibrateTurnToPlusZ(page).catch(() => undefined);
    const before = await poseOf();
    // Mid-arena LEFT-half thumb (90,120): inside the old dead zone
    // (148px band top was y~242). Deflect straight up (-38px travel).
    await touch([{ id: 110, x: 90, y: 120 }], 'touchStart');
    await touch([{ id: 110, x: 90, y: 82 }], 'touchMove');
    await expect.poll(() => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean } } }).__tank2tankTouchInput;
      return t ? t.drive.active : false;
    }), { timeout: 5_000 }).toBe(true);
    // Spawned base: clamped just below the lifted HP/hint row (on a
    // 844x390 frame the row sits ~194 from the bottom, so centre ~242);
    // its TOP must clear the live HP pill bottom edge, and the centre
    // must sit far above the idle corner ghost (~294).
    const spawned = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="drive-stick"]');
      const hp = document.querySelector('[data-testid="hp-pill"]');
      if (!el || !hp) return null;
      const r = el.getBoundingClientRect(); const h = hp.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, top: r.top, hpBottom: h.bottom, w: r.width, h: r.height };
    });
    expect(spawned, 'drive stick missing after landscape mid-screen touch').not.toBeNull();
    expect(spawned!.w, `landscape drive base must be the shrunk 96px (got ${spawned!.w.toFixed(0)})`).toBeGreaterThanOrEqual(95);
    expect(spawned!.top, `landscape mid-screen spawn covers the HP row (stick top ${spawned!.top.toFixed(0)} vs HP bottom ${spawned!.hpBottom.toFixed(0)})`).toBeGreaterThanOrEqual(spawned!.hpBottom - 1);
    expect(spawned!.cy, `landscape mid-screen thumb did not spawn a floating stick (centre y=${spawned!.cy.toFixed(0)}; idle ghost ~294, clamped spawn ~242)`).toBeLessThan(275);
    await expectFloatingSticksClearHud(page);
    await page.waitForTimeout(1500);
    const after = await poseOf();
    expect(after.p && after.off, 'landscape mid-screen pose/camera missing').toBeTruthy();
    const dx = after.p!.x - before.p!.x;
    const dz = after.p!.z - before.p!.z;
    const travel = Math.hypot(dx, dz);
    const gl = Math.hypot(after.off![0], after.off![2]) || 1;
    const alongUp = dx * (-after.off![0] / gl) + dz * (-after.off![2] / gl);
    expect(travel, `tank barely moved from landscape mid-screen spawn (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
    expect(alongUp, `landscape mid-screen stick-up did not drive up-screen (alongUp=${alongUp.toFixed(2)} travel=${travel.toFixed(2)})`).toBeGreaterThan(0.5 * travel);
    await page.screenshot({ path: 'test-results/mobile-land-mid-screen-spawn-844x390.png' });
    await touch([{ id: 110, x: 90, y: 82 }], 'touchEnd');
    const real = realConsoleErrors(errors);
    expect(real, real.join('\n')).toEqual([]);
  });

  // LANDSCAPE CLAMP-BIAS FIDELITY (#29953647 landscape twin): pushing
  // RIGHT from a clamped mid-arena spawn must read pure right. A
  // landscape-restore of clamped-origin deflection reads up-right
  // (clamp offset ~122px >> 38px travel -> y ~ -0.95).
  test('mobile 844x390 mid-screen stick-right drives right-screen (no clamp bias)', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    await page.goto(`/${bootstrapQuery(relay!.addr)}`);
    await page.getByPlaceholder('Tank Commander').fill('LandMidRight');
    await page.getByRole('button', { name: 'Start Game' }).tap();
    await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
    const cdp = await page.context().newCDPSession(page);
    const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const poseOf = () => page.evaluate(() => {
      const w = window as unknown as {
        __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
        __tank2tankCamera?: { offset: number[] };
      };
      return { p: w.__tank2tankPlayerPose?.() ?? null, off: w.__tank2tankCamera?.offset ?? null };
    });
    await expect.poll(async () => (await poseOf()).p !== null, { timeout: 30_000 }).toBe(true);
    const before = await poseOf();
    // Mid-arena LEFT-half thumb (90,120) -> clamped visual spawn below
    // the HP row (~242). Push RIGHT (+38px = full landscape travel).
    await touch([{ id: 111, x: 90, y: 120 }], 'touchStart');
    await touch([{ id: 111, x: 128, y: 120 }], 'touchMove');
    await expect.poll(() => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean } } }).__tank2tankTouchInput;
      return t ? t.drive.active : false;
    }), { timeout: 5_000 }).toBe(true);
    const vec = await page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { x: number; y: number } } }).__tank2tankTouchInput;
      return t ? { x: t.drive.x, y: t.drive.y } : null;
    });
    expect(vec, 'landscape drive vector missing').not.toBeNull();
    expect(vec!.x, `landscape mid-screen stick-right vector not right-dominant (x=${vec!.x.toFixed(2)} y=${vec!.y.toFixed(2)}; clamped-origin reads up-dominant)`).toBeGreaterThan(0.7);
    expect(Math.abs(vec!.y), `landscape mid-screen stick-right vector biased up-screen (y=${vec!.y.toFixed(2)}; clamped-origin ~-0.95)`).toBeLessThan(0.3);
    await expectFloatingSticksClearHud(page);
    await page.waitForTimeout(1500);
    const after = await poseOf();
    expect(after.p && after.off, 'landscape mid-screen-right pose/camera missing').toBeTruthy();
    const dx = after.p!.x - before.p!.x;
    const dz = after.p!.z - before.p!.z;
    const travel = Math.hypot(dx, dz);
    const gl = Math.hypot(after.off![0], after.off![2]) || 1;
    const alongRight = dx * (after.off![2] / gl) + dz * (-after.off![0] / gl);
    expect(travel, `tank barely moved from landscape mid-screen stick-right (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
    expect(alongRight, `landscape mid-screen stick-right did not drive right-screen (alongRight=${alongRight.toFixed(2)} travel=${travel.toFixed(2)}; clamp-biased stick reads up-screen)`).toBeGreaterThan(0.5 * travel);
    await page.screenshot({ path: 'test-results/mobile-land-mid-screen-right-844x390.png' });
    await touch([{ id: 111, x: 128, y: 120 }], 'touchEnd');
    const real = realConsoleErrors(errors);
    expect(real, real.join('\n')).toEqual([]);
  });
});

// BUSY-ARENA scoreboard growth (#29953650): every prior mobile proof
// ran with the 3 local rows (me + 2 dummies) — the only roster a
// single-peer phone ever sees locally. The scoreboard had NO
// max-height, so each real remote peer added a ~23px row downward:
// portrait over the P2P pill (top:118), landscape over the radar
// (top:120) — the busier the arena, the more HUD a phone lost.
// Inject 8 synthetic remotes through the REAL state handler
// (__tank2tankInjectRemotes, same diagnostic class as the hit
// injector): 11 players total. The touch scoreboard must stay
// EXACTLY its 3-row shipped height (overflow count rides the header
// line), `+8` must read in the header, and the whole HUD must stay
// non-overlapping. Negative control: cap reverted (slice removed)
// grows the box ~8 rows and overlaps both neighbours — fails here.
for (const cfg of [
  { name: '390x844', width: 390, height: 844, shot: 'test-results/mobile-busy-390x844.png' },
  { name: '844x390', width: 844, height: 390, shot: 'test-results/mobile-busy-844x390.png' },
]) {
  test.describe(`mobile busy arena ${cfg.name}`, () => {
    test.use({ viewport: { width: cfg.width, height: cfg.height }, hasTouch: true, isMobile: true });

    test(`mobile ${cfg.name}: 11-player scoreboard stays capped, HUD non-overlapping`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

      await page.goto(`/${bootstrapQuery(relay!.addr)}`);
      await page.getByPlaceholder('Tank Commander').fill('BusyTank');
      await page.getByRole('button', { name: 'Start Game' }).tap();
      await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
      await expect(page.getByTestId('scoreboard')).toBeVisible({ timeout: 30_000 });

      // Baseline: the shipped 3-row box (me + 2 range dummies).
      const before = await boxWhenReady(page, 'scoreboard');
      await expect.poll(async () => page.getByTestId('scoreboard-more').count(), { timeout: 5_000 }).toBe(0);

      const injected = await page.evaluate(() => {
        const w = window as unknown as { __tank2tankInjectRemotes?: (n: number) => number };
        return w.__tank2tankInjectRemotes ? w.__tank2tankInjectRemotes(8) : -1;
      });
      expect(injected, '__tank2tankInjectRemotes surface missing (diagnostic wiring reverted?)').toBe(8);
      await expect(page.getByTestId('remote-count')).toHaveText('8', { timeout: 15_000 });
      await expect(page.getByTestId('scoreboard-more')).toContainText('+8', { timeout: 15_000 });

      // Height identical to the 3-row baseline (cap rebuilds the
      // shipped box; the overflow count rides the header line).
      const after = await boxWhenReady(page, 'scoreboard');
      expect(after.height, `busy-arena scoreboard grew (${before.height}px -> ${after.height}px at 11 players)`).toBeLessThanOrEqual(before.height + 2);
      expect(after.height, `busy-arena scoreboard collapsed (${after.height}px)`).toBeGreaterThanOrEqual(80);

      await expectNonOverlappingHud(page, cfg.width, cfg.height);
      await page.screenshot({ path: cfg.shot });
      const real = realConsoleErrors(errors);
      expect(real, real.join('\n')).toEqual([]);
    });
  });
}

// Duplicate-callsign scoreboard rows (#29953653 Lane 1): the touch
// scoreboard keyed rows by NAME, but callsigns are not unique (no
// uniqueness check at entry) — a second player named exactly like me
// collided on the React key and one row was dropped/mismatched (hp
// flicker). Inject the twin through the REAL state handler (index 0
// of __tank2tankInjectRemotes reuses MY callsign at hp 66): BOTH rows
// must render as distinct fighter ids with their own hp, the local
// row first, the capped box height unchanged, HUD non-overlapping.
// Negative control: key reverted to s.name -> the hp-66 twin row is
// gone (or the local row reads 66) and this fails.
for (const cfg of [
  { name: '390x844', width: 390, height: 844, shot: 'test-results/mobile-dupname-390x844.png' },
  { name: '844x390', width: 844, height: 390, shot: 'test-results/mobile-dupname-844x390.png' },
]) {
  test.describe(`mobile duplicate callsign ${cfg.name}`, () => {
    test.use({ viewport: { width: cfg.width, height: cfg.height }, hasTouch: true, isMobile: true });

    test(`mobile ${cfg.name}: twin callsign rows coexist by fighter id, HUD clear`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

      await page.goto(`/${bootstrapQuery(relay!.addr)}`);
      await page.getByPlaceholder('Tank Commander').fill('TwinTank');
      await page.getByRole('button', { name: 'Start Game' }).tap();
      await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
      const before = await boxWhenReady(page, 'scoreboard');

      const injected = await page.evaluate(() => {
        const w = window as unknown as { __tank2tankInjectRemotes?: (n: number) => number };
        return w.__tank2tankInjectRemotes ? w.__tank2tankInjectRemotes(1) : -1;
      });
      expect(injected, '__tank2tankInjectRemotes surface missing').toBe(1);

      // The twin is roster row 4 (me + 2 dummies + twin) — correctly
      // FOLDED into the header `+1` by the 3-row touch cap, so assert
      // the twin's distinct identity through the cap bookkeeping, not
      // a 4th visible row: remote-count=1, overflow exactly +1, and
      // the VISIBLE local TwinTank row still reads hp 100 (name-keying
      // dropped/mismatched the twin's DOM node and could overwrite
      // this row with the twin's hp 66 — the live probe of this exact
      // flow showed rows [local:100, dummies] with more=+1).
      await expect(page.getByTestId('remote-count')).toHaveText('1', { timeout: 15_000 });
      await expect(page.getByTestId('scoreboard-more')).toContainText('+1', { timeout: 15_000 });
      const localTwin = page.locator('[data-testid="scoreboard"] [data-player-id="local"]');
      await expect(localTwin).toHaveAttribute('data-player', 'TwinTank');
      await expect(localTwin).toHaveAttribute('data-hp', '100');

      // The cap contract still holds with the twin in: my row visible,
      // overflow still rides the header line, box height unchanged.
      await page.evaluate(() => {
        const w = window as unknown as { __tank2tankInjectRemotes?: (n: number) => number };
        w.__tank2tankInjectRemotes?.(8);
      });
      await expect(page.getByTestId('remote-count')).toHaveText('8', { timeout: 15_000 });
      await expect(page.getByTestId('scoreboard-more')).toContainText('+8', { timeout: 15_000 });
      await expect.poll(async () =>
        page.locator('[data-testid="scoreboard"] [data-player-id="local"]').count(), { timeout: 10_000 }).toBe(1);
      // …and after the 8-inject the twin (e2e-remote-0, same callsign,
      // hp 66) re-asserts through the SECOND injection pass: seq
      // advances, roster still 8 distinct ids — no name-keyed row ever
      // overwrites the local row's hp.
      await expect(localTwin).toHaveAttribute('data-hp', '100');
      const after = await boxWhenReady(page, 'scoreboard');
      expect(after.height, `duplicate-callsign scoreboard grew (${before.height}px -> ${after.height}px)`).toBeLessThanOrEqual(before.height + 2);

      await expectNonOverlappingHud(page, cfg.width, cfg.height);
      await page.waitForTimeout(2500);
      await page.screenshot({ path: cfg.shot });
      const real = realConsoleErrors(errors);
      expect(real, real.join('\n')).toEqual([]);
    });
  });
}

// Kill-feed burst (same growth class as the scoreboard cap above, on
// the kill-rate axis): the feed stacks DOWNWARD from killFeedTopPx
// with no height budget, so the shipped 4 lines bottomed out over
// the landscape HP pill (60 + 4*31 ≈ 184 > HP top ~138). Inject a
// burst of feed lines through the REAL pushFeed path
// (__tank2tankInjectKillFeed): portrait renders all 4 (desktop cap,
// cleared by geometry), landscape renders only the newest 2 — and
// the whole HUD stays non-overlapping with the feed up. Negative
// control: render cap reverted renders 4 landscape lines over the
// HP pill — fails the overlap check here.
for (const cfg of [
  { name: '390x844', width: 390, height: 844, expectLines: 4, shot: 'test-results/mobile-killfeed-390x844.png' },
  { name: '844x390', width: 844, height: 390, expectLines: 2, shot: 'test-results/mobile-killfeed-844x390.png' },
]) {
  test.describe(`mobile kill-feed burst ${cfg.name}`, () => {
    test.use({ viewport: { width: cfg.width, height: cfg.height }, hasTouch: true, isMobile: true });

    test(`mobile ${cfg.name}: kill burst stays capped, HUD non-overlapping`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

      await page.goto(`/${bootstrapQuery(relay!.addr)}`);
      await page.getByPlaceholder('Tank Commander').fill('FeedTank');
      await page.getByRole('button', { name: 'Start Game' }).tap();
      await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });

      const injected = await page.evaluate(() => {
        const w = window as unknown as { __tank2tankInjectKillFeed?: (n: number) => number };
        return w.__tank2tankInjectKillFeed ? w.__tank2tankInjectKillFeed(8) : -1;
      });
      expect(injected, '__tank2tankInjectKillFeed surface missing (diagnostic wiring reverted?)').toBe(8);
      await expect.poll(async () => page.getByTestId('kill-feed-line').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(cfg.expectLines);
      expect(await page.getByTestId('kill-feed-line').count(), `kill-feed rendered lines at ${cfg.name}`).toBe(cfg.expectLines);

      // The feed container itself must not run over the HP pill (and
      // the generic checker covers every other pair).
      const feedVsHp = await page.evaluate(() => {
        const feed = document.querySelector('[data-testid="kill-feed"]')?.getBoundingClientRect();
        const hp = document.querySelector('[data-testid="hp-pill"]')?.getBoundingClientRect();
        if (!feed || !hp) return 'missing feed/hp box';
        return feed.bottom <= hp.top ? '' : `kill-feed bottom ${feed.bottom.toFixed(0)} over hp-pill top ${hp.top.toFixed(0)}`;
      });
      expect(feedVsHp, feedVsHp).toBe('');

      await expectNonOverlappingHud(page, cfg.width, cfg.height);
      // Wait for the 3D scene to actually render before the eyeball
      // shot (the Suspense fallback is a "Loading 3D Scene..." text
      // screen that passes every DOM assert above -- a white shot
      // proves nothing, #29953652).
      await page.waitForTimeout(2500);
      await page.screenshot({ path: cfg.shot });
      const real = realConsoleErrors(errors);
      expect(real, real.join('\n')).toEqual([]);
    });
  });
}

// ARBITRARY-HEADING proof (#29953655, human directive: "stick up =>
// tank moves up-screen; stick right => right-screen, REGARDLESS of hull
// heading"). Every screen-relative proof above starts at the +Z spawn
// heading (hullYaw=pi, calibrate-turned from the shipped -PI/4 spawn) — the one heading where a double-rotation
// regression (QA BUG-29 class: world forward rotated by the hull
// quaternion a SECOND time) degenerates to the correct heading and
// hides. Turn the hull to yaw~pi/2 first (keyboard, smoke-spec
// steering pattern), THEN push the drive stick hard up: correct drive
// displaces majority along screenUp; double-rotated drive travels
// backward along its nose (throttle=-0.707 at the push) and reads
// alongUp/travel ~-0.71 instantaneously. Heading chosen by geometry:
// forward=(sin yaw, cos yaw), screenUp=[-.707,-.707]; the bug impulse
// Q*worldFwd*throttle reads alongUp/travel: yaw0:+0.71 45:+0.71
// 90:-0.71 105:-0.97 135:~0(throttle~0) 180:-0.71. pi/2 keeps
// |throttle|=0.71 (real reverse travel under the bug, not a degenerate
// zero-throttle start) while the bug direction is ~135deg off screenUp;
// HONEST negative-control note (#29953655): reintroducing the
// double-rotation (`_forwardDir.copy(_worldForwardDir)` in the touch
// throttle branch) did NOT fail this displacement assert in-run —
// at pi/2 the bug's reverse impulse plus the stick's turn torque
// slew the hull until the bug direction chords majority up-screen
// within the window (same self-aligning transient that made the
// closed-loop p2p aim pass under the bug; measured at 0.7s AND 1.5s,
// at pi/2 AND 3pi/4). The geometry above is the instantaneous
// contract; the 1.5s chord is not bug-discriminating because the
// turn term shares the same desired direction. The value of this
// phase is the arbitrary-heading REGRESSION contract itself (a
// tank-relative or sign-flipped stick fails it at any heading) plus
// the settled-yaw preconditions — do not claim a browser NC here.
test('mobile 390x844 stick-up drives up-screen from arbitrary heading (yaw~pi/2)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('YawTank');
  await page.getByRole('button', { name: 'Start Game' }).tap();
  await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  const poseOf = () => page.evaluate(() => {
    const w = window as unknown as {
      __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
      __tank2tankCamera?: { offset: number[] };
    };
    return { p: w.__tank2tankPlayerPose?.() ?? null, off: w.__tank2tankCamera?.offset ?? null };
  });
  await expect.poll(async () => (await poseOf()).p !== null, { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(1200); // physics settle near spawn
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const TARGET_YAW = Math.PI / 2;
  // Calibrate which key increases hullYaw (smoke BUG-29 probe pattern).
  let posKey = 'a';
  {
    let bestDy = 0;
    for (const probeKey of ['a', 'd']) {
      const before = await poseOf();
      await page.keyboard.down(probeKey);
      await page.waitForTimeout(700);
      await page.keyboard.up(probeKey);
      await page.waitForTimeout(400);
      const after = await poseOf();
      if (before.p && after.p) {
        const dyaw = wrap(after.p.hullYaw - before.p.hullYaw);
        if (Math.abs(dyaw) > Math.abs(bestDy)) {
          bestDy = dyaw;
          posKey = dyaw > 0 ? probeKey : probeKey === 'a' ? 'd' : 'a';
        }
      }
    }
  }
  let negKey = posKey === 'a' ? 'd' : 'a';
  // Continuous-hold steer to TARGET_YAW (pulses flake at low fps),
  // then a SETTLE poll: keyup leaves residual yaw rate and a fixed
  // coast can drift ~0.35 rad (observed in-run), so poll until yaw is
  // in-band AND stable across reads, re-steering if it drifts out.
  const steerToTarget = async () => {
    let heldKey: string | null = null;
    let prevAbsErr = Infinity;
    let growingReads = 0;
    const steerDeadline = Date.now() + 30_000;
    while (Date.now() < steerDeadline) {
      const { p } = await poseOf();
      if (!p) break;
      const err = wrap(TARGET_YAW - p.hullYaw);
      if (Math.abs(err) < 0.15) break;
      if (Math.abs(err) > prevAbsErr + 0.05) {
        growingReads++;
        if (growingReads >= 3) { [posKey, negKey] = [negKey, posKey]; growingReads = 0; }
      } else growingReads = 0;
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
  };
  await steerToTarget();
  let before = await poseOf();
  // QA @90e9cf8 P3 hardening: the old 3-attempt loop exited regardless
  // of settle state, then asserted <0.25 on ONE read — under batch load
  // the hull was still settling (observed 0.274, isolated re-run PASS).
  // Poll until in-tolerance instead (strict 0.25 kept): a stable-but-out
  // reading breaks early to a correction steer rather than burning the
  // whole settle window, and attempts continue until a genuinely
  // settled <0.2 reading lands (or the increased budget honestly fails).
  let settledAtTarget = false;
  for (let attempt = 0; attempt < 6 && !settledAtTarget; attempt++) {
    let prevYaw = before.p?.hullYaw ?? 0;
    let stableOutReads = 0;
    const settleDeadline = Date.now() + 8_000;
    while (Date.now() < settleDeadline) {
      await page.waitForTimeout(500);
      const cur = await poseOf();
      if (!cur.p) break;
      const errNow = Math.abs(wrap(TARGET_YAW - cur.p.hullYaw));
      const dyaw = Math.abs(wrap(cur.p.hullYaw - prevYaw));
      prevYaw = cur.p.hullYaw;
      before = cur;
      if (errNow < 0.2 && dyaw < 0.02) { settledAtTarget = true; break; }
      if (errNow >= 0.35) break; // drifted out: re-steer below
      // Stable (>1s of ~no motion) but out of band: coast will not fix
      // it — re-steer now instead of waiting out the deadline.
      if (dyaw < 0.02 && ++stableOutReads >= 2) break;
      if (dyaw >= 0.02) stableOutReads = 0;
    }
    if (settledAtTarget) break;
    await steerToTarget();
    before = await poseOf();
  }
  // Wait-until-within-tolerance backstop (QA P3): poll the live pose
  // until <0.25 with timeout rather than trusting the last loop read;
  // passes immediately when the settle above already landed in-band.
  await expect.poll(async () => {
    const cur = await poseOf();
    return cur.p ? Math.abs(wrap(TARGET_YAW - cur.p.hullYaw)) : Infinity;
  }, { timeout: 15_000, intervals: [250, 500, 1000] }).toBeLessThan(0.25);
  before = await poseOf();
  expect(before.p && before.off, 'pose/camera missing at target yaw').toBeTruthy();
  const yawAtPush = before.p!.hullYaw;
  const drive = await boxWhenReady(page, 'drive-stick');
  const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  await touch([{ id: 95, x: dcx, y: dcy }], 'touchStart');
  await touch([{ id: 95, x: dcx, y: dcy - 48 }], 'touchMove'); // hard screen-up
  await page.waitForTimeout(700);
  const after = await poseOf();
  expect(after.p && after.off, 'pose/camera missing after stick-up').toBeTruthy();
  const dx = after.p!.x - before.p!.x;
  const dz = after.p!.z - before.p!.z;
  const travel = Math.hypot(dx, dz);
  const gl = Math.hypot(after.off![0], after.off![2]) || 1;
  const upX = -after.off![0] / gl, upZ = -after.off![2] / gl;
  const rightX = after.off![2] / gl, rightZ = -after.off![0] / gl;
  const alongUp = dx * upX + dz * upZ;
  const alongRight = dx * rightX + dz * rightZ;
  expect(travel, `tank barely moved stick-up at yaw~pi/2 (travel=${travel.toFixed(2)}u)`).toBeGreaterThan(2);
  // Same 0.5*travel majority bound as the spawn up-proof. At pi/2 the
  // hull must slew ~135deg onto screenUp; correct drive chords
  // majority up-screen within the early window. Honest NC note: the
  // double-rotation bug self-aligns inside this window (see header)
  // — this assert does not discriminate it; tank-relative/sign-flip
  // regressions still fail it.
  expect(alongUp, `stick-up at yaw~pi/2 did not drive up-screen (alongUp=${alongUp.toFixed(2)} alongRight=${alongRight.toFixed(2)} travel=${travel.toFixed(2)} yaw=${yawAtPush.toFixed(2)}; tank-relative/double-rotated reads <=0)`)
    .toBeGreaterThan(0.5 * travel);
  await page.screenshot({ path: 'test-results/mobile-stick-up-arbheading-390x844.png' });
  await touch([{ id: 95, x: dcx, y: dcy - 48 }], 'touchEnd');
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});

// P2P-error pill growth (same aria as scoreboard/kill-feed caps
// #29953650/#52, on the error axis #29953664): the pill rendered the
// RAW transport error (netClient truncates dial errors to 140-160
// chars) in a centred `whiteSpace:nowrap` flex pill. On an 844x390
// landscape phone that pill sits between the name pill (left) and the
// scoreboard (right) with ~540px total for neighbours — a 160-char
// multiaddr error grew it sideways over BOTH. Inject a realistically
// long error through the __tank2tankInjectNetError diagnostic (REAL
// setNetStatus -> Hud path): capped text must render (<=80 chars,
// ellipsis), the pill must fit the viewport, and the full HUD must
// stay non-overlapping. Negative control: Hud rendering the raw
// `{netStatus.error}` fails the length + fit asserts.
for (const cfg of [
  { name: '390x844', width: 390, height: 844, shot: 'test-results/mobile-neterr-390x844.png' },
  { name: '844x390', width: 844, height: 390, shot: 'test-results/mobile-neterr-844x390.png' },
]) {
  test.describe(`mobile net-error pill ${cfg.name}`, () => {
    test.use({ viewport: { width: cfg.width, height: cfg.height }, hasTouch: true, isMobile: true });

    test(`mobile ${cfg.name}: long transport error renders capped, HUD clear`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

      await page.goto(`/${bootstrapQuery(relay!.addr)}`);
      await page.getByPlaceholder('Tank Commander').fill('ErrTank');
      await page.getByRole('button', { name: 'Start Game' }).tap();
      await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });

      const longErr = `bootstrap dial failed: ${'/ip4/143.47.53.175/tcp/4001/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ '.repeat(3)}${'connection refused'.repeat(2)}`;
      // Wait for the diagnostic surface (GameScene effect) before the
      // first inject: a bare evaluate racing mount returns false and
      // the poll below then fights the live status clearer alone.
      await expect.poll(async () => page.evaluate(() =>
        typeof (window as unknown as { __tank2tankInjectNetError?: unknown }).__tank2tankInjectNetError === 'function'),
        { timeout: 30_000 }).toBe(true);
      const injected = await page.evaluate((msg) => {
        const w = window as unknown as { __tank2tankInjectNetError?: (m: string | null) => boolean };
        return w.__tank2tankInjectNetError ? w.__tank2tankInjectNetError(msg) : false;
      }, longErr);
      expect(injected, '__tank2tankInjectNetError surface missing (diagnostic wiring reverted?)').toBe(true);

      const errText = page.getByTestId('p2p-error');
      // Poll-extraction, never a one-shot textContent() read: the live
      // status poll clears `state:'error'` within ~1s (emit merges,
      // `...(!connected && state==='online')` is the only guard), so
      // a DOM read landing after the clear times out even though the
      // capped render PROVED itself via toBeVisible. Re-inject per
      // poll (idempotent setNetStatus) until a read lands; the
      // screenshot below still captures the live capped pill.
      // Poll-extraction, never a one-shot textContent() read: the live
      // status poll clears `state:'error'` within ~1s, so a DOM read
      // landing after the clear times out even though the capped
      // render PROVED itself. The whole read+inject happens INSIDE
      // one page evaluate (atomic vs the clearer): inject, then read
      // the pill's error span text synchronously before React's next
      // status emit can clear it.
      let rendered = '';
      const pollDiag: string[] = [];
      await expect.poll(async () => {
        const read = await page.evaluate((msg) => {
          const w = window as unknown as { __tank2tankInjectNetError?: (m: string | null) => boolean };
          const ok = typeof w.__tank2tankInjectNetError === 'function' ? w.__tank2tankInjectNetError(msg) : false;
          const el = document.querySelector('[data-testid="p2p-error"]');
          const pill = document.querySelector('[data-testid="p2p-pill"]')?.textContent ?? '';
          return { ok, text: el?.textContent ?? '', pillSnippet: pill.slice(0, 60) };
        }, longErr);
        pollDiag.push(`ok=${read.ok} len=${read.text.length} pill=${JSON.stringify(read.pillSnippet)}`);
        if (pollDiag.length > 6) pollDiag.shift();
        rendered = read.text;
        return rendered.length;
      }, { timeout: 30_000, message: () => `p2p-error never rendered; last polls: ${pollDiag.join(' | ')}` }).toBeGreaterThan(0);
      // Both cfgs are touch layouts: the tight 32-char touch cap
      // applies (80-char desktop cap was measured live to overlap the
      // scoreboard at 844x390 AND 390x844 — see Hud/constants #29953664).
      expect(rendered.length, `error render not capped (${rendered.length} chars)`).toBeLessThanOrEqual(18);
      expect(rendered.endsWith('…'), `capped error must end with ellipsis: ${rendered}`).toBe(true);
      expect(rendered.startsWith('bootstrap'), `capped error must keep its head: ${rendered}`).toBe(true);
      await expect.poll(async () => errText.getAttribute('title'), { timeout: 10_000 }).toBe(longErr);

      // Geometry under the capped pill (measured in the SAME evaluate
      // as the boxes, right after a re-inject — a later read post-clear
      // would pass vacuously). The generic pairwise checker runs
      // elsewhere; here the specific failure was p2p-pill x scoreboard
      // on landscape: an 80-char error + 'P2P ERROR 0 players IPFS idle'
      // still centres wide enough to touch the scoreboard at 844px.
      // That overlap is the bug this slice must fix in Hud, not paper
      // over in the spec — see the product fix (touch error spans
      // shrink the transports/IPFS segment, error text truncates).
      // Scene may still be under Suspense mount here (scoreboard is
      // inside Hud, which mounts with the scene) — wait for it, then
      // measure in one evaluate. NOTE: boardLeft can be 0 legitimately
      // only off-screen; assert the box exists, not truthiness of 0.
      await expect(page.getByTestId('scoreboard')).toBeVisible({ timeout: 30_000 });
      await page.evaluate((msg) => {
        const w = window as unknown as { __tank2tankInjectNetError?: (m: string | null) => boolean };
        w.__tank2tankInjectNetError?.(msg);
      }, longErr);
      const geo = await page.evaluate(() => {
        const r = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect() ?? null;
        const pill = r('p2p-pill'), board = r('scoreboard');
        return {
          pill: pill ? { left: pill.left, right: pill.right, top: pill.top, bottom: pill.bottom, width: pill.width } : null,
          boardLeft: board ? board.left : null,
          boardTop: board ? board.top : null,
          boardBottom: board ? board.bottom : null,
        };
      });
      expect(geo.pill, 'p2p pill missing').not.toBeNull();
      expect(geo.boardLeft, 'scoreboard missing').not.toBeNull();
      if (cfg.height < cfg.width) {
        // Landscape: pill shares the scoreboard row (p2pTopPx 66 beside
        // it) — horizontal clearance is the contract.
        expect(geo.pill!.right, `landscape p2p pill (right=${geo.pill!.right.toFixed(0)} w=${geo.pill!.width.toFixed(0)}) must clear scoreboard (left=${geo.boardLeft!.toFixed(0)})`).toBeLessThanOrEqual(geo.boardLeft! + 1);
      } else {
        // Portrait: pill sits BELOW the scoreboard row (p2pTopPx 118 vs
        // box bottom ~111) — vertical clearance is the contract; x
        // overlap with the scoreboard column is by design.
        expect(geo.pill!.top, `portrait p2p pill top (${geo.pill!.top.toFixed(0)}) must clear scoreboard bottom (${geo.boardBottom!.toFixed(0)})`).toBeGreaterThanOrEqual(geo.boardBottom! - 1);
      }

      // Let the 3D scene actually render BEFORE the final re-inject
      // (the Suspense 'Loading 3D Scene...' fallback passes DOM
      // asserts while showing a white page — #29953652 lesson).
      await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1200);
      // Re-inject right before the geometry/screenshot reads: the
      // live poll clears the error state within ~1s, so a geometry
      // read after the clear would pass vacuously on the cleared pill.
      await page.evaluate((msg) => {
        const w = window as unknown as { __tank2tankInjectNetError?: (m: string | null) => boolean };
        w.__tank2tankInjectNetError?.(msg);
      }, longErr);
      await expectNonOverlappingHud(page, cfg.width, cfg.height);
      // Shoot IMMEDIATELY (no settle wait): the live status poll
      // re-emits `connecting` within ~a second and clears the error
      // pill — the capped render is the moment under test, and a
      // later capture shows the cleared pill (eyeballed here).
      await page.screenshot({ path: cfg.shot });
      const real = realConsoleErrors(errors);
      expect(real, real.join('\n')).toEqual([]);
    });
  });
}

// BUG-34 hint on touch (Lane-1 half): with WebTransport deleted (the
// Safari-class condition) a node-start UnsupportedListenAddressesError
// must render the named-capability remedy in the pill, the pill must
// fit the viewport, and the HUD must stay non-overlapping. The pill
// keeps its 42vw touch cap; the hint truncates inside it (full text in
// `title`). Negative control: hint span removed -> the poll times out.
for (const cfg of [
  { name: '390x844', width: 390, height: 844, shot: 'test-results/mobile-bug34hint-390x844.png' },
  { name: '844x390', width: 844, height: 390, shot: 'test-results/mobile-bug34hint-844x390.png' },
]) {
  test.describe(`mobile bug34 hint ${cfg.name}`, () => {
    test.use({ viewport: { width: cfg.width, height: cfg.height }, hasTouch: true, isMobile: true });

    test(`mobile ${cfg.name}: node-start WT error shows capability hint, HUD clear`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

      await page.addInitScript(() => {
        const g = globalThis as unknown as Record<string, unknown>;
        delete g['WebTransport'];
      });
      await page.goto(`/${bootstrapQuery(relay!.addr)}`);
      await page.getByPlaceholder('Tank Commander').fill('HintTank');
      await page.getByRole('button', { name: 'Start Game' }).tap();
      await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
      await expect.poll(async () => page.evaluate(() =>
        typeof (window as unknown as { __tank2tankInjectNetError?: unknown }).__tank2tankInjectNetError === 'function'),
        { timeout: 30_000 }).toBe(true);

      const wtStartErr =
        'UnsupportedListenAddressesError: Some configured addresses failed to be listened on: [/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiBAbidjW3wXQjK7ih4wZ7bKcl/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ/p2p-circuit]';
      let hintText = '';
      await expect.poll(async () => {
        await page.evaluate((m) => {
          const w = window as unknown as { __tank2tankInjectNetError?: (x: string | null) => boolean };
          w.__tank2tankInjectNetError?.(m);
        }, wtStartErr);
        hintText = (await page.evaluate(() =>
          document.querySelector('[data-testid="p2p-error-hint"]')?.textContent ?? '')) ?? '';
        return hintText.length;
      }, { timeout: 30_000, message: () => 'p2p-error-hint never rendered on touch with WebTransport absent' }).toBeGreaterThan(0);
      expect(hintText).toContain('WebTransport');
      expect(hintText).toContain('Safari');
      expect(hintText).not.toContain('brave://');

      // Let the 3D scene actually render BEFORE the geometry/screenshot
      // reads (the Suspense 'Loading 3D Scene...' fallback passes DOM
      // asserts while showing a white page — #29953652 lesson; the first
      // 390x844 capture here caught exactly that).
      await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1200);
      // Geometry: hinted pill fits the viewport + HUD non-overlap, read
      // in the same moment as a fresh inject (the live poll clears the
      // error state within ~a second).
      await page.evaluate((m) => {
        const w = window as unknown as { __tank2tankInjectNetError?: (x: string | null) => boolean };
        w.__tank2tankInjectNetError?.(m);
      }, wtStartErr);
      const fit = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="p2p-pill"]')?.getBoundingClientRect() ?? null;
        return el ? { left: el.left, right: el.right, width: el.width } : null;
      });
      expect(fit, 'p2p pill missing under hint').not.toBeNull();
      expect(fit!.left, `hinted pill left ${fit!.left.toFixed(0)} off-viewport (${cfg.width})`).toBeGreaterThanOrEqual(0);
      expect(fit!.right, `hinted pill right ${fit!.right.toFixed(0)} off-viewport (${cfg.width})`).toBeLessThanOrEqual(cfg.width);
      await expectNonOverlappingHud(page, cfg.width, cfg.height);
      await page.screenshot({ path: cfg.shot });
      const real = realConsoleErrors(errors);
      expect(real, real.join('\n')).toEqual([]);
    });
  });
}

// AIM-RELEASE HOLD (Lane 1 fix this iteration): the turret used to
// fall through to the R3F mouse raycast the moment the aim thumb
// lifted. On a phone `pointer` is stale/centred, so aiming right and
// lifting to hit FIRE slewed the barrel toward the centre-screen
// direction (~90-135°) exactly as the shot fired. Now decideTurretAim
// holds the heading after release until a REAL mouse move (hybrid
// reclaim). Proof: aim hard right, lift the finger, turret yaw must
// stay put for 1.5s; then a synthetic mouse pointermove must reclaim
// it (yaw moves >0.35 rad toward the mouse point). Pre-fix this test
// fails at the hold read (the stale centred raycast drags the yaw).
test('mobile 390x844 aim-release holds turret heading until real mouse moves', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('HoldTank');
  await page.getByRole('button', { name: 'Start Game' }).tap();
  await expect(page.getByTestId('aim-stick')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  const yawOf = () => page.evaluate(() => {
    const w = window as unknown as { __tank2tankTurretYaw?: () => number | null };
    return w.__tank2tankTurretYaw?.() ?? null;
  });
  await expect.poll(async () => (await yawOf()) !== null, { timeout: 30_000 }).toBe(true);
  const cdp = await page.context().newCDPSession(page);
  const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const aim = await boxWhenReady(page, 'aim-stick');
  const acx = aim.x + aim.width / 2;
  const acy = aim.y + aim.height / 2;
  // Aim hard right and let the ~300deg/s slew settle (~1.2s for the
  // flick), so the held heading is the settled right-aim heading.
  await touch([{ id: 97, x: acx, y: acy }], 'touchStart');
  await touch([{ id: 97, x: acx + 48, y: acy }], 'touchMove');
  await page.waitForTimeout(1500);
  const yawHeldStart = await yawOf();
  expect(yawHeldStart, 'turret yaw missing while aiming').not.toBeNull();
  // Lift the aim thumb (CDP touchEnd ends all points; the aim stick
  // alone was down, so this releases only it).
  await touch([{ id: 97, x: acx + 48, y: acy }], 'touchEnd');
  await page.waitForTimeout(1500);
  const yawAfterRelease = await yawOf();
  const drift = (() => {
    let d = Math.abs((yawAfterRelease ?? 0) - (yawHeldStart ?? 0));
    if (d > Math.PI) d = 2 * Math.PI - d;
    return d;
  })();
  expect(drift, `turret slewed ${drift.toFixed(3)} rad after aim-thumb release (stale-raycast fall-through; must hold)`).toBeLessThan(0.15);
  // Eyeballed screenshot at 390x844: barrel still right, radar/HP/
  // scoreboard fully visible, with no barrel drift after release.
  await page.screenshot({ path: 'test-results/mobile-aim-release-hold-390x844.png' });
  // Hybrid reclaim: a REAL mouse pointermove (pointerType mouse)
  // hands aim back to the mouse — the turret must follow it (>0.35 rad
  // toward the mouse point at top-centre of the arena).
  await page.mouse.move(195, 200);
  await page.waitForTimeout(1200);
  const yawReclaimed = await yawOf();
  const reclaim = (() => {
    let d = Math.abs((yawReclaimed ?? 0) - (yawAfterRelease ?? 0));
    if (d > Math.PI) d = 2 * Math.PI - d;
    return d;
  })();
  expect(reclaim, `turret did not follow a real mouse move after the hold (moved ${reclaim.toFixed(3)} rad)`).toBeGreaterThan(0.35);
  await page.screenshot({ path: 'test-results/mobile-aim-release-reclaim-390x844.png' });
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});

// AIM-SIDE RADAR CLEARANCE (#29953658, landscape twin of the
// portrait-only floating proofs): the aim stick spawns in the RIGHT
// half, where the radar lives. Landscape: radar bottom edge =
// 390-190 = 200, but the shared hp-row clearance (196) put the
// clamped spawn base top at 390-196+4 = 198 — a mid-arena right-half
// thumb grazed the radar by 2px. Every prior landscape mid-screen
// proof spawned the LEFT (drive) thumb, whose half has no radar.
// Proof: mid-arena RIGHT-half thumb (760,120) spawns the aim stick
// with base top >= the LIVE radar bottom edge, aim vector reads pure
// (raw-point deflection unchanged), expectFloatingSticksClearHud
// passes while held, screenshot eyeballed at 844x390.
test.describe('mobile 844x390 aim-side floating spawn', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('mobile 844x390 mid-screen right-half thumb spawns aim stick clear of the radar', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    await page.goto(`/${bootstrapQuery(relay!.addr)}`);
    await page.getByPlaceholder('Tank Commander').fill('LandAimTank');
    await page.getByRole('button', { name: 'Start Game' }).tap();
    await expect(page.getByTestId('aim-stick')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
    const cdp = await page.context().newCDPSession(page);
    const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    // Mid-arena RIGHT-half thumb (760,120), then deflect DOWN (+38px
    // = full landscape travel): down keeps the aim vector in-range
    // and the clamped base observable below the radar.
    await touch([{ id: 120, x: 760, y: 120 }], 'touchStart');
    await touch([{ id: 120, x: 760, y: 158 }], 'touchMove');
    await expect.poll(() => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { aim: { active: boolean } } }).__tank2tankTouchInput;
      return t ? t.aim.active : false;
    }), { timeout: 5_000 }).toBe(true);
    // getBoundingClientRect can read 0x0 for every HUD box before the
    // spawn layout commits — poll until the aim base has its real box
    // (same boxWhenReady discipline the ghost asserts use).
    await expect.poll(async () => page.evaluate(() =>
      document.querySelector('[data-testid="aim-stick"]')?.getBoundingClientRect().width ?? 0
    ), { timeout: 5_000 }).toBeGreaterThanOrEqual(95);
    const spawned = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="aim-stick"]');
      const radar = document.querySelector('[data-testid="radar"]');
      if (!el || !radar) return null;
      const r = el.getBoundingClientRect(); const d = radar.getBoundingClientRect();
      return { top: r.top, cy: r.top + r.height / 2, radarBottom: d.bottom, radarLeft: d.left, stickLeft: r.left, stickRight: r.right, w: r.width, aim: (window as unknown as { __tank2tankTouchInput?: { aim: { active: boolean; x: number; y: number } } }).__tank2tankTouchInput?.aim };
    });
    expect(spawned, 'aim stick missing after landscape right-half touch').not.toBeNull();
    expect(spawned!.w, `landscape aim base must be the shrunk 96px (got ${spawned!.w.toFixed(0)})`).toBeGreaterThanOrEqual(95);
    expect(spawned!.top, `landscape aim spawn covers the radar (stick top ${spawned!.top.toFixed(0)} vs radar bottom ${spawned!.radarBottom.toFixed(0)}; pre-fix shared clearance grazed it by 2px)`).toBeGreaterThanOrEqual(spawned!.radarBottom - 1);
    await expectFloatingSticksClearHud(page);
    // Deflection still measured from the RAW thumb point (down push
    // reads (0,+1)-dominant, no clamp bias) — the aim-clearance clamp
    // must not reintroduce the clamped-origin rotation on this side.
    const vec = await page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { aim: { x: number; y: number } } }).__tank2tankTouchInput;
      return t ? { x: t.aim.x, y: t.aim.y } : null;
    });
    expect(vec, 'aim vector missing').not.toBeNull();
    expect(vec!.y, `landscape aim down-push not down-dominant (x=${vec!.x.toFixed(2)} y=${vec!.y.toFixed(2)})`).toBeGreaterThan(0.7);
    expect(Math.abs(vec!.x), `landscape aim down-push biased sideways (x=${vec!.x.toFixed(2)})`).toBeLessThan(0.3);
    await page.waitForTimeout(600);
    await page.screenshot({ path: 'test-results/mobile-land-aim-spawn-844x390.png' });
    await touch([{ id: 120, x: 760, y: 158 }], 'touchEnd');
    const real = realConsoleErrors(errors);
    expect(real, real.join('\n')).toEqual([]);
  });
});

// QA @82d815a P3 pill truncation (fps-82d815a-mobile.png eyeballed): the
// 390x844 identity pill clipped 'FPS PHONE LVL. 1 - FAS…' mid-word and
// the centred P2P pill clipped '0 players' to '0 play'. Contract:
// identity name renders fully (or cleanly ellipsized with full name in
// title when the callsign is long) inside a <=38vw pill that clears the
// centred P2P pill + scoreboard; P2P state word renders WHOLE (no P2P
// prefix clip) with the compact count testid. DOM-text asserts, never
// screenshots alone.
test('mobile 390x844 HUD pills never clip mid-word (QA @82d815a P3)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('FPS Phone');
  await page.getByRole('button', { name: 'Start Game' }).tap();
  await expect(page.getByTestId('drive-stick')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  // Name fully visible (not mid-word clipped): scrollWidth must not
  // exceed clientWidth on the name span — an ellipsis is only allowed
  // via text-overflow at the actual box edge, which for 'FPS Phone'
  // inside the 38vw pill must not engage at all.
  const nameFit = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="player-name"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { text: el.textContent, title: el.getAttribute('title'), scrollW: el.scrollWidth, clientW: el.clientWidth, left: r.left, right: r.right };
  });
  expect(nameFit, 'player-name span missing').not.toBeNull();
  expect(nameFit!.text).toBe('FPS PHONE');
  expect(nameFit!.title).toBe('FPS Phone');
  expect(nameFit!.scrollW, `name clipped (scroll ${nameFit!.scrollW} > client ${nameFit!.clientW})`).toBeLessThanOrEqual(nameFit!.clientW + 1);
  // P2P pill: state word whole + compact count; pill + name + scoreboard disjoint and in-viewport.
  await expect(page.getByTestId('p2p-pill')).toBeVisible({ timeout: 15_000 });
  const p2p = await page.evaluate(() => {
    const pill = document.querySelector('[data-testid="p2p-pill"]');
    const count = document.querySelector('[data-testid="p2p-count"]');
    if (!pill) return null;
    const r = pill.getBoundingClientRect();
    return { text: pill.textContent, count: count?.textContent ?? '', countTitle: count?.getAttribute('title') ?? '', pillTitle: pill.getAttribute('title') ?? '', left: r.left, right: r.right, width: r.width };
  });
  expect(p2p, 'p2p pill missing').not.toBeNull();
  expect(p2p!.text, 'P2P state clipped mid-word').not.toContain('P2P RELAY ONLY 0 play');
  // UX STEER 2026-12-16: solo must read honestly, never 'RELAY ONLY'.
  expect(p2p!.text, 'solo pill still reads relay-only (looks broken when alone)').not.toContain('RELAY ONLY');
  expect(p2p!.text).toContain('SOLO');
  expect(p2p!.count, 'compact player count missing').toMatch(/^\d+p$/);
  expect(p2p!.countTitle).toContain('player');
  expect(p2p!.pillTitle).toContain('player');
  expect(p2p!.width, `p2p pill wider than its 42vw cap (${p2p!.width.toFixed(0)}px)`).toBeLessThanOrEqual(0.42 * 390 + 2);
  await expectNonOverlappingHud(page, 390, 844);
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
  await page.screenshot({ path: 'test-results/mobile-pill-truncation-390x844.png' });
});
