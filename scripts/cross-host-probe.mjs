// Cross-host P2P roster probe (committed form of the ad-hoc qa-cross probe
// that lived only in auditors' /tmp — QA @ab09ca1 BUG-QAAB-3 tooling request).
//
// Opens ONE browser leg against the live game (pinned CID or dev URL),
// joins with a namespaced callsign, and polls BOTH a peer's p2p-status pill
// and its scoreboard for `HOLD_MS` (default 180s), printing a timestamped
// transcript every 5s plus roster-membership transitions. Run one leg on
// each host simultaneously (e.g. hyrulecastle slot + skyloft flock) with
// argv names that the other leg polls for — BUG-QAAB-3 repro needs the
// SLOW (skyloft ARM) leg observed for >=180s with roster polls, not a
// single capture at +110s.
//
// 120s-RELAY-LIMIT DIAGNOSIS (#29953790, human clue 2026-12-15
// ~23:35 CET): roster losses at +128s (sky @9638425) / +141.2s
// (sky @cf72ae1) / +146.5s (castle mirror @19ce341) cluster just
// past Circuit Relay v2's default ConnectionDurationLimit (120s) —
// the leg may stay relayed/limited instead of upgrading to direct
// WebRTC, then die at the cutoff. This probe now ALSO polls, every
// 5s tick:
//   - __tank2tankConnEvidence() (or NetStatus.connEvidence): per-peer
//     direct/directWebrtc/limited + LIVE limitSecondsLeft countdown
//     (upstream LimitTracker getter — a dying relayed leg reads →0);
//   - __tank2tankRemotePrune(): the losing leg's prune verdicts
//     (reason + silentMs) so a prune is classified, not inferred.
// A LOST transition prints both snapshots verbatim. Exit 1 now means
// "not rostered at end" as before; a run that reaches the end of a
// >150s hold rostered EXITS 0 with a `HOLD>150s ROSTERED` line — the
// 120s hypothesis is only tested past the cutoff (QA @cf72ae1 used
// 150s holds; do not shrink below 150000 for the 120s verdict).
//
// Usage:
//   node scripts/cross-host-probe.mjs --url <game-url> --name <callsign> \
//     [--expect <other-callsign>] [--hold-ms 180000] [--chromium <path>]
//
// Prerequisite (QA @b413b85 nit): run `npm ci --prefer-offline --no-audit
// --no-fund` in this worktree FIRST — the probe imports `@playwright/test`
// from local node_modules and dies `ERR_MODULE_NOT_FOUND` otherwise
// (observed on the skyloft leg, which starts without node_modules).
// On hyrulecastle the runner slot syncs node_modules automatically. {}
//
// Exit code: 0 = expected peer rostered (or no --expect and leg online),
// 1 = held the full window without rostering the expected peer,
// 2 = leg never reached online / page errors only after a clean join.
let chromium;
try {
  ({ chromium } = await import('@playwright/test'));
} catch (e) {
  console.error(`cross-host-probe: cannot import @playwright/test (${e instanceof Error ? e.message.slice(0, 160) : String(e)}) — run \`npm ci --prefer-offline --no-audit --no-fund\` in this worktree first.`);
  process.exit(2);
}

const args = process.argv.slice(2);
const arg = (k, dflt) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : dflt;
};
const url = arg('--url', '');
const name = arg('--name', '');
const expectName = arg('--expect', '');
const holdMs = Number(arg('--hold-ms', '180000'));
const chromiumPath = arg('--chromium', process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '');
if (!url || !name) {
  console.error('usage: cross-host-probe.mjs --url <url> --name <callsign> [--expect <name>] [--hold-ms N]');
  process.exit(2);
}

const t0 = Date.now();
const stamp = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
const rostered = (board) => expectName !== '' && board.includes(expectName);

const browser = await chromium.launch(chromiumPath ? { executablePath: chromiumPath } : {});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`); });

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByPlaceholder('Tank Commander').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  console.log(`${stamp()} joined as ${name} at ${url}`);
} catch (e) {
  console.error(`${stamp()} JOIN FAILED: ${e instanceof Error ? e.message : String(e)}`);
  await browser.close().catch(() => undefined);
  process.exit(2);
}

let online = false;
let sawRoster = false;
let rosteredAtMs = null; // t0-relative ms when ANY poll first rostered
let lastLostAtMs = null;
const fmtEvidence = (ev) => {
  if (!Array.isArray(ev) || ev.length === 0) return 'evidence=none';
  return 'evidence=' + ev.map((e) => `${String(e.peerId).slice(0, 8)}…[${(e.transports || []).join(',')}] direct=${e.direct} webrtc=${e.directWebrtc} limited=${e.limited} secLeft=${e.limitSecondsLeft ?? '-'} bytesLeft=${e.limitBytesLeft ?? '-'}`).join(' | ');
};
const fmtPrune = (pd) => {
  if (!Array.isArray(pd) || pd.length === 0) return 'prune=none';
  return 'prune=' + pd.map((d) => `${String(d.peerId).slice(0, 8)}… removed=${d.removed} reason=${d.reason} silentMs=${Math.round(d.silentMs ?? -1)}`).join(' | ');
};
const readEvidence = async () => page.evaluate(() => {
  const w = window;
  const live = (typeof w.__tank2tankConnEvidence === 'function') ? w.__tank2tankConnEvidence() : null;
  const st = w.__tank2tankNetStatus;
  return { evidence: live ?? (st ? st.connEvidence ?? null : null), prune: (typeof w.__tank2tankRemotePrune === 'function') ? w.__tank2tankRemotePrune() : null };
}).catch(() => ({ evidence: null, prune: null }));
const deadline = Date.now() + holdMs;
while (Date.now() < deadline) {
  const status = await page.getByTestId('p2p-status').innerText().catch(() => '');
  const board = await page.getByTestId('scoreboard').innerText().catch(() => '');
  const remote = await page.getByTestId('remote-count').innerText().catch(() => '?');
  const { evidence, prune } = await readEvidence();
  if (/^online:/.test(status)) online = true;
  const nowRostered = rostered(board);
  if (nowRostered && !sawRoster) { console.log(`${stamp()} ROSTERED ${expectName}`); if (rosteredAtMs === null) rosteredAtMs = Date.now() - t0; }
  if (!nowRostered && sawRoster) {
    lastLostAtMs = Date.now() - t0;
    // The 120s-clue payload: conn class + limit countdown + prune
    // verdict AT the loss, both legs (each leg prints its own).
    console.log(`${stamp()} LOST roster entry for ${expectName} :: ${fmtEvidence(evidence)} :: ${fmtPrune(prune)} :: status=${status}`);
  }
  sawRoster = nowRostered;
  console.log(`${stamp()} status=${status} remote=${remote} rostered(${expectName || '-'})=${nowRostered} ${fmtEvidence(evidence)} board=${JSON.stringify(board.slice(0, 300))}`);
  if (online && expectName === '') break;
  await page.waitForTimeout(5_000);
}

const finalBoard = await page.getByTestId('scoreboard').innerText().catch(() => '');
const finalStatus = await page.getByTestId('p2p-status').innerText().catch(() => '');
const finalDiag = await readEvidence();
console.log(`${stamp()} FINAL status=${finalStatus} rostered=${rostered(finalBoard)} ${fmtEvidence(finalDiag.evidence)} ${fmtPrune(finalDiag.prune)} board=${JSON.stringify(finalBoard.slice(0, 400))}`);
const heldOver150 = holdMs > 150_000 && rostered(finalBoard);
if (heldOver150) console.log(`${stamp()} HOLD>150s ROSTERED (120s-cutoff survived; firstRostered=+${((rosteredAtMs ?? -1) / 1000).toFixed(1)}s lastLost=${lastLostAtMs === null ? 'never' : '+' + (lastLostAtMs / 1000).toFixed(1) + 's'})`);
else if (holdMs > 150_000 && rosteredAtMs !== null) console.log(`${stamp()} HOLD>150s NOT-ROSTERED-AT-END (firstRostered=+${(rosteredAtMs / 1000).toFixed(1)}s lastLost=${lastLostAtMs === null ? 'n/a' : '+' + (lastLostAtMs / 1000).toFixed(1) + 's'} — classify from the LOST/FINAL evidence+prune lines above)`);
console.log(`${stamp()} errors=${errors.length}${errors.length ? ' :: ' + errors.slice(0, 5).join(' | ') : ''}`);
const code = expectName === '' ? (online ? 0 : 2) : (rostered(finalBoard) ? 0 : 1);
await browser.close().catch(() => undefined);
process.exit(code);
