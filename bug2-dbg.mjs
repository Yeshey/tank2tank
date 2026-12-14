import { chromium } from '@playwright/test';
const CID_STR = process.env.PINNED_CID;
const url = `http://127.0.0.1:8181/ipfs/${CID_STR}/`;
const exe = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const browser = await chromium.launch(exe ? { executablePath: exe } : undefined);
const page = await (await browser.newContext()).newPage();
page.on('console', (m) => { const t = m.text(); if (t.includes('ipfsSeed')) console.log('CONSOLE', m.type(), t.slice(0, 300)); });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)));
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
await page.getByPlaceholder('Tank Commander').fill('DbgPeer12');
await page.getByRole('button', { name: 'Start Game' }).click();
await page.locator('canvas').first().waitFor({ timeout: 60_000 });
let last = '';
const deadline = Date.now() + 200_000;
while (Date.now() < deadline) {
  const t = await page.getByTestId('p2p-status').innerText().catch(() => '');
  if (t && t !== last) { last = t; console.log('STATUS seed=', t.split(':').slice(7).join(':'), t.split(':')[0]); }
  if (t.split(':')[7] === '1' && Number(t.split(':')[9]) > 0) break;
  await page.waitForTimeout(2000);
}
console.log('FINAL:', last);
await browser.close();
process.exit(last.split(':')[7] === '1' && Number(last.split(':')[9]) > 0 ? 0 : 1);
