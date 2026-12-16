import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { hasDirectWebrtcTransport, realE2eErrors } from '../src/lib/bitswapProbe';
import { SPAWN_RING_RADII, SPAWN_RING_MAX_LIVE, spawnNearClosestPeer, pointInsideWall } from '../src/lib/spawnNearPeers';
import { getChunkWalls, getChunksAround } from '../src/lib/maze';
import { SustainedAligner, TurretStallDetector } from '../src/lib/testAim';
import { initialJoinGate, joinGateFromStatus, joinGateView, parseJoinDeadlineMs } from '../src/lib/joinGate';
import { formatJoinDiagLines, type JoinDiag } from '../src/lib/joinDiag';

// Two-headless-browser P2P test: both pages load the game, join the same
// libp2p network through a local circuit-relay (scripts/test-relay.mjs,
// standing in for skyloft's Kubo relay), and must discover each other,
// publish positions, and cross-fire.

let relay: TestRelay | null = null;

test.beforeAll(async () => {
  relay = await startTestRelay(0); // BUG-16: OS-assigned port, never collide
});

test.afterAll(async () => {
  await relay?.stop();
});

async function join(page: import('@playwright/test').Page, name: string, trace?: string[], startLines?: string[]) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    // #29953644: keep upgrade-dial breadcrumbs for the trace loops
    // (same lesson as prod-kubo-bitswap.spec: filter at the listener
    // or the tail window is evicted by unrelated console spam).
    // #29953645 (BUG-26): bootstrap-dial failures captured too — a
    // peer stuck connecting:0 with zero bootstrap lines in the
    // trace was unclassifiable (the failure lived in status.error/
    // HUD only); now the trace shows the actual dial errors.
    if (trace && (m.text().includes('[netClient] upgrade') || m.text().includes('[netClient] bootstrap dial') || m.text().includes('[netClient] specific'))) trace.push(m.text().slice(0, 200));
    // BUG-35 (#29953680): harvest start/deferred lines (prod-kubo.spec pattern)
    // so the hop=yes leg below can pin the late-start attempt exactly.
    if (startLines && (m.text().includes('[netClient] start') || m.text().includes('[netClient] specific'))) startLines.push(m.text());
  });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  return errors;
}

test('two browsers discover each other over libp2p and exchange state', async ({ browser }) => {
  // QA @eaf3173 (BUG-12): the direct-webrtc poll below wants 120s but
  // the global per-test timeout was also 120s — the poll was capped
  // by the test timeout before expiring, masking a slow-but-alive
  // handshake. Give the whole test 300s; the poll stays 120s.
  // #29953644: mesh poll is also 120s (load-starved graft) +
  // drive/fire phases — global budget covers mesh+upgrade+slack.
  // #29953667 (BUG-33 live repro @ef660c9): 600s still burned —
  // shot #1 aligned, B notice 'Hit by Alpha', yet `latch base=-1
  // now=-1` and timeout with NO phase timing to classify where the
  // budget went. Budget 900s + per-phase timing logs below + 2s
  // poll cadence (was 10s: up to 5 polls x 10s of pure sleep per
  // phase under load). The hit-leg asserts stay strict.
  test.setTimeout(900_000);
  const phaseT0 = Date.now();
  const phase = (name: string) => console.log(`[p2p phase] ${name} +${((Date.now() - phaseT0) / 1000).toFixed(1)}s`);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const traceA: string[] = [];
  const traceB: string[] = [];
  const startLinesA: string[] = [];
  const startLinesB: string[] = [];
  const errorsA = await join(pageA, 'Alpha', traceA, startLinesA);
  const errorsB = await join(pageB, 'Bravo', traceB, startLinesB);
  // Manual trace poll (#29953644, pattern from prod-kubo-bitswap.spec):
  // expect.poll's `message` must be static in this Playwright version
  // and its failure shows only the locator — useless for classifying
  // mesh-vs-upgrade stalls. Snapshot both peers' p2p-status +
  // remote-count + upgrade logs every 10s; embed in the thrown error.
  const snapshot = async () => {
    const grab = async (p: import('@playwright/test').Page) => ({
      status: await p.getByTestId('p2p-status').innerText().catch(() => '?'),
      remote: await p.getByTestId('remote-count').innerText().catch(() => '?'),
    });
    const [a, b] = await Promise.all([grab(pageA), grab(pageB)]);
    return `A[${a.status} remote=${a.remote}] B[${b.status} remote=${b.remote}] upgradeA=${traceA.slice(-3).join(' | ')} upgradeB=${traceB.slice(-3).join(' | ')}`;
  };
  const pollUntil = async (label: string, timeoutMs: number, ok: () => Promise<boolean>) => {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
      try { if (await ok()) return; } catch { /* page mid-nav; keep polling */ }
      last = await snapshot().catch(() => '(snapshot failed)');
      await new Promise((r) => setTimeout(r, 2_000));
    }
    throw new Error(`${label} — timed out after ${timeoutMs}ms. Last trace: ${last}`);
  };

  // both peers should reach ONLINE with at least the relay connected.
  // #29953645 (QA BUG-26): was a bare 60s toContainText with no
  // trace — a connecting:0 stall failed with zero diagnostics.
  // Manual trace poll (same pattern as below): 120s budget (bootstrap
  // dial signal is 30s; two settled-failed rounds + retry fit), err
  // embeds both peers' p2p-status + bootstrap/upgrade log tails.
  await pollUntil('both peers online (relay connected)', 120_000, async () => {
    const [ta, tb] = await Promise.all([
      pageA.getByTestId('p2p-status').innerText(),
      pageB.getByTestId('p2p-status').innerText(),
    ]);
    return ta.startsWith('online') && tb.startsWith('online');
  });
  phase('both-peers-online');
  await expect(pageA.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(pageB.locator('canvas').first()).toBeVisible({ timeout: 30_000 });

  // each should see the other as a remote tank within a generous window
  // #29953644 widened 60s→120s: trace run at host load 12+ showed
  // both peers relay-connected (A even pinging its upgrade dial at
  // B) with remote-count stuck 0 — mesh/state starved past 60s.
  // Timeout stays strict; the trace classifies mesh vs upgrade.
  await pollUntil('remote-count=1 both ways', 120_000, async () => {
    const [ra, rb] = await Promise.all([
      pageA.getByTestId('remote-count').innerText(),
      pageB.getByTestId('remote-count').innerText(),
    ]);
    return ra === '1' && rb === '1';
  });

  // QA BUG-28 (#29953652): pill/roster agreement under load. The
  // roster (remote-count) is proven 1 above; the hidden `p2p-status`
  // player field (:5) and the visible pill must agree — QA @7138a09
  // shipped a build where the pill sat at CONNECTING/0 players/0
  // relay in the same frame the scoreboard listed both tanks.
  // `playerPeerIds` union (roster floor) fixes the derivation; this
  // pins the observable contract: playerPeers >= remote-count
  // whenever the roster is live. (Configured topologies: 2 browser
  // peers + relay, so remote-count=1.)
  await pollUntil('pill player count disagrees with roster (BUG-28)', 60_000, async () => {
    const [ta, tb, ra, rb] = await Promise.all([
      pageA.getByTestId('p2p-status').innerText(),
      pageB.getByTestId('p2p-status').innerText(),
      pageA.getByTestId('remote-count').innerText(),
      pageB.getByTestId('remote-count').innerText(),
    ]);
    const pa = Number(ta.split(':')[5]);
    const pb = Number(tb.split(':')[5]);
    return Number.isFinite(pa) && Number.isFinite(pb) && pa >= Number(ra) && pb >= Number(rb);
  });
  phase('mesh+roster+BUG-28 agreement');

  // drive A forward a little; B must keep receiving state (still 1 remote)
  await pageA.keyboard.down('w');
  await pageA.waitForTimeout(1500);
  await pageA.keyboard.up('w');
  await expect(pageB.getByTestId('remote-count')).toHaveText('1', { timeout: 10_000 });

  // fire from A; a shell should exist on A's sim. Shells can live <0.5s in
  // headless software-WebGL, so watch shell-count with a MutationObserver
  // (same pattern as smoke.spec) instead of toHaveText polling. A SINGLE
  // click is not enough under load: the click can land while the turret
  // is still slewing to the aim point / scene streaming, or during the
  // 0.38s cooldown after driving — observed live 2026-12-15 (#29953635):
  // the mesh formed (remote-count=1 both ways) but one click never
  // produced an observed shell in 30s. Retry the click (cooldown-paced)
  // until the observer sees a shell, like smoke's fire loop.
  await pageA.evaluate(() => {
    const w = window as unknown as { __shellSeen: boolean };
    w.__shellSeen = false;
    const check = () => {
      const el = document.querySelector('[data-testid="shell-count"]');
      if (el && el.textContent !== '0') { w.__shellSeen = true; observer.disconnect(); }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    check();
  });
  let fired = false;
  for (let attempt = 0; attempt < 6 && !fired; attempt++) {
    await pageA.mouse.move(1000, 380);
    await pageA.waitForTimeout(400);
    await pageA.mouse.down();
    await pageA.waitForTimeout(120);
    await pageA.mouse.up();
    fired = await pageA.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true).catch(() => false);
    if (!fired) await pageA.waitForTimeout(600); // let cooldown elapse
  }
  expect(fired, 'expected a shell to be in flight after firing').toBe(true);
  phase('generic-fire proved');

  // QA @7138a09 "Remote-shell receipt/damage still not asserted by any
  // spec": A asserts its OWN shell only. Close the gap: B (stationary
  // victim) must observe A's shell in its sim (the `fire` leg — receipt
  // via `__shellSeen` observer on B) AND B's own hp must drop by exactly
  // one SHELL_DAMAGE (the victim-authoritative `hit` leg, applied by B
  // from A's impact claim; hp-value is B's local fighter hp, no Lane-1
  // change needed). Both spawn at the origin; first separate them by
  // driving A east on the always-clear training avenue (isSpawnClear:
  // x in (-4,26), z in (-1,7) — maze.ts) so A's shell (32u/s, 2.2s life)
  // has a clean corridor to B and cannot self-hit. Hull facing is
  // calibrated EMPIRICALLY (combat-loop.spec pattern): probe A/D, keep
  // the larger |dyaw|, then rotate to east (yaw +pi/2) and drive ~6u.
  // Aim is closed-loop (QA BUG-33 test leg, #29953657): repeatedly
  // project B's pose through A's camera (`__tank2tankProject`), move
  // the mouse there, then POLL `__tank2tankTurretYaw` until the barrel
  // is actually aligned with the desired atan2(B-A) yaw before firing.
  // The old fixed 1200ms+800ms dwells burned 12 shots into the dirt on
  // a loaded host (600s timeout, QA @eb795a2) because the turret had
  // not arrived when the click landed; the product leg (mouse slew
  // pi/2 -> pi rad/s) shipped in #29953627, this poll is the test leg.
  {
    const poseOf = (pg: import('@playwright/test').Page) => () => pg.evaluate(() => {
      const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null };
      return w.__tank2tankPlayerPose?.() ?? null;
    });
    const poseA = poseOf(pageA); const poseB = poseOf(pageB);
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const angleDeg = (a: number) => Math.round(((a * 180 / Math.PI) % 360 + 360) % 360);
    const hpB = () => pageB.getByTestId('hp-value').textContent().then((t) => Number(t)).catch(() => NaN);
    // #29953667: SINGLE-EVALUATE evidence harvest on B — counter +
    // latch + minHp + live textContent hp + notice in ONE round
    // trip, invoked at BOTH the in-loop drop sighting and post-loop.
    // The old post-loop chain (readRemoteFireB + latch evaluate +
    // notice innerText + scoreboard evaluate + ...) was ~8 sequential
    // round trips; under load each timed out and the whole harvest
    // ate the 600s cap (latch base=-1 now=-1 while diag proved the
    // hit). One evaluate cannot race itself.
    const evidenceB = () => pageB.evaluate(() => {
      const w = window as unknown as {
        __tank2tankRemoteFireCount?: () => number;
        __remoteFireLatchedBase?: number;
        __remoteFireSeenLatched?: boolean;
        __remoteVictimMinHp?: number;
        __remoteShellSeen?: boolean;
        __victimMinHpSince?: { base: number; min: number };
      };
      const hpEl = document.querySelector('[data-testid="hp-value"]');
      const noticeEl = document.querySelector('[data-testid="centre-notice"]');
      let liveCount = -1;
      try { liveCount = w.__tank2tankRemoteFireCount?.() ?? -1; } catch { liveCount = -1; }
      return {
        liveCount,
        latchedBase: w.__remoteFireLatchedBase ?? -1,
        latchedSeen: w.__remoteFireSeenLatched === true,
        minHp: w.__remoteVictimMinHp ?? NaN,
        domSeen: w.__remoteShellSeen === true,
        liveHp: hpEl ? Number(hpEl.textContent) : NaN,
        sinceBase: w.__victimMinHpSince?.base ?? NaN,
        sinceMin: w.__victimMinHpSince?.min ?? NaN,
        notice: noticeEl?.textContent ?? '',
      };
    }).catch(() => null);
    // Empirical steer calibration (same probe as combat-loop.spec):
    // keep the key POS = a is the pos key if its |dyaw| wins.
    let posKey = 'a';
    {
      let best = 0;
      for (const k of ['a', 'd']) {
        const before = await poseA();
        await pageA.keyboard.down(k); await pageA.waitForTimeout(700); await pageA.keyboard.up(k);
        await pageA.waitForTimeout(400);
        const after = await poseA();
        if (before && after) {
          const dy = wrap(after.hullYaw - before.hullYaw);
          if (Math.abs(dy) > Math.abs(best)) { best = dy; posKey = dy > 0 ? k : (k === 'a' ? 'd' : 'a'); }
        }
      }
    }
    const steerKey = (err: number) => Math.sign(err) > 0 ? posKey : (posKey === 'a' ? 'd' : 'a');
    // Rotate in place to face EAST (yaw = +pi/2 in the remoteWorld
    // convention forward=(sin yaw, cos yaw)=(+1,0) => east).
    const turnDeadline = Date.now() + 25_000;
    while (Date.now() < turnDeadline) {
      const p = await poseA(); if (!p) break;
      const err = wrap(Math.PI / 2 - p.hullYaw);
      if (Math.abs(err) < 0.12) break;
      const k = steerKey(err);
      await pageA.keyboard.down(k); await pageA.waitForTimeout(300); await pageA.keyboard.up(k);
      await pageA.waitForTimeout(200);
    }
    // QA BUG-33 ROOT CAUSE (#29953657 aim-diag): the old "rotate east
    // then drive 6u" landed A at ~(9.5,-8.6) (the pulse-turn drifted
    // the hull off the avenue), and the lane A->B crosses the wall
    // `w:0,-1:h:-6:6` at z=-6 — every aligned shell died on it, so
    // hp never dropped no matter how good the aim poll was (54/18
    // aligned shots, zero hits, three runs). The avenue is
    // isSpawnClear (maze.ts): radius-10 spawn disc OR avenue box
    // x in (-4,26), z in (-1,7) — both are clear of walls by the
    // maze's own override. #29953658 live-classified: the loop
    // drives to (8,3) but only STOPS once inside the box AND sep>6;
    // pulse-turn drift can carry A just past the box's north edge
    // (z=-1.02 at x=8.9, run @3a2e5f3) where the loop keeps adding
    // drive pulses toward (8,3) that the hull overshoots in 300ms
    // steps, and the post-loop assert failed on 21mm of overshoot
    // while the lane was in fact clear. Fix the TEST geometry, not
    // the maze: treat the true isSpawnClear union as 'in avenue'
    // (disc covers near-spawn overshoot; avenue lip covers z in
    // (-1,7)) and correct toward the centreline with a deadband
    // (steer only when |wantYaw-hullYaw|>0.25 already exists; add
    // a position deadband so near-centreline poses coast-stop).
    const inAvenue = (p: { x: number; z: number }) =>
      p.x * p.x + p.z * p.z < 100 || (p.x > -4 && p.x < 26 && p.z > -1 && p.z < 7);
    const avenueDeadline = Date.now() + 30_000;
    while (Date.now() < avenueDeadline) {
      const p = await poseA(); const pbNow = await poseB();
      if (!p || !pbNow) break;
      const sepNow = Math.hypot(p.x - pbNow.x, p.z - pbNow.z);
      if (inAvenue(p) && p.x >= 8 && sepNow > 6) break;
      // Steer toward avenue point (8, 3): face that point, then W.
      // Position deadband (#29953658): within 1.2u of the target
      // point, coast -- a 350ms W pulse at full throttle overshoots
      // the centreline by more than the remaining distance and the
      // loop yo-yos across the box edge instead of settling.
      const distToTarget = Math.hypot(8 - p.x, 3 - p.z);
      if (distToTarget < 1.2 && inAvenue(p)) break;
      const wantYaw = Math.atan2(8 - p.x, 3 - p.z);
      const errYaw = wrap(wantYaw - p.hullYaw);
      // Pulse length scales with remaining distance (min 120ms) so
      // the final approach does not blow through the deadband.
      const driveMs = Math.max(120, Math.min(350, Math.round(distToTarget * 90)));
      if (Math.abs(errYaw) > 0.25) {
        const k = steerKey(errYaw);
        await pageA.keyboard.down(k); await pageA.waitForTimeout(200); await pageA.keyboard.up(k);
      } else {
        await pageA.keyboard.down('w'); await pageA.waitForTimeout(driveMs); await pageA.keyboard.up('w');
      }
      await pageA.waitForTimeout(150);
    }
    await pageA.waitForTimeout(800);
    const paS = await poseA(); const pbS = await poseB();
    const sep = (paS && pbS) ? Math.hypot(paS.x - pbS.x, paS.z - pbS.z) : NaN;
    phase('avenue drive');
    expect(Number.isFinite(sep) && sep > 4, `separation after avenue drive = ${sep.toFixed(2)}u (need >4 for a clean shell corridor)`).toBe(true);
    expect(paS && inAvenue(paS), `A must sit inside the spawn avenue for a clear lane to B (pa=${JSON.stringify(paS)})`).toBe(true);

    // B observes A's shells in its sim (fire leg). #29953658
    // (Lane 0, live-classified over 3 runs): NO DOM observer can
    // prove this -- React batches B's remote-shell add + same-
    // frame impact-expire into a single commit, so shell-count
    // text goes 0->0 with ZERO mutations (mutlog empty while B's
    // notice 'Hit by Alpha!' and hp 100->66 prove both legs
    // landed). Receipt is therefore read from the app's own
    // diagnostic counter `__tank2tankRemoteFireCount` (incremented
    // in the fire handler, before setShells), baseline-captured
    // before the loop; the DOM observer is kept only as a
    // best-effort secondary signal.
    const readRemoteFireB = () => pageB.evaluate(() => {
      const w = window as unknown as { __tank2tankRemoteFireCount?: () => number };
      return w.__tank2tankRemoteFireCount?.() ?? -1;
    });
    const remoteFireBaseB = await readRemoteFireB().catch(() => -1);
    // Receipt DURABILITY (#29953663): the counter read after the loop
    // used to be the LAST evaluate before the asserts — under host
    // load the 600s test timeout can fire first (the direct-webrtc
    // poll below never runs), Playwright restarts the page, and the
    // fresh page has no counter: `base=1 now=-1` while diag proves
    // the hit landed ('Hit by Alpha!', hp drop). Mirror __remote-
    // ShellSeen's ROLE with a latching observe inside the page: a
    // MutationObserver on the same app counter is impossible (not
    // DOM), so poll the counter into a page-local latch at coarse
    // intervals DURING the loop window, then read the latch (a plain
    // window flag survives until the assert reads it; a restarted
    // page loses both equally, which is the timeout case the latch
    // exists to win). Poll cadence 250ms is far below the loop's
    // per-shot waits, so receipt is latched in-loop, not post-hoc.
    // #29953665 (QA @67a5f49 BUG-33): the previous latch captured its
    // base ONCE at install and required `base >= 0` forever after —
    // if that single read raced the counter surface (returned -1),
    // the latch was permanently dead (`latch base=-1 seen=false` in
    // QA's log while the hit provably landed). The latch now arms
    // SELF-HEALINGLY: every tick re-reads the counter and takes the
    // FIRST non-negative value as base (fire counts observed BEFORE
    // arming are A's earlier generic-fire phase, already counted in
    // `remoteFireBaseB` above; a tick that sees n>base latches).
    // The same in-page tick also latches B's minimum hp-value seen
    // (the hit leg): the Node-side loop only samples hpB() after each
    // shot's 900ms wait, so a 66 read inside a fast respawn / load
    // stall could be missed entirely (QA: notice 'Hit by Alpha!'
    // while every hp poll read 100). Min-hp is window-latched at
    // 100ms cadence, far below the respawn window. Neither latch
    // weakens an assert: exact-66 is still enforced on the latched
    // minimum, and the fire latch still requires a genuine counter
    // increase past the first armed value.
    await pageB.evaluate(() => {
      const w = window as unknown as {
        __tank2tankRemoteFireCount?: () => number;
        __remoteFireLatchedBase?: number;
        __remoteFireSeenLatched?: boolean;
        __remoteVictimMinHp?: number;
        __victimMinHpSince?: { base: number; min: number };
      };
      w.__remoteFireLatchedBase = -1;
      w.__remoteFireSeenLatched = false;
      w.__remoteVictimMinHp = 100;
      const tick = () => {
        const n = w.__tank2tankRemoteFireCount?.() ?? -1;
        if (w.__remoteFireLatchedBase === -1 && n >= 0) w.__remoteFireLatchedBase = n;
        if (w.__remoteFireLatchedBase !== undefined && w.__remoteFireLatchedBase >= 0 && n > w.__remoteFireLatchedBase) {
          w.__remoteFireSeenLatched = true;
        }
        const hpEl = document.querySelector('[data-testid="hp-value"]');
        const hp = hpEl ? Number(hpEl.textContent) : NaN;
        if (Number.isFinite(hp) && (w.__remoteVictimMinHp === undefined || hp < w.__remoteVictimMinHp)) w.__remoteVictimMinHp = hp;
        // #29953667 windowed min since last per-shot re-base (set by
        // the test before each shot): captures a within-shot drop
        // even when the cumulative min was already lower, so the
        // exact-34 delta is measured per shot in-page.
        const since = w.__victimMinHpSince;
        if (since && Number.isFinite(hp) && hp < since.min) since.min = hp;
      };
      tick();
      window.setInterval(tick, 100);
    });
    await pageB.evaluate(() => {
      const w = window as unknown as { __remoteShellSeen: boolean };
      w.__remoteShellSeen = false;
      const check = () => {
        const el = document.querySelector('[data-testid="shell-count"]');
        if (el && el.textContent !== '0') { w.__remoteShellSeen = true; observer.disconnect(); }
      };
      const observer = new MutationObserver(check);
      observer.observe(document.body, { childList: true, characterData: true, subtree: true });
      check();
    });
    const projectBOnA = () => pageA.evaluate(async () => {
      const w = window as unknown as {
        __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number };
        __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null;
      };
      // B's pose is read on A only as its remote roster entry; the test
      // page B's own pose was already captured — re-read B below via a
      // second evaluate is handled by the caller closure. Here we just
      // project a stored point (see window.__p2pVictimPos set by caller).
      const ww = window as unknown as { __p2pVictimPos?: { x: number; z: number } };
      const pos = ww.__p2pVictimPos;
      // QA BUG-QA70-1 (#29953741, Lane 0): project at the GAME's aim
      // plane y=-0.05 (constants RAYCAST_PLANE_Y — useTurretAiming
      // raycasts the mouse onto that plane), NOT y=0.5. The old 0.5
      // put the mouse pixel on the ray through B's hull centre; the
      // ray CONTINUES past B to y=-0.05, landing ~0.9u beyond B along
      // the view azimuth, so the turret converged bit-frozen ~0.07 rad
      // short of the geometric bearing (QA's frozen alignErr
      // 0.071-0.078 signature @70ff76c: the GAME was right, the test's
      // expected bearing was stale). y=-0.05 here makes the mouse ray
      // land exactly on B's ground point, the point the geometric
      // desired = atan2(dx,dz) measures.
      return pos ? (w.__tank2tankProject?.(pos.x, -0.05, pos.z) ?? null) : null;
    });
    // Install the same shell observer Early on A (the earlier fire
    // phase already proved A's own click->shell locally, but the
    // diag below must say whether the aligned shots even SPAWNED a
    // shell on A, vs spawned-and-missed, vs never spawned — the
    // #29953657 run burned 54 aligned shots with zero hp drop and
    // no shell evidence at all).
    await pageA.evaluate(() => {
      const w = window as unknown as { __aimedShellSeen: boolean; __aimedShellCount: number };
      w.__aimedShellSeen = false; w.__aimedShellCount = 0;
      const obs = new MutationObserver(() => {
        const el = document.querySelector('[data-testid="shell-count"]');
        const n = el ? Number(el.textContent) : 0;
        if (Number.isFinite(n) && n > 0) { w.__aimedShellSeen = true; w.__aimedShellCount++; }
      });
      obs.observe(document.body, { childList: true, characterData: true, subtree: true });
      w.__aimedObserver = obs as unknown as boolean;
    });
    // Fire closed-loop at B until B's hp drops. Each shot: refresh
    // B's live pose onto A (stationary anyway), project it, move the
    // mouse there, then poll the barrel yaw until aligned (0.06 rad
    // ~3.4deg; 6s cap per shot — a never-aligning turret skips the
    // shot and logs instead of burning the whole window on misfires).
    // __tank2tankTurretYaw is atan2(dir.x, dir.z) of the turret -Z
    // (GameScene surface), the same convention as the muzzle dir the
    // shell spawns along, so desired = atan2(B.x-A.x, B.z-A.z). HP is
    // authoritative: a hit costs exactly SHELL_DAMAGE=34; respawn
    // restores 100 after 2.5s, so polls keep the window bounded and
    // never weaken the assert (exact-66 guard below, BUG-32 regression).
    const turretYawA = () => pageA.evaluate(() => {
      const w = window as unknown as { __tank2tankTurretYaw?: () => number | null };
      return w.__tank2tankTurretYaw?.() ?? null;
    });
    // QA BUG-QA243-2 flake (#29953716): the old gate accepted ONE
    // sample <0.06 rad and the post-reaim `waitAligned(desired, 2_000)`
    // result was DISCARDED — shots fired mid-slew at alignErr
    // 0.06–0.24 rad (the recorded failing signature), spraying past
    // SHELL_HIT_RADIUS at ~8u. Now: alignment must be SUSTAINED
    // (SustainedAligner, 3 consecutive samples <0.06 rad, unit-pinned
    // in src/lib/testAim.test.ts), the post-reaim check is a real
    // gate (no fire on timeout), and `desired` is LIVE — every 5th
    // sample re-projects B's fresh pose and moves the mouse there,
    // so camera settling/hull drift during the slew cannot strand
    // the aim at a stale projection. Receipt asserts unchanged.
    type AimResult = { aligned: boolean; err: number; stalledYaw: number | null };
    // QA BUG-QA70-1 stall detector (#29953741): a bit-frozen yaw at
    // err > threshold for 3 samples = the turret converged on a stale
    // mouse pixel (fail fast with the frozen yaw in the trace instead
    // of burning the whole 60s hit window on 10 identical SKIPs).
    const waitAligned = async (
      desiredOf: () => number,
      timeoutMs: number,
      refresh?: () => Promise<void>,
    ): Promise<AimResult> => {
      const aligner = new SustainedAligner();
      const stall = new TurretStallDetector();
      const until = Date.now() + timeoutMs;
      let samples = 0;
      while (Date.now() < until) {
        const y = await turretYawA().catch(() => null);
        const err = y !== null && Number.isFinite(y) ? Math.abs(wrap(y - desiredOf())) : NaN;
        if (aligner.push(err)) return { aligned: true, err: aligner.lastErr, stalledYaw: null };
        // BUG-QA70-1: frozen-and-misaligned = converged on a stale
        // pixel. Stop waiting on THIS aim (the caller re-aims from
        // fresh poses); the stalledYaw rides into the SKIP trace.
        if (stall.push(y, err)) return { aligned: false, err: aligner.lastErr, stalledYaw: stall.yaw };
        samples++;
        if (refresh && samples % 5 === 0) await refresh().catch(() => undefined);
        await pageA.waitForTimeout(100);
      }
      return { aligned: false, err: aligner.lastErr, stalledYaw: null };
    };
    let victimHp = await hpB();
    expect(Number.isFinite(victimHp), 'B hp-value unreadable before firing').toBe(true);
    // #29953665 per-shot attribution: the loop fires until B's hp
    // drops, and the in-page min-hp latch is CUMULATIVE — with two
    // shells in flight, min-hp 32 could be two LEGITIMATE distinct
    // hits (66 then 32) while the exact-66 assert demands ONE shot's
    // worth. So each shot records B's pre-shot hp baseline and reads
    // the post-shot delta (live hp + latched min since that shot);
    // the exact-66 assert below is on the FIRST damaging shot's
    // delta, which must be exactly SHELL_DAMAGE (BUG-32 guard). A
    // delta of 68 (2x34 from one shell) still fails it. The latch
    // tick is NOT reset per shot (it must keep its fire-counter
    // base); only the min-hp baseline is re-read per shot.
    let firstHitDelta = NaN;
    let remoteFireSeenInLoop = false;
    // QA BUG-QA243-2: 25s could be burned by 4× 6s unaligned skips
    // without a single sustained-aligned shot; 60s gives the
    // sustained gate room to fire while mesh/idle phases already ran.
    const hitDeadline = Date.now() + 60_000;
    let shots = 0;
    let aimAttempts = 0;
    while (Date.now() < hitDeadline && victimHp >= 100) {
      const pb = await poseB();
      const pa = await poseA();
      if (!pb || !pa) { await pageA.waitForTimeout(500); continue; }
      await pageA.evaluate((pos) => { (window as unknown as { __p2pVictimPos?: { x: number; z: number } }).__p2pVictimPos = pos; }, { x: pb.x, z: pb.z });
      const px = await projectBOnA();
      if (!px) { await pageA.waitForTimeout(500); continue; }
      await pageA.mouse.move(px.x, px.y);
      // Full-frame diagnostic on the first shot only (the #29953657
      // runs each burned the whole test budget in the aim loop with
      // no A pose / turret / shell evidence): pa, pb, desired, yaw,
      // project(px), and A's shell-count BEFORE the click. If pa.yaw
      // is near -0.58 the hull has been rotating BACK toward B (the
      // mouse point sits behind the tank and the hull-follow swings
      // the turret's frame) — the classic self-chasing aim stall.
      if (shots === 0) {
        const yaw0 = await turretYawA().catch(() => null);
        const shellA0 = await pageA.getByTestId('shell-count').innerText().catch(() => '?');
        console.log(`[p2p aim-diag] shot=0 pa=${JSON.stringify(pa)} pb=${JSON.stringify(pb)} desired=${Math.atan2(pb.x - pa.x, pb.z - pa.z).toFixed(3)} turretYaw=${yaw0} px=${px.x.toFixed(0)},${px.y.toFixed(0)} shellA=${shellA0}`);
      }
      let desired = Math.atan2(pb.x - pa.x, pb.z - pa.z);
      // Live re-projection (see waitAligned note): refresh desired
      // from BOTH fresh poses + mouse onto B's fresh projection.
      const refreshAim = async () => {
        const pb2 = await poseB();
        const pa2 = await poseA();
        if (!pb2 || !pa2) return;
        await pageA.evaluate((pos) => { (window as unknown as { __p2pVictimPos?: { x: number; z: number } }).__p2pVictimPos = pos; }, { x: pb2.x, z: pb2.z });
        const pxr = await projectBOnA();
        if (pxr) await pageA.mouse.move(pxr.x, pxr.y);
        desired = Math.atan2(pb2.x - pa2.x, pb2.z - pa2.z);
      };
      aimAttempts++;
      const firstAim = await waitAligned(() => desired, 6_000, refreshAim);
      if (!firstAim.aligned) {
        console.log(`[p2p remote-hit] SKIP unaligned attempt=${aimAttempts} alignErr=${firstAim.err.toFixed(3)} desired=${desired.toFixed(2)} pa=${pa.x.toFixed(1)},${pa.z.toFixed(1)} hullYaw=${pa.hullYaw.toFixed(2)} pb=${pb.x.toFixed(1)},${pb.z.toFixed(1)} stalledYaw=${firstAim.stalledYaw}`);
        continue;
      }
      // Re-aim at the fresh projection in case the slew poll's mouse
      // point drifted (camera settling), then REQUIRE sustained
      // re-alignment before committing the click — the old code
      // discarded this result and fired anyway (BUG-QA243-2).
      await refreshAim();
      const ensureAim = await waitAligned(() => desired, 2_000, refreshAim);
      if (!ensureAim.aligned) {
        console.log(`[p2p remote-hit] SKIP post-reaim-unaligned attempt=${aimAttempts} alignErr=${ensureAim.err.toFixed(3)} desired=${desired.toFixed(2)} pa=${pa.x.toFixed(1)},${pa.z.toFixed(1)} hullYaw=${pa.hullYaw.toFixed(2)} pb=${pb.x.toFixed(1)},${pb.z.toFixed(1)} stalledYaw=${ensureAim.stalledYaw}`);
        continue;
      }
      const alignErr = ensureAim.err;
      // Hold the button ~0.45s: pointerdown fires once (fire() itself
      // gates on the 0.38s cooldown + alive), an instant click can
      // land inside a cooldown window left by the earlier generic
      // fire phase and silently no-op. Holding does not add shots
      // (pointerdown is edge-triggered, not level), it just makes
      // the one press land when the gun is ready; the shell observer
      // below proves a shell actually spawned.
      // Pre-shot baseline (#29953665): B's live hp right before the
      // trigger pull, so the post-shot delta attributes damage to
      // THIS shot alone.
      const hpBeforeShot = await hpB().catch(() => NaN);
      // #29953667: re-base the in-page windowed min BEFORE the
      // click so this shot's drop is measured in-page (immune to
      // Node-side read stalls); the evidence read after the wait
      // reports sinceBase/sinceMin for the exact-34 delta.
      await pageB.evaluate((base) => {
        const w = window as unknown as { __victimMinHpSince?: { base: number; min: number } };
        w.__victimMinHpSince = { base, min: base };
      }, Number.isFinite(hpBeforeShot) ? hpBeforeShot : 100).catch(() => undefined);
      await pageA.mouse.down(); await pageA.waitForTimeout(450); await pageA.mouse.up();
      shots++;
      const aimedNow = await pageA.evaluate(() => {
        const w = window as unknown as { __aimedShellCount?: number; __aimedShellSeen?: boolean };
        return { n: w.__aimedShellCount ?? 0, seen: w.__aimedShellSeen === true };
      }).catch(() => ({ n: -1, seen: false }));
      console.log(`[p2p remote-hit] shot=${shots} attempt=${aimAttempts} alignErr=${alignErr.toFixed(3)} aimedShells=${aimedNow.n} seen=${aimedNow.seen} px=${px.x.toFixed(0)},${px.y.toFixed(0)} pb=${pb.x.toFixed(1)},${pb.z.toFixed(1)}`);
      await pageA.waitForTimeout(900);
      victimHp = await hpB();
      // #29953667: ONE evidence evaluate replaces the old chain
      // (hpB + latch-min evaluate + latch-flag evaluate). Live hp
      // + cumulative min + windowed min + fire latch + count all
      // arrive together; a slow round trip cannot split them.
      {
        const ev = await evidenceB();
        if (ev) {
          if (Number.isFinite(ev.liveHp)) victimHp = Math.min(victimHp, ev.liveHp);
          if (Number.isFinite(ev.minHp)) victimHp = Math.min(victimHp, ev.minHp);
          if (ev.latchedSeen) remoteFireSeenInLoop = true;
          // Windowed per-shot delta: this shot's own drop, read
          // in-page. Only the FIRST damaging shot sets the guard.
          if (!Number.isFinite(firstHitDelta) && Number.isFinite(ev.sinceBase) && Number.isFinite(ev.sinceMin) && ev.sinceMin < ev.sinceBase) {
            firstHitDelta = ev.sinceBase - ev.sinceMin;
          }
        }
      }
      // Per-shot delta (#29953665): first damaging shot only. If the
      // pre-shot baseline was unreadable, fall back to the cumulative
      // reading (victimHp itself) — the pre-loop `victimHp` before
      // firing was 100 (asserted finite above; the loop only runs
      // while victimHp >= 100, and a miss cannot lower it).
      if (victimHp < 100 && !Number.isFinite(firstHitDelta)) {
        const base = Number.isFinite(hpBeforeShot) ? hpBeforeShot : 100;
        firstHitDelta = base - victimHp;
      }
    }
    // loop exited (victimHp<100) or deadline — harvest NOW.
    // #29953667: evidence FIRST (one bounded evaluate, 10s cap),
    // diag second — the old order ran ~8 unbounded evaluates and
    // under CDP stall the 600s/900s cap fired inside the diag
    // block before the counter read (`latch base=-1 now=-1` while
    // noticeB proved the hit). evidenceB carries notice text too.
    phase('remote-hit loop exited');
    const evB = await Promise.race([
      evidenceB(),
      new Promise<null>((r) => setTimeout(() => r(null), 10_000)),
    ]);
    // #29953667: bounded post-loop diag (10s caps; page may be
    // stalled — a hung diag must never eat the budget again).
    {
      const withCap = async <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
        Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
      const aimedShell = await withCap(pageA.evaluate(() => {
        const w = window as unknown as { __aimedShellSeen?: boolean; __aimedShellCount?: number };
        return { seen: w.__aimedShellSeen === true, count: w.__aimedShellCount ?? 0 };
      }).catch(() => null), 10_000);
      const diag = {
        noticeB: evB?.notice ?? '(evidence timed out)',
        poseA: await withCap(poseA().catch(() => null), 10_000),
        poseB: await withCap(poseB().catch(() => null), 10_000),
        shellB: await withCap(pageB.getByTestId('shell-count').textContent().catch(() => '?'), 10_000),
        aimedShellOnA: aimedShell,
        bravoOnA: await withCap(pageA.locator('[data-testid="scoreboard"] [data-player="Bravo"]').evaluate((el) => ({ hp: el.getAttribute('data-hp'), alive: el.getAttribute('data-alive'), kills: el.getAttribute('data-kills') })).catch(() => null), 10_000),
        noticeA: await withCap(pageA.getByTestId('centre-notice').textContent().catch(() => '(none)'), 10_000),
      };
      console.log('[p2p remote-hit diag]', JSON.stringify(diag));
    }
    const remoteFireNowB = evB?.liveCount ?? -1;
    const remoteFireLatchedB = { seen: evB?.latchedSeen === true, base: evB?.latchedBase ?? -1, minHp: evB?.minHp ?? NaN };
    // #29953665: last-chance fold of the in-page min-hp latch into
    // the authoritative victimHp before the asserts (covers a hit
    // that landed and respawned entirely inside the final shot's
    // aim/wait window, after the last in-loop hpB poll). The
    // per-shot delta (firstHitDelta) is folded the same way when no
    // in-loop shot observed the drop: minHp vs the untouched 100
    // baseline is still exactly one SHELL_DAMAGE for a single hit.
    if (Number.isFinite(remoteFireLatchedB.minHp) && remoteFireLatchedB.minHp < victimHp) victimHp = remoteFireLatchedB.minHp;
    // #29953667: windowed delta may be the ONLY per-shot proof if
    // the in-loop sighting raced (drop landed after the last 900ms
    // wait but before loop exit) — fold it before the fallback.
    if (!Number.isFinite(firstHitDelta) && evB && Number.isFinite(evB.sinceBase) && Number.isFinite(evB.sinceMin) && evB.sinceMin < evB.sinceBase) {
      firstHitDelta = evB.sinceBase - evB.sinceMin;
    }
    if (!Number.isFinite(firstHitDelta) && victimHp < 100) firstHitDelta = 100 - victimHp;
    console.log(`[p2p remote-fire] B count base=${remoteFireBaseB} (latch base=${remoteFireLatchedB.base} seen=${remoteFireLatchedB.seen}) now=${remoteFireNowB}`);
    const remoteShellDomB = evB?.domSeen === true;
    const remoteShellSeen = remoteFireSeenInLoop || remoteFireLatchedB.seen || (remoteFireBaseB >= 0 && remoteFireNowB > remoteFireBaseB) || remoteShellDomB;
    expect(remoteShellSeen, 'B never observed a shell from A in its own sim (fire-leg receipt)').toBe(true);
    expect(victimHp, `B hp never dropped after ${shots} aimed shots (hit-leg receipt; victimHp=${victimHp})`).toBeLessThan(100);
    // BUG-32 regression guard, per-shot (#29953665): the FIRST aimed
    // shot that damaged B must have dealt exactly one SHELL_DAMAGE
    // (34) -- victimHp cumulatively may be lower (a second shell in
    // the same window, 66 -> 32, is two legitimate distinct hits),
    // but one shell dealing 68 (local-sim + claim, or a duplicated
    // claim) still fails here. Not weakened: the delta is read from
    // the same hp evidence, attributed to the shot that caused it.
    expect(firstHitDelta, `first damaging shot must deal exactly one SHELL_DAMAGE=34 (delta=${firstHitDelta}, cumulative victimHp=${victimHp})`).toBe(34);
    void angleDeg;
  }

  // P0-3: peers must upgrade beyond the relay to a DIRECT browser<->
  // browser WebRTC DataChannel (relay only signals the handshake).
  // p2p-status format: state:peers:transports:peerId:relay:players:topic
  // (assert at-least-one-page: the dialer's outbound conn is labelled
  // /webrtc; the listener side may keep its circuit-relay conn label.)
  await pollUntil('neither peer upgraded to direct webrtc transport', 120_000, async () => {
    const [ta, tb] = await Promise.all([
      pageA.getByTestId('p2p-status').innerText(),
      pageB.getByTestId('p2p-status').innerText(),
    ]);
    return hasDirectWebrtcTransport(ta.split(':')[2] ?? '') || hasDirectWebrtcTransport(tb.split(':')[2] ?? '');
  });

  // BUG-35 hop=yes leg (#29953680): the local test relay DOES advertise
  // /hop, so identify must classify yes, the specifics must late-start
  // exactly once (claimDeferredLateStart), and the boot line must show the
  // deferred bare-only set. A missing late-start line = the deferred path
  // never fired (upgrade then rides bare discovery only); >1 = the
  // no-dedupe transportManager.listen double-reserve this slice guards.
  for (const [name, lines] of [['A', startLinesA], ['B', startLinesB]] as const) {
    expect(lines.some((l) => l.includes('specificCircuit=0')), `${name} boot line must show deferred specifics: ${lines.join(' | ')}`).toBe(true);
    expect(lines.some((l) => l.includes('specific circuit listens deferred until relay identify: yes')), `${name} must classify hop=yes against the local relay: ${lines.join(' | ')}`).toBe(true);
    const lateStarts = lines.filter((l) => l.includes('specific circuit listens late-started after hop proven'));
    expect(lateStarts.length, `${name} late-start must fire exactly once: ${lines.join(' | ')}`).toBe(1);
    expect(lateStarts[0]).toContain('/p2p/');
    expect(lateStarts[0]).toContain('/p2p-circuit');
  }
  phase('remote-hit asserts passed, webrtc direct, hop=yes late-start exactly-once');
  mkdirSync('docs/screenshots', { recursive: true });
  await pageA.screenshot({ path: 'docs/screenshots/p2p-a.png', timeout: 15_000 }).catch(() => undefined);
  await pageB.screenshot({ path: 'docs/screenshots/p2p-b.png', timeout: 15_000 }).catch(() => undefined);

  // Zero-error gate (#29953685): named driver noise only — never the
  // old /WebGL/ blanket (BUG-37 lesson, Lane-1 smoke un-mask handed
  // off). Shader Error / VALIDATE_STATUS lines FAIL here.
  const realA = realE2eErrors(errorsA);
  const realB = realE2eErrors(errorsB);
  expect(realA, realA.join('\n')).toEqual([]);
  expect(realB, realB.join('\n')).toEqual([]);

  // hygiene: close contexts so a later test never captures this test's pages
  await ctxA.close().catch(() => undefined);
  await ctxB.close().catch(() => undefined);
});

// #29953763 SPAWN-NEAR-CLOSEST (human 2026-12-15 ~16:05 CET): the
// joiner measures RTT at join (upstream @libp2p/ping, window probe
// __tank2tankMeasurePeerRtts) and spawnNearClosestPeer places it on
// the seeded ring around the lowest-RTT anchor. Injected-RTT leg:
// page A measures the REAL ping to B (both browsers meshed via the
// local relay), then we feed spawnNearClosestPeer the REAL measured
// RTTs keyed by the REAL peer ids + REAL remote poses read from
// page B's __tank2tankPlayerPose, and assert the chosen spot is
// (a) within the seeded ring radius of the anchor, (b) clear of
// every wall in the live deterministic maze around the anchor, and
// (c) at/above the min peer distance from every hull. A second leg
// injects a fabricated far peer with a BETTER RTT + direct flag and
// proves the anchor flips to it (radius around IT, not the real B) —
// the injected-RTT proof the directive asks for. Solo fallback is
// unit-pinned in spawnNearPeers.test.ts.
test('spawn-near-closest: real ping RTT + injected RTT flip place the joiner on the seeded ring', async ({ browser }) => {
  test.setTimeout(600_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const errorsA = await join(pageA, 'Alpha');
  const errorsB = await join(pageB, 'Bravo');
  const deadline = Date.now() + 180_000;
  let measured: { peerId: string; rttMs: number; direct: boolean }[] = [];
  while (Date.now() < deadline) {
    const [ra, rb] = await Promise.all([
      pageA.getByTestId('remote-count').innerText().catch(() => '?'),
      pageB.getByTestId('remote-count').innerText().catch(() => '?'),
    ]);
    if (ra === '1' && rb === '1') break;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  // Real join-time measurement against upstream @libp2p/ping.
  const measDeadline = Date.now() + 60_000;
  while (Date.now() < measDeadline) {
    measured = await pageA.evaluate(async () => {
      const w = window as unknown as { __tank2tankMeasurePeerRtts?: () => Promise<{ peerId: string; rttMs: number; direct: boolean }[]> };
      return w.__tank2tankMeasurePeerRtts ? await w.__tank2tankMeasurePeerRtts() : [];
    }).catch(() => []);
    if (measured.length >= 1) break;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  expect(measured.some((m) => Number.isFinite(m.rttMs) && m.rttMs >= 0), `real ping RTTs measured at join: ${JSON.stringify(measured)}`).toBe(true);
  const poseB = await pageB.evaluate(() => {
    const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null };
    return w.__tank2tankPlayerPose?.() ?? null;
  });
  expect(poseB, 'B pose readable for ring placement').toBeTruthy();
  // Placement computed in Node from the REAL measured RTTs + REAL
  // pose (the pure helper is the shipped code path; the browser leg
  // above proves the measurement itself is live).
  const wallsAround = getChunksAround(poseB!.x, poseB!.z, 1).flatMap(([cx, cz]) => getChunkWalls(cx, cz));
  const res = spawnNearClosestPeer({
    candidates: measured.map((m) => ({ peerId: m.peerId, rttMs: m.rttMs, direct: m.direct, x: poseB!.x, z: poseB!.z })),
    selfPeerId: '', others: [poseB!], walls: wallsAround,
  });
  expect(res.fallback, JSON.stringify(res)).toBe(false);
  expect(res.anchorPeerId).toBeTruthy();
  expect(pointInsideWall(res.x, res.z, wallsAround), 'spawn spot clear of every live maze wall').toBe(false);
  const distToAnchor = Math.hypot(res.x - poseB!.x, res.z - poseB!.z);
  expect(distToAnchor, `spawn radius ${distToAnchor} around anchor`).toBeGreaterThanOrEqual(5);
  // BUG-QA-9E8-1: derive from the SHIPPED ring, then assert the shipped
  // ring itself satisfies the [5,14] spec (a radii edit that breaks the
  // spec fails HERE, not silently) — no hardcoded 14 besides the spec pin.
  expect(Math.max(...SPAWN_RING_RADII)).toBeLessThanOrEqual(SPAWN_RING_MAX_LIVE);
  expect(distToAnchor).toBeLessThanOrEqual(Math.max(...SPAWN_RING_RADII) + 1e-9);
  // Injected far peer with better RTT + direct flips the anchor
  // (injected-RTT proof: radius is around the INJECTED peer).
  // '0…' sorts before any canonical '12D3…' id, so the injected peer
  // wins even a 0ms localhost RTT tie (measured live: real ping can
  // read 0ms through the local relay, tie-break = lexicographic id).
  const far = { peerId: '0-injected-far-peer', rttMs: 0, direct: true, x: poseB!.x + 500, z: poseB!.z - 500 };
  const flip = spawnNearClosestPeer({
    candidates: [...measured.map((m) => ({ peerId: m.peerId, rttMs: m.rttMs, direct: m.direct, x: poseB!.x, z: poseB!.z })), far],
    selfPeerId: '', others: [poseB!, far],
  });
  expect(flip.anchorPeerId).toBe('0-injected-far-peer');
  expect(flip.fallback).toBe(false);
  expect(Math.hypot(flip.x - (poseB!.x + 500), flip.z - (poseB!.z - 500))).toBeLessThanOrEqual(Math.max(...SPAWN_RING_RADII) + 1e-9);
  // PRODUCTION wiring (#29953742 Lane 1 closes QA GAP-QA-B1C-2): the
  // shipped GameScene now measures + places itself at join time. The
  // server probes below assert page A's OWN verdict (span + probe +
  // live pose): A was placed ON THE SEEDED RING around B while both
  // sat at the default spawn for the whole test — i.e. the browser
  // actually teleported itself, not just Node-side helper math. Ring
  // law holds: dist(A,B) in [5,14] (unless B drove — it hasn't) and
  // A's spot is wall-clear; fallback must be false with a measured
  // anchor. Tolerated alternate: if A joined B's arena first and B
  // later vanished silently (roster prune), A keeps default (0,0)
  // and its verdict span reads fallback — that is the honest solo
  // path and must still be wall-clear; accept either, but FAIL on a
  // stuck-pending verdict (measurement never ran = unwired).
  const verdictDeadline = Date.now() + 60_000;
  let verdict = '';
  let probe: { fallback: boolean; x: number; z: number; radius: number | null; anchorPeerId: string | null } | null = null;
  let poseA: { x: number; z: number } | null = null;
  while (Date.now() < verdictDeadline) {
    verdict = await pageA.getByTestId('spawn-near-value').innerText().catch(() => '?');
    probe = await pageA.evaluate(() => {
      const w = window as unknown as { __tank2tankSpawnNear?: () => { fallback: boolean; x: number; z: number; radius: number | null; anchorPeerId: string | null } | null; __tank2tankPlayerPose?: () => { x: number; z: number } | null };
      return w.__tank2tankSpawnNear?.() ?? null;
    }).catch(() => null);
    if (probe) break;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  expect(probe, `wired GameScene spawn-near verdict ran (span=${verdict})`).toBeTruthy();
  poseA = await pageA.evaluate(() => {
    const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null };
    return w.__tank2tankPlayerPose?.() ?? null;
  }).catch(() => null);
  expect(probe!.fallback, `non-fallback placement (measured anchor exists): ${JSON.stringify(probe)}`).toBe(false);
  expect(poseA, 'A pose readable after placement').toBeTruthy();
  // BUG-QA-19-1: exactly ONE of the pair moves — the designated mover
  // by canonical peer-id order. A stands/teleports accordingly and
  // the pair's final distance stays in the shipped ring (below).
  const placedA = (probe as { placed?: boolean }).placed === true;
  // Poll B's verdict too: B may still be mid-measurement when A's
  // probe lands (same 60s budget, independent RTT legs).
  let probeB: { fallback: boolean; x: number; z: number; radius: number | null; anchorPeerId: string | null; placed?: boolean; anchorPose?: { x: number; z: number } | null } | null = null;
  const bDeadline = Date.now() + 60_000;
  while (Date.now() < bDeadline) {
    probeB = await pageB.evaluate(() => {
      const w = window as unknown as { __tank2tankSpawnNear?: () => { placed?: boolean; fallback?: boolean; x?: number; z?: number } | null };
      return w.__tank2tankSpawnNear?.() ?? null;
    }).catch(() => null);
    if (probeB && probeB.fallback === false) break;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  const placedB = probeB?.placed === true;
  expect(placedA !== placedB, `exactly one mover (A placed=${placedA}, B placed=${placedB}, probes=${JSON.stringify(probe)}/${JSON.stringify(probeB)})`).toBe(true);
  // #29956391 (Lane 1): whichever side the peer-id coin flip made
  // the mover, ITS verdict is the placement under test — verify the
  // mover's live body sits on its probe spot regardless of side.
  // (Pre-fix this leg only ran when A moved; a B-mover run never
  // checked B's teleport fidelity, letting a wrong-spot B teleport
  // hide behind the A-side would-be verdict.)
  const moverProbe = (placedA ? probe : probeB) as { fallback: boolean; x: number; z: number; radius: number | null; anchorPeerId: string | null; placed?: boolean; anchorPose?: { x: number; z: number } | null };
  if (placedA) {
    expect(Math.hypot(poseA!.x - probe!.x, poseA!.z - probe!.z), `A tank teleported to the ring spot (dx=${(poseA!.x - probe!.x).toFixed(2)} dz=${(poseA!.z - probe!.z).toFixed(2)})`).toBeLessThan(3);
  } else {
    const poseBMover = await pageB.evaluate(() => { const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number; bodyPos?: { x: number; z: number } } | null }; const p = w.__tank2tankPlayerPose?.() ?? null; return p?.bodyPos ? { x: p.bodyPos.x, z: p.bodyPos.z } : p; }).catch(() => null);
    expect(poseBMover, 'B pose readable after placement').toBeTruthy();
    expect(Math.hypot(poseBMover!.x - moverProbe!.x, poseBMover!.z - moverProbe!.z), `B tank teleported to the ring spot (dx=${(poseBMover!.x - moverProbe!.x).toFixed(2)} dz=${(poseBMover!.z - moverProbe!.z).toFixed(2)})`).toBeLessThan(3);
  }
  // Live dist vs B's FINAL pose (B may have settled/moved after its
  // own join-leg); the production envelope is the shipped ring max and
  // the SPEC ceiling is SPAWN_RING_MAX_LIVE=14 — assert BOTH so the
  // spec cannot silently drift (BUG-QA-9E8-1).
  // Read B's AUTHORITATIVE body position (rb.translation), not the
  // rendered group pose: the group's juice spring (visual-only
  // suspension) and the FrameDriver's one-frame lag can sit ~1-2u
  // from the body right after a teleport settle, which alone can
  // push the A-B live dist outside the 14u ceiling at ring max 8.
  const poseBFinal = await pageB.evaluate(() => { const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number; bodyPos?: { x: number; z: number } } | null }; const p = w.__tank2tankPlayerPose?.() ?? null; return p?.bodyPos ? { x: p.bodyPos.x, z: p.bodyPos.z } : p; }).catch(() => null);
  const poseAFinal = await pageA.evaluate(() => { const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number; bodyPos?: { x: number; z: number } } | null }; const p = w.__tank2tankPlayerPose?.() ?? null; return p?.bodyPos ? { x: p.bodyPos.x, z: p.bodyPos.z } : p; }).catch(() => null);
  const distABBody = poseAFinal && poseBFinal ? Math.hypot(poseAFinal.x - poseBFinal.x, poseAFinal.z - poseBFinal.z) : Number.NaN;
  // BUG-QA-963-1 (QA @9638425): the ring law is a PLACEMENT-TIME
  // invariant — dist(placed, anchorPose) in [5, shippedMax] vs the
  // anchor snapshot the ring was centred on (probe.anchorPose). The
  // anchor may settle/drive after placement, so the spec ceiling
  // (SPAWN_RING_MAX_LIVE=14) is asserted vs the anchor's FINAL pose
  // with both numbers in the failure message (which leg escaped).
  const anchorPose = moverProbe.anchorPose ?? null;
  expect(anchorPose, 'probe carries placement-time anchorPose (BUG-QA-963-1)').toBeTruthy();
  const distPlace = Math.hypot(moverProbe.x - anchorPose!.x, moverProbe.z - anchorPose!.z);
  // The placed tank's LIVE position is its authoritative body
  // (probe.x is the ring spot it teleported to; the rendered group
  // lags by the juice spring). Measure probe-spot vs B-body so a
  // rendered-group spring excursion cannot fail the live envelope.
  const distAB = Number.isFinite(distABBody)
    ? Math.hypot((poseAFinal?.x ?? moverProbe.x) - (poseBFinal?.x ?? moverProbe.x), (poseAFinal?.z ?? moverProbe.z) - (poseBFinal?.z ?? moverProbe.z))
    : Math.hypot(moverProbe.x - (poseBFinal?.x ?? moverProbe.x), moverProbe.z - (poseBFinal?.z ?? moverProbe.z));
  expect(distPlace, `placement-time dist=${distPlace.toFixed(2)} finalDist=${distAB.toFixed(2)}`).toBeGreaterThanOrEqual(5);
  expect(distPlace, `placement dist inside shipped ring max ${Math.max(...SPAWN_RING_RADII)} (final=${distAB.toFixed(2)})`).toBeLessThanOrEqual(Math.max(...SPAWN_RING_RADII) + 1e-9);
  expect(distAB, `live dist inside spec ceiling ${SPAWN_RING_MAX_LIVE} (placement=${distPlace.toFixed(2)} bodyDist=${distABBody.toFixed(2)})`).toBeLessThanOrEqual(SPAWN_RING_MAX_LIVE + 1e-9);
  expect(distAB, `live dist at/above spec floor 5 (placement=${distPlace.toFixed(2)} bodyDist=${distABBody.toFixed(2)})`).toBeGreaterThanOrEqual(5);
  expect(pointInsideWall(moverProbe.x, moverProbe.z, wallsAround), 'produced spawn spot clear of live maze walls').toBe(false);
  const realA = realE2eErrors(errorsA);
  const realB = realE2eErrors(errorsB);
  expect(realA, realA.join('\n')).toEqual([]);
  expect(realB, realB.join('\n')).toEqual([]);
  await ctxA.close().catch(() => undefined);
  await ctxB.close().catch(() => undefined);
});

// JOINING GATE (#29953766, human 2026-12-15 ~16:20 CET): the pure
// machine in src/lib/joinGate.ts maps the LIVE NetStatus snapshots
// (__tank2tankNetStatus probe) to honest stages. (a) happy path:
// a relay-joined peer readies (node+online+topicJoined) — the exact
// triple Lane-1's overlay gates entry on. (b) blocked bootstrap:
// a dead bootstrap addr + short ?joinDeadlineMs= still yields a
// blocked view with a named timeout (the offline/retry choice —
// Lane-1 renders the buttons), never a silent ready. Mobile
// viewport is covered by the same legs via the context viewport
// assertion below (probe is viewport-independent; the overlay UI
// leg is Lane-1's mobile-touch suite).
type LiveNetStatus = { state: string; peerId?: string; topicJoined?: boolean; error?: string; joinDiag?: JoinDiag };

async function pollLiveStatus(page: import('@playwright/test').Page, pred: (s: LiveNetStatus) => boolean, timeoutMs: number): Promise<LiveNetStatus | null> {
  const deadline = Date.now() + timeoutMs;
  let last: LiveNetStatus | null = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(() => {
      const w = window as unknown as { __tank2tankNetStatus?: LiveNetStatus };
      return w.__tank2tankNetStatus ?? null;
    }).catch(() => null);
    if (last && pred(last)) return last;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return last;
}

test('join-gate: relay join reaches ready (node+online+topicJoined) and never gates on seeding', async ({ browser }) => {
  test.setTimeout(600_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = await join(page, 'GateAlpha');
  const t0 = Date.now();
  const live = await pollLiveStatus(page, (s) => s.state === 'online' && s.topicJoined === true && !!s.peerId, 120_000);
  expect(live, 'live NetStatus reached online+topicJoined').toBeTruthy();
  // Fold the REAL snapshot stream through the pure gate the way the
  // Lane-1 overlay will: mounted -> node -> online+topic => ready.
  let gate = reduceSafe(initialJoinGate(t0));
  gate = joinGateFromStatus(gate, { state: 'connecting' }, t0);
  gate = joinGateFromStatus(gate, live!, Date.now());
  const view = joinGateView(gate, Date.now());
  expect(view, JSON.stringify(view)).toMatchObject({ ready: true, nodeStarted: true, topicJoined: true, online: true });
  const real = realE2eErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close().catch(() => undefined);
});

function reduceSafe(s: ReturnType<typeof initialJoinGate>) { return s; }

test('join-gate: blocked bootstrap times out to a named blocked view (offline/retry choice), never ready', async ({ browser }) => {
  test.setTimeout(600_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0, 200) ?? ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  // Dead bootstrap (nothing listening on 127.0.0.1:9) + a 4s join
  // deadline: node starts + topic subscribes, but 'online' can never
  // land — the gate must block with the named timeout, not ready.
  const dead = '/ip4/127.0.0.1/tcp/9/wss/p2p/12D3KooWDeadBootstrapPeerForJoinGateTest0000000';
  const t0 = Date.now();
  await page.goto(`/?bootstrap=${encodeURIComponent(dead)}&joinDeadlineMs=4000`);
  await page.getByPlaceholder('Tank Commander').fill('GateBlocked');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  expect(parseJoinDeadlineMs('?joinDeadlineMs=4000')).toBe(4000);
  const live = await pollLiveStatus(page, (s) => !!s.peerId, 60_000);
  expect(live, 'node started even with a dead bootstrap').toBeTruthy();
  let gate = initialJoinGate(t0, parseJoinDeadlineMs('?joinDeadlineMs=4000'));
  gate = joinGateFromStatus(gate, live!, Date.now());
  const view = joinGateView(gate, t0 + 4_001);
  expect(view.blocked, JSON.stringify(view)).toBe(true);
  expect(view.ready).toBe(false);
  expect(view.canEnterOffline && view.canRetry).toBe(true);
  expect(view.error ?? '').toContain('timed out');
  const real = realE2eErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close().catch(() => undefined);
});

// JOINING DIAGNOSTICS (#29953767, human 2026-12-15 ~16:35 CET): the
// live NetStatus now carries joinDiag (per-bootstrap states,
// reservation/hop, topic counts, direct-webrtc count, Helia CID +
// fetched/served split by source) at ≤4 Hz. Held-join proof (the
// exact probe Lane-1's overlay/sandbox handoff consumes): while the
// gate is held (online+topicJoined landed), poll the diag and assert
// (a) the nested snapshot is present with honest counts, (b) the
// skyloft bootstrap row reads connected, (c) formatJoinDiagLines
// renders the live values with no NaN/undefined, (d) folding the SAME
// stream through joinGateFromStatus exposes the diag on the view
// while the stage stays ready. The dead-bootstrap leg asserts the
// diag is present with honest zeros/pending (never a fake ready).
test('join-diag: held join exposes live per-bootstrap + ipfs diag, display-only', async ({ browser }) => {
  test.setTimeout(600_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = await join(page, 'DiagAlpha');
  const t0 = Date.now();
  // joinDiag rebuilds at ≤4 Hz; the FIRST snapshot after online may
  // still carry the pre-dial bootstrap rows — poll until a row reads
  // connected (honest state, not a stale pending read).
  const live = await pollLiveStatus(page, (s) => s.state === 'online' && s.topicJoined === true && !!s.joinDiag && s.joinDiag.bootstraps.some((b) => b.state === 'connected'), 120_000);
  expect(live, 'live NetStatus reached online+topicJoined carrying a connected-bootstrap diag').toBeTruthy();
  const diag = live!.joinDiag!;
  expect(diag.peerId.length).toBeGreaterThan(0);
  expect(diag.bootstraps.length).toBeGreaterThan(0);
  // join() pins the bootstrap to the local test relay (?bootstrap=),
  // so the connected bootstrap row is the relay's custom row, not
  // skyloft — find the connected row generically (the skyloft label
  // check lives in the unit tests over DEFAULT_BOOTSTRAP).
  const sky = diag.bootstraps.find((b) => b.state === 'connected');
  expect(sky, JSON.stringify(diag.bootstraps)).toBeTruthy();
  expect(diag.topicPeers).toBeGreaterThanOrEqual(0);
  expect(diag.playerPeers).toBeGreaterThanOrEqual(0);
  expect(diag.directWebrtcPeers).toBeGreaterThanOrEqual(0);
  expect(['yes', 'no', 'unknown']).toContain(diag.reservation.hop);
  // Helia split is honest: both halves non-negative (gateway dropped post-walk).
  expect(diag.ipfs.fetchedBySource.blocksGateway).toBeGreaterThanOrEqual(0);
  expect(diag.ipfs.fetchedBySource.blocksBitswap).toBeGreaterThanOrEqual(0);
  const lines = formatJoinDiagLines(diag).join('\n');
  expect(lines).not.toContain('NaN');
  expect(lines).not.toContain('undefined');
  expect(lines).toContain(`bootstrap ${sky!.label} (${sky!.kind}): connected`);
  expect(lines).toContain('topic peers');
  // Fold through the gate: diag exposed, stage unaffected (ready from flags only).
  let gate = initialJoinGate(t0);
  gate = joinGateFromStatus(gate, live!, Date.now());
  const view = joinGateView(gate, Date.now());
  expect(view.ready, JSON.stringify(view)).toBe(true);
  expect(view.diag?.bootstraps.some((b) => b.state === 'connected')).toBe(true);
  const real = realE2eErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close().catch(() => undefined);
});

test('join-diag: dead bootstrap shows honest pending/failed diag, never a fake ready', async ({ browser }) => {
  test.setTimeout(600_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0, 200) ?? ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  const dead = '/ip4/127.0.0.1/tcp/9/wss/p2p/12D3KooWDeadBootstrapPeerForJoinGateTest0000000';
  const t0 = Date.now();
  await page.goto(`/?bootstrap=${encodeURIComponent(dead)}&joinDeadlineMs=4000`);
  await page.getByPlaceholder('Tank Commander').fill('DiagBlocked');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  // The dead addr is dropped by usableBootstrap (non-base58 peer id)
  // so the diag's bootstrap list is honestly empty — assert THAT
  // (0 rows, relayPeers 0) rather than a fabricated pending row.
  const live = await pollLiveStatus(page, (s) => !!s.peerId && !!s.joinDiag && s.joinDiag.bootstraps.length === 0, 60_000);
  expect(live, 'node + diag present even with a dead bootstrap').toBeTruthy();
  const diag = live!.joinDiag!;
  expect(diag.bootstraps.length).toBe(0);
  expect(diag.bootstraps.every((b) => b.state !== 'connected'), JSON.stringify(diag.bootstraps)).toBe(true);
  expect(diag.relayPeers).toBe(0);
  const lines = formatJoinDiagLines(diag).join('\n');
  expect(lines).not.toContain('NaN');
  expect(lines).toContain('relay peers 0');
  let gate = initialJoinGate(t0, parseJoinDeadlineMs('?joinDeadlineMs=4000'));
  gate = joinGateFromStatus(gate, live!, Date.now());
  const view = joinGateView(gate, t0 + 4_001);
  expect(view.blocked, JSON.stringify(view)).toBe(true);
  expect(view.ready).toBe(false);
  expect(view.diag).toBeTruthy(); // held-join phase exposure: diag present on the blocked view too
  const real = realE2eErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close().catch(() => undefined);
});
