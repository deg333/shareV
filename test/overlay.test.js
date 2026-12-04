'use strict';
// Region picker: hovering highlights a window, a plain click captures it, a drag still selects a free region.
const assert = require('assert');
const path = require('path');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  await page.addInitScript(() => {
    window.__done = [];
    window.api = {
      overlayInit: async () => ({ url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', imgW: 1000, wins: [{ x: 100, y: 100, w: 400, h: 300, title: 'Terminal' }, { x: 0, y: 0, w: 1000, h: 600, title: 'Desktop' }] }),
      overlayReady: () => {}, overlayDone: (r) => window.__done.push(r), onOverlayPending: null,
    };
  });
  await page.goto('file://' + path.resolve(__dirname, '../src/overlay/overlay.html'));
  await page.waitForTimeout(300);
  await page.mouse.move(200, 200);
  assert.ok(await page.locator('#hov').isVisible(), 'window highlighted');
  assert.ok((await page.textContent('#lbl')).includes('Terminal'));
  await page.mouse.move(700, 500);
  assert.ok((await page.textContent('#lbl')).includes('Desktop'), 'falls back to the window underneath');
  await page.mouse.move(200, 200); await page.mouse.down(); await page.mouse.up();
  assert.deepStrictEqual(await page.evaluate(() => window.__done[0]), { x: 100, y: 100, w: 400, h: 300 });
  await page.reload(); await page.waitForTimeout(300);
  await page.mouse.move(150, 150); await page.mouse.down(); await page.mouse.move(300, 260); await page.mouse.up();
  assert.deepStrictEqual(await page.evaluate(() => window.__done[0]), { x: 150, y: 150, w: 150, h: 110 });
  await browser.close();
  console.log('overlay tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
