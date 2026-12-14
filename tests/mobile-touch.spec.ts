import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';

// Mobile playability (human directive 2026-12-14): 390x844 touch viewport
// must show the twin thumbsticks + FIRE, drive + aim + fire with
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

async function expectNonOverlappingHud(page: Page, width: number, height: number) {
  // Every visible HUD/stick box inside the viewport and pairwise disjoint
  // (scoreboard + hp-pill + hint included — the landscape radar used to
  // slide under the scoreboard in the 390px-tall frame).
  const overlap = await page.evaluate(() => {
    const ids = ['drive-stick', 'aim-stick', 'fire-button', 'radar', 'p2p-pill', 'scoreboard', 'hp-pill', 'controls-hint-pill'];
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
  await expect(page.getByTestId('fire-button')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 }); // mounts after <Suspense> under SwiftShader — generous like smoke
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });

  await expectNonOverlappingHud(page, 390, 844);

  // Portrait camera pull-back (#29953605): at 390x844 the fixed landscape
  // offset's horizontal span collapses to ~10u (<2 maze cells) — probe
  // showed ±6u lateral world points landed OFF-SCREEN. The rig must pull
  // back along the same 45° ray until the live offset's horizontal span
  // covers ≥24u, and world points 10u either side of the player along the
  // camera-right ground axis must project INSIDE the viewport (with the
  // mouse parked at centre so pan=0). Negative control: reverting the
  // pull-back keeps scale 1 and these points land off-screen → FAIL.
  await page.evaluate(() => { const w = window as unknown as { __tank2tankCamera?: unknown }; delete w.__tank2tankCamera; });
  await page.mouse.move(195, 422); // centre: pan ~0
  await expect.poll(async () => page.evaluate(() => {
    const w = window as unknown as { __tank2tankCamera?: { pullback?: number } };
    return w.__tank2tankCamera?.pullback ?? 0;
  }), { timeout: 30_000 }).toBeGreaterThan(2);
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
  expect(framing.aspect, 'camera aspect diag mismatched viewport').toBeCloseTo(390 / 844, 2);
  for (const p of framing.pts) {
    expect(p.x, `world point ${p.s}u lateral projected off-screen (x=${p.x.toFixed(0)})`).toBeGreaterThan(0);
    expect(p.x, `world point ${p.s}u lateral projected off-screen (x=${p.x.toFixed(0)})`).toBeLessThan(390);
    expect(p.y, `world point ${p.s}u lateral projected off-screen (y=${p.y.toFixed(0)})`).toBeGreaterThan(0);
    expect(p.y, `world point ${p.s}u lateral projected off-screen (y=${p.y.toFixed(0)})`).toBeLessThan(844);
  }
  expect(Math.abs(framing.pts[1].x - framing.pts[0].x)).toBeGreaterThan(200); // ≥24u span covers ≥half the viewport width

  const drive = await boxWhenReady(page, 'drive-stick'); const aim = await boxWhenReady(page, 'aim-stick'); const fireBtn = await boxWhenReady(page, 'fire-button');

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
  // points — left thumb holds drive-stick UP (forward), right thumb
  // holds aim-stick pushed fully UP (aim + push-to-fire zone), and the
  // FIRE button is tapped with... a tap uses touchscreen.tap; the
  // stick push-to-fire is the asserted shot path (FIRE asserts visibility
  // + pointer works via the same synthesis if the shell lands early).
  const cdp = await page.context().newCDPSession(page);
  const touch = (pts: { id: number; x: number; y: number }[], type: string) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const dcx = drive!.x + drive!.width / 2, dcy = drive!.y + drive!.height / 2;
  const acx = aim!.x + aim!.width / 2, acy = aim!.y + aim!.height / 2;
  // forward push (screen-up from drive centre) + aim push hard up-right rim
  await touch([{ id: 1, x: dcx, y: dcy }, { id: 2, x: acx, y: acy }], 'touchStart');
  await touch([{ id: 1, x: dcx, y: dcy - 48 }, { id: 2, x: acx + 34, y: acy - 34 }], 'touchMove');
  await page.waitForTimeout(2500);
  const firedBySticks = await page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true);
  // QA @4157c6b caveat split: the paths are asserted ISOLATED, never
  // `sticks || button` — the aim-stick push alone must have fired.
  expect(firedBySticks, 'aim-stick push-to-fire did not fire a shell').toBe(true);
  // Isolated FIRE-button path: release both thumbs, wait out cooldown
  // (0.38s) + shell life (2.2s) so no in-flight shell can trip the spy,
  // reset it, then hold FIRE alone via CDP touch.
  await touch([{ id: 1, x: dcx, y: dcy - 48 }, { id: 2, x: acx + 34, y: acy - 34 }], 'touchEnd');
  await page.waitForTimeout(3000);
  await page.evaluate(() => { (window as unknown as { __shellSeen: boolean }).__shellSeen = false; });
  const fcx = fireBtn!.x + fireBtn!.width / 2, fcy = fireBtn!.y + fireBtn!.height / 2;
  await touch([{ id: 3, x: fcx, y: fcy }], 'touchStart');
  await page.waitForTimeout(900);
  await touch([{ id: 3, x: fcx, y: fcy }], 'touchEnd');
  await expect.poll(
    () => page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true),
    { timeout: 10_000 },
  ).toBe(true);

  // Two-finger FIRE hold (QA @4157c6b LOW: the button tracked a single
  // boolean, pointerId-less — ANY finger's release stopped firing).
  // Finger A holds FIRE; finger B taps FIRE and lifts off; firing must
  // continue from A alone (new shell after B's release). Note CDP
  // `touchEnd` ends ALL points in that dispatch, so B's release is a
  // touchMove listing only A (B gone from the active set), then A ends.
  await page.waitForTimeout(3000); // drain in-flight shell + cooldown
  await page.evaluate(() => { (window as unknown as { __shellSeen: boolean }).__shellSeen = false; });
  await touch([{ id: 10, x: fcx, y: fcy }], 'touchStart');
  await touch([{ id: 10, x: fcx, y: fcy }, { id: 11, x: fcx + 12, y: fcy }], 'touchStart');
  await page.waitForTimeout(500);
  await touch([{ id: 10, x: fcx, y: fcy }], 'touchMove'); // B lifted, A still down
  await expect.poll(
    () => page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true),
    { timeout: 10_000 },
  ).toBe(true);
  await touch([{ id: 10, x: fcx, y: fcy }], 'touchEnd');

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
  const afterBlur = await readRigEarly();
  expect(afterBlur, 'sun rig missing after touch-blur phase').not.toBeNull();
  const blurTravel = Math.hypot(afterBlur![0] - beforeBlur![0], afterBlur![2] - beforeBlur![2]);
  expect(blurTravel, `tank kept driving after lost-focus touch (travel=${blurTravel.toFixed(1)}u)`).toBeLessThan(6);
  await touch([{ id: 20, x: dcx, y: dcy - 48 }], 'touchEnd'); // physical lift after the fact; stick already released

  // Lost-pointer-capture fail-safe: capture dropped with NO pointerup
  // (browser gesture interrupt / element disabled mid-hold) must
  // release too — the same latch shape as blur, via the one event
  // that always follows a capture drop. Hold drive+FIRE, fire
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
      if (testId === 'drive-stick' || testId === 'fire-button')
        w.__tank2tankProbePointerIds!.push({ testId, pointerId: (e as PointerEvent).pointerId });
    }, true);
  });
  await touch([{ id: 30, x: dcx, y: dcy }, { id: 31, x: fcx, y: fcy }], 'touchStart');
  await touch([{ id: 30, x: dcx, y: dcy - 48 }, { id: 31, x: fcx, y: fcy }], 'touchMove');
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
  const fireId = probeIds.find((p) => p.testId === 'fire-button')?.pointerId;
  expect(typeof driveId, 'probe must record the drive-stick pointerdown').toBe('number');
  expect(typeof fireId, 'probe must record the FIRE pointerdown').toBe('number');
  await page.evaluate((pairs) => {
    for (const [testId, pointerId] of pairs) {
      const el = document.querySelector(`[data-testid="${testId}"]`);
      if (el) el.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId, bubbles: true, cancelable: true }));
    }
  }, [['drive-stick', driveId!], ['fire-button', fireId!]] as [string, number][]);
  await expect.poll(
    () => page.evaluate(() => {
      const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
      return t ? (t.drive.active === false && t.firing === false) : false;
    }),
    { timeout: 5_000 },
  ).toBe(true);
  await touch([{ id: 30, x: dcx, y: dcy - 48 }, { id: 31, x: fcx, y: fcy }], 'touchEnd');

  // pagehide fail-safe (#29953595): a bfcache freeze/discarding browser
  // fires pagehide as the LAST event — blur/visibility-hidden do not
  // reliably precede it, and the JS heap (pointer owners + singleton)
  // survives the freeze. Hold drive+FIRE, dispatch pagehide with NO
  // touchEnd/blur/visibilitychange, and the singleton must read
  // released (or it resurrects as phantom drive/fire on restore).
  await page.waitForTimeout(3000); // drain shells/cooldown first
  await touch([{ id: 40, x: dcx, y: dcy }, { id: 41, x: fcx, y: fcy }], 'touchStart');
  await touch([{ id: 40, x: dcx, y: dcy - 48 }, { id: 41, x: fcx, y: fcy }], 'touchMove');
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
  await touch([{ id: 40, x: dcx, y: dcy - 48 }, { id: 41, x: fcx, y: fcy }], 'touchEnd');

  // bfcache-restore fail-safe (#29953600): pageshow is the mirror of
  // pagehide. A shell that drops pagehide into the freezer still
  // restores the frozen heap on pageshow, so a stick/FIRE held at
  // freeze time must not resurrect. Hold drive+FIRE, dispatch ONLY
  // pageshow (fresh activation, no blur/visibilitychange/pagehide),
  // and the singleton must read released — the stick owners are
  // dropped too, so a subsequent move of the still-down finger must
  // not re-acquire (same posture as the rotate phase).
  await page.waitForTimeout(3000); // drain shells/cooldown first
  await touch([{ id: 50, x: dcx, y: dcy }, { id: 51, x: fcx, y: fcy }], 'touchStart');
  await touch([{ id: 50, x: dcx, y: dcy - 48 }, { id: 51, x: fcx, y: fcy }], 'touchMove');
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
  await touch([{ id: 50, x: dcx, y: dcy - 48 }, { id: 51, x: fcx, y: fcy }], 'touchMove');
  await page.waitForTimeout(400);
  const stillReleasedAfterPageshowMove = await page.evaluate(() => {
    const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
    return t ? (t.drive.active === false && t.firing === false) : false;
  });
  expect(stillReleasedAfterPageshowMove, 'still-down finger re-acquired a stick after bfcache restore (pageshow)').toBe(true);
  await touch([{ id: 50, x: dcx, y: dcy - 48 }, { id: 51, x: fcx, y: fcy }], 'touchEnd');

  // Hybrid-device mouse fire (Lane 1 #29953603): touchLayout is on
  // (maxTouchPoints>0), so the old `!touchLayout` gate on the window
  // mousedown silenced a real mouse click entirely — a touchscreen-
  // laptop / tablet-with-mouse player held the mouse in one hand and
  // could not fire with it. Fire is now pointerType-filtered ('mouse')
  // instead. A real CDP mouse press at arena centre (away from every
  // stick/FIRE control) must produce a shell on this touch layout.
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
  const real = errors.filter((e) => !/WebGL|GT-|GPU|TypeError:.*import|favicon/i.test(e));
  expect(real, real.join('\n')).toEqual([]);
});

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
  await expect.poll(async () => {
    const r = await page.getByTestId('radar').boundingBox();
    return r ? Math.round(r.width) : -1;
  }, { timeout: 15_000 }).toBeLessThan(Math.round(portraitRadar!.width));
  await expectNonOverlappingHud(page, 844, 390);
  const radar = await boxWhenReady(page, 'radar');
  const scoreboard = await boxWhenReady(page, 'scoreboard');
  expect(radar.y, 'radar must clear the scoreboard after live rotate').toBeGreaterThanOrEqual(scoreboard.y + scoreboard.height);
  await expect(page.getByTestId('drive-stick')).toBeVisible();
  await expect(page.getByTestId('fire-button')).toBeVisible();

  // Rotate-with-thumbs-down fail-safe (#29953598, sixth leg of
  // #29953591-95): hold drive+FIRE in LANDSCAPE, rotate back to
  // PORTRAIT mid-hold (no touchEnd — fingers physically still down,
  // as on a real rotate). The layout-signature flip remounts
  // TouchControls (key=signature), so the singleton must read
  // released even though no pointerup/cancel ever fires; without the
  // remount the old stick owner/id set survives and the finger's next
  // move re-latches phantom drive/fire.
  const land = await boxWhenReady(page, 'drive-stick');
  const landFire = await boxWhenReady(page, 'fire-button');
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
  await touch2([{ id: 50, x: pcx, y: pcy - 48 }, { id: 51, x: lfcx, y: lfcy }], 'touchMove');
  await page.waitForTimeout(800);
  const stillReleased = await page.evaluate(() => {
    const t = (window as unknown as { __tank2tankTouchInput?: { drive: { active: boolean }; firing: boolean } }).__tank2tankTouchInput;
    return t ? (t.drive.active === false && t.firing === false) : false;
  });
  expect(stillReleased, 'still-down finger re-acquired a stick after rotate flip').toBe(true);
  await touch2([{ id: 50, x: pcx, y: pcy - 48 }, { id: 51, x: lfcx, y: lfcy }], 'touchEnd');
  await page.screenshot({ path: 'test-results/mobile-rotated-844x390.png' });
  const real = errors.filter((e) => !/WebGL|GT-|GPU|TypeError:.*import|favicon/i.test(e));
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
    await expect(page.getByTestId('fire-button')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });

    // Short-landscape geometry: shrunk sticks, radar tucked under the
    // scoreboard, HP/hint row above FIRE — nothing overlaps (incl. the
    // scoreboard the portrait lift used to slide the radar under).
    await expectNonOverlappingHud(page, 844, 390);
    const radar = await boxWhenReady(page, 'radar');
    const scoreboard = await boxWhenReady(page, 'scoreboard');
    expect(radar.y, 'radar must clear the scoreboard in landscape').toBeGreaterThanOrEqual(scoreboard.y + scoreboard.height);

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
    await page.waitForTimeout(2500);
    const firedBySticks = await page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true);
    // QA @4157c6b caveat split: asserted ISOLATED, never `sticks || button`.
    expect(firedBySticks, 'aim-stick push-to-fire did not fire a shell').toBe(true);
    // Isolated FIRE-button path: release both thumbs, wait out cooldown
    // (0.38s) + shell life (2.2s), reset the spy, hold FIRE alone.
    await touch([{ id: 1, x: dcx, y: dcy - push }, { id: 2, x: acx + push * 0.7, y: acy - push * 0.7 }], 'touchEnd');
    await page.waitForTimeout(3000);
    await page.evaluate(() => { (window as unknown as { __shellSeen: boolean }).__shellSeen = false; });
    const fireBtn = await boxWhenReady(page, 'fire-button');
    const fcx = fireBtn!.x + fireBtn!.width / 2, fcy = fireBtn!.y + fireBtn!.height / 2;
    await touch([{ id: 3, x: fcx, y: fcy }], 'touchStart');
    await page.waitForTimeout(900);
    await touch([{ id: 3, x: fcx, y: fcy }], 'touchEnd');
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
    const real = errors.filter((e) => !/WebGL|GT-|GPU|TypeError:.*import|favicon/i.test(e));
    expect(real, real.join('\n')).toEqual([]);
  });
});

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
      const r = await box.boundingBox();
      expect(r, 'home box must have a box').not.toBeNull();
      expect(r!.x, 'home box off left edge').toBeGreaterThanOrEqual(-1);
      expect(r!.y, 'home box off top edge (title clipped)').toBeGreaterThanOrEqual(-1);
      expect(r!.x + r!.width, 'home box off right edge').toBeLessThanOrEqual(w + 1);
      expect(r!.y + r!.height, 'home box off bottom edge (hint clipped)').toBeLessThanOrEqual(h + 1);
      // title + input + Start Game all actually visible, not just in the page flow
      await expect(page.getByRole('heading', { name: 'Tank2Tank' })).toBeVisible();
      await expect(page.getByPlaceholder('Tank Commander')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Start Game' })).toBeVisible();
      await expect(page.getByTestId('controls-hint')).toBeVisible();
    };
    await assertFits(844, 390);
    const landH = (await box.boundingBox())!.height;
    // Rotate on the entry screen: box must rescale back up (taller in
    // portrait, still fully on-screen) instead of keeping the compact
    // landscape scale.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
    await expect.poll(async () => Math.round((await box.boundingBox())?.height ?? -1), { timeout: 15_000 }).toBeGreaterThan(Math.round(landH));
    await assertFits(390, 844);
    await page.screenshot({ path: 'test-results/mobile-home-390x844.png' });
    const real = errors.filter((e) => !/WebGL|GT-|GPU|TypeError:.*import|favicon/i.test(e));
    expect(real, real.join('\n')).toEqual([]);
  });
});
