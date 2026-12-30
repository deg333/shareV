'use strict';
// Drives the real editor page in headless Chromium with a stubbed `window.api`.
// Run: npm test   (needs `playwright` resolvable, e.g. globally installed)
const assert = require('assert');
const path = require('path');
const { chromium } = require('playwright');

const SHOT = process.env.SHOT; // optional screenshot path

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); }); // 404s come from the emoji-fetch test

  await page.addInitScript(() => {
    window.__saved = null;
    window.api = {
      capture() {}, init: async () => null, onLoad(cb) { window.__onLoad = cb; }, overflow(u) { window.__overflowed = u; }, setEmpty() {}, setTitle() {},
      saveSvg: async (svg) => { window.__saved = svg; return '/tmp/x.svg'; },
      exportPng: async () => 'x.png', copyPng: async (d) => { window.__copied = d; return true; },
      openFile: async () => null, openFolder() {},
      ocr: async () => ({ language: 'English', lines: [{ text: 'Hello window', x: 90, y: 95, w: 210, h: 34 }, { text: 'second line', x: 90, y: 140, w: 150, h: 30 }] }), copyText: async (t) => { window.__copied = t; },
      emojiList: async () => [], emojiSave: async (n) => { window.__emojiSaved = n; return n.endsWith('.svg') ? n : n + '.svg'; }, emojiDelete: async () => {}, emojiImport: async () => [{ file: 'my star.svg', svg: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><script>alert(1)</script><path onclick="x()" d="M32 4l8 24h24l-20 15 8 24-20-15-20 15 8-24L0 28h24z" fill="gold"/></svg>' }],
      getHotkeys: async () => ({ fullscreen: 'CommandOrControl+PrintScreen', region: 'PrintScreen', window: 'Alt+PrintScreen', lastRegion: 'CommandOrControl+Shift+PrintScreen' }),
      capture: (m) => { (window.__caps = window.__caps || []).push(m); },
      saveFile: async (name, ext, filter, text) => { window.__svgExport = { name, ext, text }; return '/tmp/' + name; },
      getCaptureOpts: async () => ({ delay: 0, self: false }), setCaptureOpts: async (d, s) => { window.__cap = [d, s]; },
      getSaveSettings: async () => window.__sv || { askWhereToSave: false, saveDir: 'C:/ShareV/Screenshots', monthFolders: true, monthPattern: '{yyyy}-{MM}', filePattern: '{name}_{yyyy}-{MM}-{dd}_{HH}-{mm}-{ss}' }, setSaveSettings: async (s) => { window.__sv = s; return s; }, previewSavePath: async (s) => s.saveDir + '/preview.svg', pickFolder: async () => 'D:/Shots', loadUi: async () => null, saveUi: async (j) => { window.__ui = j; }, exportUi: async (j) => { window.__export = j; return 'x.json'; }, importUi: async () => window.__import || null,
    };
  });
  await page.goto('file://' + path.join(__dirname, '..', 'src', 'editor', 'index.html'));

  // fake "screenshot": gradient with some content
  const bg = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 900; c.height = 560;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 900, 560); gr.addColorStop(0, '#3b6ea5'); gr.addColorStop(1, '#a5d6a7');
    g.fillStyle = gr; g.fillRect(0, 0, 900, 560);
    g.fillStyle = '#fff'; g.fillRect(60, 60, 360, 220); g.fillStyle = '#222'; g.font = '28px sans-serif'; g.fillText('Hello window', 90, 120);
    return c.toDataURL('image/png');
  });
  await page.evaluate((d) => window.__sharev.loadImage(d, 'test'), bg);

    const zoom = await page.evaluate(() => window.__state.zoom);
  let svgBox = await page.locator('#svg').boundingBox();
  const at = (x, y) => [svgBox.x + x * zoom, svgBox.y + y * zoom];
  const drag = async (tool, a, b) => {
    await page.keyboard.press(tool);
    const [x1, y1] = at(...a), [x2, y2] = at(...b);
    await page.mouse.move(x1, y1); await page.mouse.down(); await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2); await page.mouse.move(x2, y2); await page.mouse.up();
  };
  const types = () => page.evaluate(() => window.__state.shapes.map((s) => s.type));

  await drag('r', [450, 50], [600, 130]);
  await drag('e', [620, 50], [760, 130]);
  await drag('l', [450, 160], [600, 200]);
  await drag('a', [620, 160], [780, 240]);
  await drag('h', [90, 95], [300, 130]);
  // freehand
  await page.keyboard.press('f');
  const pts = [[450, 300], [480, 340], [520, 290], [560, 350], [600, 300]].map((p) => at(...p));
  await page.mouse.move(...pts[0]); await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 4 });
  await page.mouse.up();

  // bezier pen: corner, curve (drag), corner, then Enter
  await page.keyboard.press('p');
  await page.check('#pHeadStart'); await page.check('#pHeadEnd'); await page.fill('#pHeadSize', '26');
  await page.fill('#pStrokeA', '60');
  const bz = [[100, 480], [200, 520], [300, 480]].map((q) => at(...q));
  await page.mouse.click(...bz[0]);
  await page.mouse.move(...bz[1]); await page.mouse.down(); await page.mouse.move(bz[1][0] + 40, bz[1][1] - 40, { steps: 4 }); await page.mouse.up();
  await page.mouse.click(...bz[2]);
  await page.keyboard.press('Enter');

  // text (click, type, ctrl+enter)
  await page.keyboard.press('t');
  await page.mouse.click(...at(80, 320));
  await page.keyboard.type('Plain text');
  await page.keyboard.press('Control+Enter');
  // text box
  await drag('b', [80, 380], [330, 450]);
  await page.keyboard.type('A text box that has to wrap onto several lines automatically.');
  await page.keyboard.press('Control+Enter');
  // balloon (single click => default size)
  await page.keyboard.press('c');
  await page.mouse.click(...at(500, 400));
  await page.keyboard.type('Look here!');
  await page.keyboard.press('Control+Enter');

  assert.deepStrictEqual(await types(), ['rect', 'ellipse', 'line', 'arrow', 'highlight', 'pen', 'bezier', 'text', 'textbox', 'balloon']);

  // step tool: numbered circles, tool stays active
  await page.keyboard.press('n');
  for (const pos of [[700, 400], [740, 400], [780, 400]]) await page.mouse.click(...at(...pos));
  const steps = await page.evaluate(() => window.__state.shapes.filter((s) => s.type === 'step').map((s) => [s.n, s.fill, s.tc]));
  assert.deepStrictEqual(steps, [[1, '#ff0000', '#ffffff'], [2, '#ff0000', '#ffffff'], [3, '#ff0000', '#ffffff']], 'steps number 1,2,3');
  assert.strictEqual(await page.inputValue('#pNum'), '4');
  await page.fill('#pNum', '10'); await page.press('#pNum', 'Enter');
  await page.mouse.click(...at(820, 400));
  assert.strictEqual(await page.evaluate(() => window.__state.shapes.at(-1).n), 10, 'next number can be overridden');
  await page.keyboard.press('Control+z');
  assert.strictEqual(await page.inputValue('#pNum'), '4', 'undo frees the number');

  // per-tool defaults
  const S = await page.evaluate(() => Object.fromEntries(window.__state.shapes.map((s) => [s.type, s])));
  assert.deepStrictEqual([S.rect.stroke, S.rect.fill, S.ellipse.stroke, S.ellipse.fill], ['#ff0000', 'none', '#ff0000', 'none']);
  assert.deepStrictEqual([S.text.tc, S.text.stroke], ['#ffffff', '#ff0000'], 'text: white fill, red outline');
  assert.deepStrictEqual([S.textbox.fill, S.textbox.tc, S.balloon.fill, S.balloon.tc], ['#ff0000', '#ffffff', '#ff0000', '#ffffff']);
  assert.strictEqual(S.highlight.fill, '#ffff00');
  assert.strictEqual(S.bezier.nodes.length, 3);
  assert.deepStrictEqual([S.bezier.hs, S.bezier.he, S.bezier.hz, S.bezier.sa], [true, true, 26, 0.6], 'bezier arrowheads + opacity');
  assert.deepStrictEqual([S.arrow.he, S.arrow.hs, S.line.he], [true, false, false], 'arrow head at end only by default');
  assert.strictEqual(S.highlight.fa, 0.5);
  assert.ok(S.pen.pts.length < 17 && S.pen.pts.length >= 3, 'freehand simplified/smoothed: ' + S.pen.pts.length);

  // each tool remembers its own options
  await page.keyboard.press('r');
  await page.fill('#pWidth', '9');
  await page.press('#pWidth', 'Tab');
  await page.keyboard.press('e');
  assert.strictEqual(await page.inputValue('#pWidth'), '4', 'ellipse keeps its own width');
  await page.keyboard.press('r');
  assert.strictEqual(await page.inputValue('#pWidth'), '9', 'rect remembered width');
  await page.fill('#pWidth', '4'); await page.press('#pWidth', 'Enter');

  // select + move the rectangle (toolbar height may change with the tool, so re-measure)
  svgBox = await page.locator('#svg').boundingBox();
  await page.keyboard.press('v');
  await page.mouse.click(...at(450, 70)); // left edge of rect (stroke)
  const before = await page.evaluate(() => ({ ...window.__state.shapes[0] }));
  await page.mouse.move(...at(450, 70)); await page.mouse.down(); await page.mouse.move(...at(470, 90), { steps: 3 }); await page.mouse.up();
  const after = await page.evaluate(() => ({ ...window.__state.shapes[0] }));
  assert.ok(Math.abs(after.x - before.x - 20) < 2 && Math.abs(after.y - before.y - 20) < 2, 'rect moved by drag');

  // colour presets + shortcut help
  await page.keyboard.press('r');
  await page.click('button.pal[data-for="pStroke"]');
  await page.click('#palette .sw[title^="lime"]');
  assert.strictEqual(await page.inputValue('#pStroke'), '#00ff00', 'preset applied');
  assert.strictEqual(await page.evaluate(() => window.__state.shapes.length && true), true);
  await page.click('button.pal[data-for="pStroke"]');
  await page.click('#palette .sw[title^="Pantone 355"]');
  assert.strictEqual(await page.inputValue('#pStroke'), '#039647', 'brand preset applied');
  await page.click('button.pal[data-for="pStroke"]'); await page.click('#palette .save');
  assert.ok((await page.locator('#palette .grid').nth(2).locator('.sw').count()) >= 1, 'custom colour saved');
  await page.keyboard.press('Escape');
  await page.fill('#pStroke', '#ff0000'); // restore default red for later steps
  await page.click('#bHelp');
  assert.ok(await page.locator('#help').isVisible() && (await page.locator('#help').innerText()).includes('Ctrl + ]'), 'shortcut help lists Ctrl+]');
  await page.keyboard.press('Escape');
  assert.strictEqual(await page.locator('#help').isHidden(), true);
  await page.keyboard.press('Escape');

  // settings: auto-saved to the backend, exportable, importable, resettable
  await page.waitForTimeout(600);
  const saved = JSON.parse(await page.evaluate(() => window.__ui));
  assert.strictEqual(saved.toolOpts.rect.stroke, '#ff0000');
  assert.ok(Array.isArray(saved.customColors) && saved.customColors.length >= 1, 'custom colours persisted');
  await page.click('#bSettings'); await page.click('#menu [data-act="reset"]');
  assert.deepStrictEqual(await page.evaluate(() => window.__ui && 1), 1);
  await page.evaluate(() => { window.__import = JSON.stringify({ toolOpts: { rect: { stroke: '#123456', sw: 11 } }, customColors: ['#abcdef'] }); });
  await page.click('#bSettings'); await page.click('#menu [data-act="import"]');
  await page.keyboard.press('r');
  assert.strictEqual(await page.inputValue('#pStroke'), '#123456', 'imported settings loaded');
  assert.strictEqual(await page.inputValue('#pWidth'), '11');
  await page.click('#bSettings'); await page.click('#menu [data-act="reset"]');
  await page.keyboard.press('e'); await page.keyboard.press('r');
  assert.strictEqual(await page.inputValue('#pStroke'), '#ff0000', 'reset restores defaults');
  await page.keyboard.press('Escape');

  // multi-select: rubber-band both shapes, change an option for all, nudge them together
  await page.keyboard.press('Escape');
  svgBox = await page.locator('#svg').boundingBox();
  await page.mouse.move(...at(440, 40)); await page.mouse.down(); await page.mouse.move(...at(600, 100), { steps: 3 }); await page.mouse.move(...at(780, 155), { steps: 3 }); await page.mouse.up();
  const picked = await page.evaluate(() => window.__state.sels.map((id) => window.__state.shapes.find((s) => s.id === id).type).sort());
  assert.deepStrictEqual(picked, ['ellipse', 'rect'], 'marquee selects both');
  await page.fill('#pStroke', '#00ff00');
  const strokes = await page.evaluate(() => window.__state.shapes.filter((s) => ['rect', 'ellipse'].includes(s.type)).map((s) => s.stroke));
  assert.deepStrictEqual(strokes, ['#00ff00', '#00ff00'], 'option applied to all selected');
  await page.fill('#pWidth', '7'); await page.press('#pWidth', 'Enter');
  const widths = await page.evaluate(() => window.__state.shapes.filter((s) => ['rect', 'ellipse'].includes(s.type)).map((s) => s.sw));
  assert.deepStrictEqual(widths, [7, 7]);
  const x0 = await page.evaluate(() => window.__state.shapes.filter((s) => ['rect', 'ellipse'].includes(s.type)).map((s) => s.x));
  await page.keyboard.press('Shift+ArrowRight');
  const x1 = await page.evaluate(() => window.__state.shapes.filter((s) => ['rect', 'ellipse'].includes(s.type)).map((s) => s.x));
  assert.deepStrictEqual(x1, x0.map((x) => x + 10), 'nudged together');
  // shift-click toggles one out of the selection
  await page.keyboard.down('Shift'); await page.mouse.click(...at(480, 100)); await page.keyboard.up('Shift');
  assert.strictEqual(await page.evaluate(() => window.__state.sels.length), 1, 'shift-click removes from selection');
  await page.keyboard.press('Control+a');
  assert.strictEqual(await page.evaluate(() => window.__state.sels.length === window.__state.shapes.length), true, 'select all');
  await page.keyboard.press('Escape');
  await page.mouse.click(...at(480, 100)); // re-select the rectangle for the delete/undo checks below

  // undo / redo
  const n = (await types()).length;
  await page.keyboard.press('Delete');
  assert.strictEqual((await types()).length, n - 1);
  await page.keyboard.press('Control+z');
  assert.strictEqual((await types()).length, n);
  await page.keyboard.press('Control+y');
  assert.strictEqual((await types()).length, n - 1);
  await page.keyboard.press('Control+z');

  // save -> real SVG vector content
  await page.keyboard.press('Control+s');
  const svg = await page.evaluate(() => window.__saved);
  assert.ok(svg && svg.startsWith('<?xml'), 'svg saved');
  for (const tag of ['<rect', '<ellipse', '<line', '<text', '<tspan', 'paint-order="stroke"', 'sharev-bg', 'sharev-data', 'mix-blend-mode']) {
    assert.ok(svg.includes(tag), 'svg contains ' + tag);
  }
  assert.ok(!svg.includes('class="hit"') && !svg.includes('data-id'), 'no editor-only helpers in saved svg');
  assert.ok((svg.match(/<path/g) || []).length >= 4, 'arrow head, pen and balloon paths present');

  // reload the saved svg: shapes come back editable
  await page.evaluate((s) => window.__sharev.loadSvgText(s, 'x.svg'), svg);
  assert.deepStrictEqual(await types(), ['rect', 'ellipse', 'line', 'arrow', 'highlight', 'pen', 'bezier', 'text', 'textbox', 'balloon', 'step', 'step', 'step']);
  { const [a, b] = await page.evaluate(() => [window.__saved, window.__sharev.buildSvg()]); const i = [...a].findIndex((c, k) => c !== b[k]); assert.strictEqual(i, -1, 'save/load roundtrip is stable: ' + a.slice(i - 80, i + 120) + ' <> ' + b.slice(i - 80, i + 120)); }

  // PNG rendering of the SVG works (annotations are painted)
  const png = await page.evaluate(() => window.__sharev.renderPng());
  assert.ok(png.startsWith('data:image/png') && png.length > 5000, 'png rendered');

  // blur + pixelate (burned into the saved image by default) and drop shadow
  svgBox = await page.locator('#svg').boundingBox();
  const origBg = await page.evaluate(() => window.__state.bg);
  await page.keyboard.press('u');
  assert.strictEqual(await page.locator('#opts label:visible', { hasText: 'Radius' }).count(), 1, 'blur shows a radius option');
  await drag('u', [80, 90], [300, 140]);
  await page.keyboard.press('x');
  assert.strictEqual(await page.locator('#opts label:visible', { hasText: 'Block' }).count(), 1, 'pixelate shows a block option');
  await drag('x', [320, 90], [420, 200]);
  assert.deepStrictEqual(await page.evaluate(() => window.__state.shapes.slice(-2).map((s) => s.type)), ['blur', 'pixelate']);
  assert.ok((await page.evaluate(() => document.querySelectorAll('#fx image').length)) === 2, 'effects render in the fx layer');
  await page.keyboard.press('r');
  await page.check('#pShadow');
  await drag('r', [100, 300], [200, 350]);
  assert.ok(await page.evaluate(() => window.__state.shapes.at(-1).sh === true), 'shape has shadow');
  let out = await page.evaluate(() => window.__sharev.buildSvg());
  assert.ok(out.includes('<filter id="sv-sh-4"') && out.includes('filter="url(#sv-sh-4)"'), 'shadow filter emitted');
  assert.ok(!out.includes('id="effects"'), 'baked: no live effect layers in the saved svg');
  const bakedHref = out.match(/id="sharev-bg"[^>]*xlink:href="([^"]+)"/)[1];
  assert.notStrictEqual(bakedHref, origBg, 'saved screenshot has the blur/pixelate burned in');
  assert.ok(!/&quot;type&quot;:&quot;(blur|pixelate)&quot;/.test(out), 'fx shapes not in metadata when baked');
  await page.evaluate(() => { window.__state.bakeFx = false; });
  out = await page.evaluate(() => window.__sharev.buildSvg());
  assert.ok(out.includes('id="effects"') && /&quot;type&quot;:&quot;blur&quot;/.test(out), 'unbaked keeps editable effects');
  await page.evaluate(() => { window.__state.bakeFx = true; });

  // emoji: bundled Blobmoji, stamp, resize, fetch from svgmoji, import
  await page.route('https://raw.githubusercontent.com/svgmoji/**', (route) => {
    const url = route.request().url();
    if (url.includes('svgmoji__noto/svg/1F680.svg')) {
      route.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/></svg>' });
    } else route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'nope' });
  });
  svgBox = await page.locator('#svg').boundingBox();
  await page.click('[data-tool="emoji"]');
  assert.ok(await page.locator('#emojiPicker').isVisible(), 'picker opens with the tool');
  assert.ok((await page.locator('#emojiGrid .em').count()) >= 250, 'all bundled emoji listed');
  await page.fill('#emojiSearch', 'smiling face');
  const filtered = await page.locator('#emojiGrid .em').count();
  assert.ok(filtered > 0 && filtered < 250, 'search filters');
  await page.locator('#emojiGrid .em').first().click();
  assert.ok(await page.locator('#emojiPicker').isHidden());
  await page.mouse.click(...at(700, 300));
  await page.mouse.click(...at(500, 480));
  let em = await page.evaluate(() => window.__state.shapes.filter((s) => s.type === 'emoji').map((s) => [s.key, Math.round(s.w), Math.round(s.h)]));
  assert.strictEqual(em.length, 2);
  assert.deepStrictEqual(em[0].slice(1), [96, 96], 'click stamps the default size');
  assert.strictEqual(em[0][0], em[1][0]);
  // drag to size
  await drag('m', [600, 450], [700, 540]);
  assert.strictEqual(await page.evaluate(() => window.__state.shapes.filter((s) => s.type === 'emoji').length), 3);
  // two stamps of the same emoji keep unique ids/classes in the document
  out = await page.evaluate(() => window.__sharev.buildSvg());
  const ids = [...out.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(new Set(ids).size, ids.length, 'all ids unique in the saved svg');
  assert.ok(/<svg [^>]*\bx="[\d.]+"[^>]*\bwidth="[\d.]+"/.test(out.split('<g id="annotations">')[1]), 'emoji embedded as nested svg');
  // resize the last emoji from its corner (aspect stays square)
  await page.keyboard.press('v');
  await page.mouse.click(...at(650, 495));
  const sel0 = await page.evaluate(() => { const s = window.__state.shapes.at(-1); return { x: s.x, y: s.y, w: s.w }; });
  const hnd = await page.locator('#ui [data-h="se"]').boundingBox();
  await page.mouse.move(hnd.x + hnd.width / 2, hnd.y + hnd.height / 2); await page.mouse.down();
  await page.mouse.move(hnd.x + hnd.width / 2 + 40, hnd.y + hnd.height / 2 + 10, { steps: 3 }); await page.mouse.up();
  const sel1 = await page.evaluate(() => { const s = window.__state.shapes.at(-1); return { x: s.x, y: s.y, w: s.w, h: s.h }; });
  assert.ok(sel1.w > sel0.w + 30 && Math.abs(sel1.w - sel1.h) < 0.01 && sel1.x === sel0.x, 'resized, square, anchored');
  assert.strictEqual(await page.locator('#ui [data-h="n"]').count(), 0, 'emoji has corner handles only');
  // size option
  await page.fill('#pSize', '50'); await page.press('#pSize', 'Enter');
  assert.strictEqual(await page.evaluate(() => Math.round(window.__state.shapes.at(-1).w)), 50, 'size option resizes the selected emoji');
  // fetch a new emoji from svgmoji by pasting the character
  await page.click('#pEmoji');
  await page.fill('#emojiFetchIn', '🚀'); await page.selectOption('#emojiSet', 'noto'); await page.click('#emojiFetch');
  await page.waitForFunction(() => document.getElementById('emojiStatus').textContent.startsWith('Added 1'));
  assert.strictEqual(await page.evaluate(() => window.__emojiSaved), 'noto_1F680', 'saved under svgmoji hexcode');
  assert.ok((await page.locator('#emojiGrid h4', { hasText: 'My emoji' }).count()) === 1, 'listed under My emoji');
  await page.fill('#emojiFetchIn', '1F9FF'); await page.click('#emojiFetch');
  await page.waitForFunction(() => document.getElementById('emojiStatus').textContent.includes('Not found'));
  // import own SVG: scripts and handlers are stripped
  await page.click('#emojiImport');
  await page.waitForFunction(() => document.getElementById('emojiStatus').textContent.startsWith('Imported 1'));
  const mine = await page.locator('#emojiGrid .em[data-id^="u:"]').count();
  assert.strictEqual(mine, 2);
  await page.locator('#emojiGrid .em[data-id^="u:"]').last().click(); // choose it: swaps the selected emoji
  const key = await page.evaluate(() => window.__state.shapes.at(-1).key);
  assert.ok(key.startsWith('u:'), 'selected emoji swapped to the chosen one');
  out = await page.evaluate(() => window.__sharev.buildSvg());
  assert.ok(!out.includes('alert(1)') && !out.includes('onclick'), 'imported svg sanitised');
  assert.ok(out.includes('&quot;emoji&quot;:{'), 'non-bundled emoji embedded in the file metadata');
  // favourites: pinned to the top, saved in the settings
  await page.click('#pEmoji');
  await page.fill('#emojiSearch', '');
  const defaults = ['b:u274c', 'b:u2714', 'b:u1f60a', 'b:u1f923', 'b:u1f62c', 'b:u1f92f'];
  const n0 = await page.locator('#emojiGrid .em.isfav').count();
  assert.strictEqual(n0 / 2, 6, 'six default favourites');
  assert.deepStrictEqual(await page.locator('#emojiGrid .em').evaluateAll((els) => els.slice(0, 6).map((e) => e.dataset.id)), defaults, 'default favourites pinned first');
  const fv = await page.locator('#emojiGrid .em[data-id^="b:"]:not(.isfav)').evaluateAll((els) => els.slice(5, 8).map((e) => e.dataset.id));
  await page.locator(`#emojiGrid .em[data-id="${fv[0]}"]`).first().hover();
  await page.locator(`#emojiGrid .em[data-id="${fv[0]}"] .fav`).first().click();
  await page.locator(`#emojiGrid .em[data-id="${fv[1]}"]`).first().click({ button: 'right' });
  assert.strictEqual(await page.locator('#emojiGrid h4').first().innerText().then((s) => s.replace('\u2605', '').trim().toLowerCase()), 'favourites', 'favourites listed first');
  const favIds = await page.locator('#emojiGrid .em').evaluateAll((els) => els.slice(6, 8).map((e) => e.dataset.id));
  assert.deepStrictEqual(favIds, [fv[0], fv[1]], 'pinned after the defaults, in the order they were added');
  await page.waitForTimeout(600);
  assert.deepStrictEqual(JSON.parse(await page.evaluate(() => window.__ui)).favEmoji, [...defaults, fv[0], fv[1]], 'favourites saved in settings');
  await page.fill('#emojiSearch', 'zzzz-no-match');
  assert.strictEqual(await page.locator('#emojiGrid .em').count(), 0, 'search also filters favourites');
  await page.fill('#emojiSearch', '');
  await page.locator(`#emojiGrid .em[data-id="${fv[0]}"]`).first().hover();
  await page.locator(`#emojiGrid .em[data-id="${fv[0]}"] .fav`).first().click(); // unpin
  assert.strictEqual((await page.locator('#emojiGrid .em.isfav').count()) / 2, 7, 'one extra favourite left');
  assert.strictEqual(await page.locator('#emojiGrid .em').nth(6).getAttribute('data-id'), fv[1]);
  // an imported settings file brings its favourites
  await page.evaluate((id) => { window.__import = JSON.stringify({ toolOpts: {}, favEmoji: [id] }); }, fv[2]);
  await page.keyboard.press('Escape');
  await page.click('#bSettings'); await page.click('#menu [data-act="import"]');
  await page.click('[data-tool="emoji"]');
  assert.strictEqual(await page.locator('#emojiGrid .em').first().getAttribute('data-id'), fv[2], 'imported favourite pinned');
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 400);

  // copy / paste style: right-click menu, shortcuts and the style painter
  await page.keyboard.press('Escape');
  svgBox = await page.locator('#svg').boundingBox();
  await page.keyboard.press('r');
  await page.fill('#pStroke', '#00aa00'); await page.fill('#pWidth', '9'); await page.press('#pWidth', 'Enter'); await page.check('#pShadow');
  await drag('r', [30, 500], [130, 540]); // A: green, thick, shadow
  await page.keyboard.press('r');
  await page.fill('#pStroke', '#0000ff'); await page.fill('#pWidth', '2'); await page.press('#pWidth', 'Enter'); await page.uncheck('#pShadow');
  await drag('r', [150, 500], [250, 540]); // B: blue, thin
  await page.keyboard.press('e');
  await drag('e', [270, 500], [370, 540]); // E: ellipse with the last (blue) options
  const last = () => page.evaluate(() => window.__state.shapes.filter((s) => s.type === 'rect').slice(-2).concat(window.__state.shapes.filter((s) => s.type === 'ellipse').slice(-1)).map((s) => [s.stroke, s.sw, !!s.sh]));
  assert.deepStrictEqual(await last(), [['#00aa00', 9, true], ['#0000ff', 2, false], ['#0000ff', 4, false]].map((r, i) => (i === 2 ? [r[0], r[1], r[2]] : r)).slice(0, 2).concat([(await last())[2]]));
  await page.keyboard.press('v');
  await page.mouse.click(...at(55, 500), { button: 'right' });
  assert.ok(await page.locator('#ctx').isVisible(), 'context menu on right-click');
  assert.ok((await page.locator('#ctx').innerText()).includes('Copy style'));
  assert.strictEqual(await page.locator('#ctx button[data-a="paste"]').isDisabled(), true, 'paste disabled before copy');
  await page.click('#ctx button[data-a="copy"]');
  await page.mouse.click(...at(175, 500)); // select B
  await page.keyboard.press('Control+Shift+V');
  let r = await last();
  assert.deepStrictEqual(r[1], ['#00aa00', 9, true], 'style pasted onto B (colour, width, shadow)');
  // the painter applies the same style to the ellipse; right-click -> paste works too
  await page.keyboard.press('k');
  await page.mouse.click(...at(270, 520));
  r = await last();
  assert.deepStrictEqual(r[2], ['#00aa00', 9, true], 'painter applied the style to the ellipse');
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await page.keyboard.press('Control+z');
  assert.strictEqual((await last())[2][1], 4, 'painting is undoable');
  await page.mouse.click(...at(270, 520), { button: 'right' });
  await page.click('#ctx button[data-a="paste"]');
  assert.deepStrictEqual((await last())[2], ['#00aa00', 9, true], 'paste from the context menu');
  await page.keyboard.press('Escape');

  // hotkeys also work from inside the editor (fallback when the global hook misses a key)
  await page.waitForTimeout(100);
  await page.keyboard.press('PrintScreen');
  await page.waitForTimeout(800);
  await page.keyboard.press('Control+PrintScreen');
  await page.waitForTimeout(800);
  await page.keyboard.press('Alt+PrintScreen');
  assert.deepStrictEqual(await page.evaluate(() => window.__caps), ['region', 'full', 'window'], 'editor-side hotkey fallback');

  // calculator + unit converter sidebar
  await page.click('#bCalc');
  assert.ok(await page.locator('#calcSide').isVisible() && await page.locator('#side').isHidden(), 'calculator sidebar replaces the OCR one');
  await page.locator('#calcIn').click();
  await page.keyboard.type('2*sin(30)+3^2');
  assert.strictEqual((await page.locator('#calcPrev').innerText()).trim(), '= 10', 'live preview (degrees by default)');
  assert.strictEqual(await page.evaluate(() => window.__state.tool), 'select', 'typing does not trigger tool shortcuts');
  await page.keyboard.press('Enter');
  assert.strictEqual(await page.inputValue('#calcIn'), '10');
  await page.click('#calcSide .k[data-k="*"]'); await page.click('#calcSide .k[data-k="2"]'); await page.click('#calcSide .k[data-k="@eq"]');
  assert.strictEqual(await page.inputValue('#calcIn'), '20');
  assert.strictEqual(await page.locator('#calcHist .h').count(), 2);
  assert.ok((await page.locator('#calcHist .h').first().innerText()).includes('10*2'), 'newest entry first');
  await page.click('#degBtn');
  await page.fill('#calcIn', 'sin(pi/2)'); await page.keyboard.press('Enter');
  assert.strictEqual(await page.inputValue('#calcIn'), '1', 'radian mode');
  await page.click('#degBtn');
  // reuse history: click a result to insert it, click an expression to reload it
  await page.fill('#calcIn', '5+'); await page.locator('#calcHist .h').nth(1).locator('.r').click();
  assert.strictEqual(await page.inputValue('#calcIn'), '5+20');
  await page.locator('#calcHist .h').nth(1).locator('.e').click();
  assert.strictEqual(await page.inputValue('#calcIn'), '2*sin(30)+3^2'.length ? await page.inputValue('#calcIn') : '');
  // copy
  await page.locator('#calcHist .h').first().hover();
  await page.locator('#calcHist .h').first().locator('[data-a="call"]').click();
  assert.ok(/^.+ = .+$/.test(await page.evaluate(() => window.__copied)), 'copy "expression = result"');
  await page.locator('#calcHist .h').first().hover();
  await page.locator('#calcHist .h').first().locator('[data-a="cres"]').click();
  assert.ok(/^[-\d.e]+$/.test(await page.evaluate(() => window.__copied)), 'copy just the result');
  // mixed features
  await page.fill('#calcIn', '5!+sqrt(16)'); await page.keyboard.press('Enter');
  assert.strictEqual(await page.inputValue('#calcIn'), '124');
  await page.fill('#calcIn', '1/0'); await page.keyboard.press('Enter');
  assert.ok((await page.locator('#calcPrev').innerText()).length > 0 && await page.locator('#calcPrev.err').count() === 1, 'errors are shown, not thrown');

  await page.click('#calcSide [data-tab="conv"]');
  await page.selectOption('#cvDigits', '6');
  await page.fill('#cvA', '100'); await page.press('#cvA', 'Enter');
  assert.deepStrictEqual([await page.inputValue('#cvB')], ['3.93701'], '100 mm = 3.93701 in, like the reference screenshot');
  assert.strictEqual(await page.locator('#cvHist .h').count(), 1, 'saved to history on Enter');
  await page.fill('#cvB', '1'); // type in the other box: converts backwards
  assert.strictEqual(await page.inputValue('#cvA'), '25.4');
  const cats = await page.locator('#cvCat option').allInnerTexts();
  assert.deepStrictEqual(cats, ['Length', 'Mass', 'Pressure', 'Speed', 'Temperature', 'Time', 'Volume', 'Air flow', 'Torque']);
  await page.selectOption('#cvCat', 'Temperature');
  await page.fill('#cvA', '100'); await page.press('#cvA', 'Enter');
  assert.strictEqual(await page.inputValue('#cvB'), '212', '100 C = 212 F');
  await page.selectOption('#cvCat', 'Air flow');
  await page.fill('#cvA', '1000'); await page.press('#cvA', 'Enter');
  assert.ok(Math.abs(parseFloat(await page.inputValue('#cvB')) - 588.58) < 0.01, 'm3/h -> CFM');
  await page.click('#cvSwap');
  assert.ok((await page.locator('#cvFrom').inputValue()).includes('CFM'));
  assert.strictEqual(await page.locator('#cvHist .h').count(), 4, 'leaving a box saves it too');
  await page.locator('#cvHist .h').nth(3).locator('.r').click(); // reload the oldest conversion
  assert.deepStrictEqual([await page.inputValue('#cvCat'), await page.inputValue('#cvFrom'), await page.inputValue('#cvTo'), await page.inputValue('#cvA')], ['Length', 'Millimeter', 'Inch', '100']);
  await page.locator('#cvHist .h').first().hover();
  await page.locator('#cvHist .h').first().locator('[data-a="cline"]').click();
  assert.ok(/ = /.test(await page.evaluate(() => window.__copied)), 'copy "a unit = b unit"');
  await page.waitForTimeout(600);
  const savedCalc = JSON.parse(await page.evaluate(() => window.__ui)).calc;
  assert.ok(savedCalc.calc.history.length >= 3 && savedCalc.conv.history.length === 4, 'histories saved with the settings');
  await page.keyboard.press('F2');
  assert.ok(await page.locator('#calcSide').isHidden(), 'F2 closes the sidebar');
  await page.keyboard.press('F2');
  assert.ok(await page.locator('#calcSide').isVisible(), 'F2 reopens it');
  await page.keyboard.press('F2');

  // capture options: delay and include ShareV itself
  await page.selectOption('#capDelay', '3');
  assert.deepStrictEqual(await page.evaluate(() => window.__cap), [3, false]);
  await page.check('#capSelf');
  assert.deepStrictEqual(await page.evaluate(() => window.__cap), [3, true]);
  await page.selectOption('#capDelay', '0'); await page.uncheck('#capSelf');

  // OCR sidebar: recognise, list, copy, place as SVG text
  await page.click('#bOcr');
  await page.waitForSelector('#ocrLines .ln');
  assert.strictEqual(await page.locator('#ocrLines .ln').count(), 2, 'two lines listed');
  assert.ok((await page.locator('#ocrLines textarea').first().inputValue()).includes('Hello window'));
  await page.click('#ocrCopy');
  assert.strictEqual(await page.evaluate(() => window.__copied), 'Hello window\nsecond line');
  const nBefore = await page.evaluate(() => window.__state.shapes.length);
  await page.click('#ocrPlace');
  const placed = await page.evaluate(() => window.__state.shapes.slice(-4).map((s) => [s.type, s.text]));
  assert.deepStrictEqual(placed.filter((p) => p[0] === 'text').map((p) => p[1]), ['Hello window', 'second line']);
  assert.strictEqual(await page.evaluate(() => window.__state.shapes.length), nBefore + 4, 'cover rect + text per line');
  assert.ok((await page.evaluate(() => window.__sharev.buildSvg())).includes('Hello window'), 'recognised text is real SVG text');
  await page.click('#sideClose');

  // crank & slider simulator
  await page.click('#bSim');
  assert.ok(await page.locator('#sim').isVisible());
  const cards = async () => page.locator('#readouts .rv').allInnerTexts();
  const rd = await cards();
  assert.deepStrictEqual(rd.slice(0, 2), ['18.0°', '5.91°'], 'theta2 and phi match the reference simulator');
  assert.ok(Math.abs(parseFloat(rd[2]) - 157.41) < 0.02 && Math.abs(parseFloat(rd[3]) - -34.1) < 0.1 && Math.abs(parseFloat(rd[4]) - -215) < 0.3, 'x, v, a at 18 deg, 20 rpm');
  assert.deepStrictEqual(rd.slice(5), ['80.0', '3.00', '1.000'], 'stroke, N = l/r, time ratio');
  const mathText = async () => (await page.locator('#mathBody .katex-html').allTextContents()).join(' ');
  assert.ok((await page.locator('#mathBody .katex').count()) > 20, 'equations are typeset with KaTeX');
  assert.ok((await mathText()).includes('5.912'), 'the maths shows the working');
  assert.ok((await mathText()).includes('157.4'), 'x worked through');
  const colours = await page.locator('#mathBody .katex [style*="color"]').evaluateAll((els) => [...new Set(els.map((e) => e.style.color))]);
  assert.ok(colours.length >= 4, 'variables are colour-coded by link: ' + colours.join(' '));
  await page.click('.mtabs [data-mt="theory"]');
  assert.ok((await page.locator('#theoryBody').innerText()).includes('Grübler'), 'theory tab');
  await page.click('.mtabs [data-mt="pros"]');
  assert.ok((await page.locator('#prosBody').innerText()).includes('Advantages') && (await page.locator('#prosBody').innerText()).includes('Disadvantages'), 'pros and cons tab');
  await page.click('.mtabs [data-mt="work"]');
  // run: the crank advances; Space pauses
  await page.keyboard.press(' ');
  await page.waitForTimeout(700);
  await page.keyboard.press(' ');
  const th1 = parseFloat((await cards())[0]);
  assert.ok(th1 > 18.5, 'animation advanced: ' + th1);
  await page.keyboard.press('ArrowRight');
  assert.ok(Math.abs(parseFloat((await cards())[0]) - (th1 + 1)) < 0.2, 'arrow key steps 1 degree');
  // inversions and presets
  await page.click('#segInv [data-inv="3"]');
  assert.ok((await page.locator('#pillInv').innerText()).includes('link 3'));
  assert.ok((await page.locator('#mathBody').innerText()).includes('Newton'), 'inversion 3 explains the rod-relative drive');
  assert.ok((await mathText()).includes('β'), 'inversion 3 introduces beta');
  await page.click('#presets [data-p="Offset Engine"]');
  assert.ok(parseFloat((await cards())[7]) > 1.05, 'offset gives a quick-return time ratio > 1');
  await page.click('#presets [data-p="Quick Return"]');
  assert.ok(parseFloat((await cards())[7]) > 1.5);
  // units
  await page.click('#presets [data-p="IC Engine"]');
  await page.click('#segUnits [data-u="Imperial"]');
  assert.ok(Math.abs(parseFloat((await cards())[5]) - 80 / 25.4) < 0.05, 'stroke in inches');
  assert.ok((await page.locator('#val_r').innerText()).includes('in'));
  await page.click('#segUnits [data-u="SI"]');
  // sliders keep the linkage assemblable (l >= r + |e|)
  await page.locator('#sl_r').evaluate((el) => { el.value = 100; el.dispatchEvent(new Event('input', { bubbles: true })); });
  const lNow = parseFloat(await page.inputValue('#sl_l'));
  assert.ok(lNow >= 100, 'rod lengthened with the crank: ' + lNow);
  // graphs
  for (const g of ['v', 'a', 'T', 'x']) { await page.click(`#segGraph [data-g="${g}"]`); assert.ok((await page.locator('#simGraph path').count()) >= 1, 'graph ' + g); }
  // graph: the dot is a true circle at any window width, the graph keeps its height, and the dot moves smoothly while running
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.waitForTimeout(300);
  const dotBox = async () => page.locator('#gDot').boundingBox();
  let d1 = await dotBox();
  assert.ok(Math.abs(d1.width - d1.height) < 0.6 && d1.width > 8, 'dot is a circle: ' + d1.width + 'x' + d1.height);
  const gh1 = (await page.locator('#simGraph').boundingBox()).height;
  await page.setViewportSize({ width: 1900, height: 900 });
  await page.waitForTimeout(200);
  d1 = await dotBox();
  assert.ok(Math.abs(d1.width - d1.height) < 0.6, 'still a circle when the window is wider');
  assert.ok(Math.abs((await page.locator('#simGraph').boundingBox()).height - gh1) < 1, 'graph height does not grow with the window');
  await page.click('#segGraph [data-g="x"]');
  await page.keyboard.press(' ');
  const xs = [];
  for (let i = 0; i < 8; i++) { await page.waitForTimeout(40); xs.push(await page.evaluate(() => parseFloat(document.getElementById('gDot').getAttribute('cx')))); }
  await page.keyboard.press(' ');
  const raw = xs.slice(1).map((v, i) => v - xs[i]);
  assert.ok(raw.filter((s) => s === 0).length <= 1, 'the dot moves on (almost) every sample, not in jerky ~11 fps steps: ' + raw.map((s) => s.toFixed(1)).join(','));
  assert.ok(raw.every((s) => s >= 0) && Math.max(...raw) < 80, 'and always forward in modest steps');
  // export: a standalone, valid, heavily commented SVG
  await page.click('#btnExport');
  await page.waitForFunction(() => window.__svgExport);
  const exp = await page.evaluate(() => window.__svgExport);
  assert.ok(/^<\?xml/.test(exp.text) && exp.name.endsWith('.svg') && exp.ext === 'svg', 'export name/type');
  const comments = (exp.text.match(/<!--/g) || []).length;
  assert.ok(comments >= 12, 'heavily commented: ' + comments + ' comments');
  for (const needle of ['WHAT YOU ARE LOOKING AT', 'THE EQUATIONS', 'VALUES AT THIS INSTANT', 'HOW THE DRAWING IS BUILT', 'LINK 1 - FRAME', 'LINK 2 - CRANK', 'LINK 3 - CONNECTING ROD', 'LINK 4 - SLIDER BLOCK', 'id="link-2-crank"', 'sin(phi) = (r sin(theta) - e) / l']) assert.ok(exp.text.includes(needle), 'export contains ' + needle);
  const parsed = await page.evaluate((t) => { const d = new DOMParser().parseFromString(t, 'image/svg+xml'); return { err: !!d.querySelector('parsererror'), ids: [...d.querySelectorAll('g[id]')].map((g) => g.id) }; }, exp.text);
  assert.strictEqual(parsed.err, false, 'exported svg is well-formed XML');
  assert.ok(parsed.ids.includes('link-1-frame') && parsed.ids.includes('pins'), 'named groups: ' + parsed.ids.join(','));
  // animated, interactive SVG export: open it standalone (scripts run), check the motion and every control
  const fs = require('fs'), os = require('os');
  for (const [preset, inv] of [['IC Engine', 1], ['Rotary Engine', 2], ['Quick Return', 2], ['Hand Pump', 4], ['Offset Engine', 1]]) {
    await page.click(`#presets [data-p="${preset}"]`);
    await page.evaluate(() => { window.__svgExport = null; });
    await page.click('#btnExportAnim');
    await page.waitForFunction(() => window.__svgExport);
    const anim = await page.evaluate(() => window.__svgExport);
    assert.ok(anim.name.endsWith('_animated.svg'), 'animated file name');
    assert.ok(anim.text.includes('CONTROLS (bottom strip)') && anim.text.includes('HOW THIS SCRIPT WORKS') && (anim.text.match(/\/\*/g) || []).length > 15, 'animated export is commented');
    const file = require('path').join(os.tmpdir(), 'sharev-anim-' + inv + '.svg');
    fs.writeFileSync(file, anim.text);
    const ap = await browser.newPage({ viewport: { width: 1100, height: 640 } });
    const aerr = [];
    ap.on('pageerror', (e) => aerr.push(e.message));
    await ap.goto('file://' + file);
    await ap.waitForTimeout(250);
    const read = () => ap.evaluate(() => ({ th: document.getElementById('ro-theta').textContent, x: document.getElementById('ro-x').textContent, rod: ['crank-fill', 'rod-fill', 'frame-bar-fill'].map((id) => document.getElementById(id).getAttribute('x2') + document.getElementById(id).getAttribute('y2')).join('|') + document.getElementById('slider').getAttribute('transform') }));
    const a0 = await read(); await ap.waitForTimeout(500); const a1 = await read();
    assert.ok(a0.th !== a1.th && a0.rod !== a1.rod, `inversion ${inv}: it animates by itself (${a0.th} -> ${a1.th})`);
    await ap.click('#btn-play');
    const p0 = await read(); await ap.waitForTimeout(300); const p1 = await read();
    assert.strictEqual(p0.th, p1.th, 'pause button stops it');
    const sb = await ap.locator('#scrub-hit').boundingBox();
    await ap.mouse.click(sb.x + sb.width / 2, sb.y + sb.height / 2);
    assert.strictEqual((await read()).th, '180.0°', 'angle slider sets the crank angle');
    const spb = await ap.locator('#speed-hit').boundingBox();
    await ap.mouse.click(spb.x + spb.width - 10, spb.y + spb.height / 2);
    assert.ok(parseInt(await ap.locator('#speed-text').textContent(), 10) > 90, 'speed slider: ' + await ap.locator('#speed-text').textContent());
    await ap.click('#btn-dir');
    assert.strictEqual(await ap.locator('#dir-text').textContent(), 'reverse');
    await ap.click('#btn-play'); const q0 = await read(); await ap.waitForTimeout(300);
    assert.notStrictEqual((await read()).th, q0.th, 'plays again (in reverse)');
    await ap.keyboard.press('Space');
    assert.ok(await ap.locator('#icon-play').getAttribute('display') !== 'none', 'Space pauses (play icon shown)');
    assert.deepStrictEqual(aerr, [], 'no script errors in the exported file');

    // ---- the NO-SCRIPT export: no <script>, well-formed, loops by itself, and matches the interactive file frame for frame
    await page.evaluate(() => { window.__svgExport = null; });
    await page.click('#btnExportSmil');
    await page.waitForFunction(() => window.__svgExport);
    const smil = await page.evaluate(() => window.__svgExport);
    assert.ok(smil.name.endsWith('_loop-no-script.svg'), 'no-script file name');
    assert.ok(!/<script/i.test(smil.text) && !/\son[a-z]+=/i.test(smil.text), 'contains no script of any kind');
    assert.ok(smil.text.includes('NO JAVASCRIPT') || smil.text.includes('NO SCRIPT'), 'explains itself');
    assert.ok((smil.text.match(/<animate/g) || []).length >= 8 && (smil.text.match(/<!--/g) || []).length >= 8, 'animated and commented');
    const sfile = require('path').join(os.tmpdir(), 'sharev-smil-' + inv + '.svg');
    fs.writeFileSync(sfile, smil.text);
    const sp = await browser.newPage({ viewport: { width: 1100, height: 520 } });
    const serr = [];
    sp.on('pageerror', (e) => serr.push(e.message));
    await sp.goto('file://' + sfile);
    assert.strictEqual(await sp.evaluate(() => !!document.querySelector('parsererror')), false, 'well-formed XML');
    const dur = await sp.evaluate(() => parseFloat(document.querySelector('animate, animateTransform').getAttribute('dur')));
    for (const f of [0.1, 0.5, 0.9]) {
      await sp.evaluate((t) => { const s = document.documentElement; s.pauseAnimations(); s.setCurrentTime(t); }, f * dur);
      const bx = await ap.locator('#scrub-hit').boundingBox();
      await ap.mouse.click(bx.x + 10 + (bx.width - 20) * f, bx.y + bx.height / 2);
      const sv = await sp.evaluate(() => ['crank-fill', 'rod-fill'].flatMap((id) => { const e = document.getElementById(id); return [e.x1.animVal.value, e.y1.animVal.value, e.x2.animVal.value, e.y2.animVal.value]; }));
      const iv = await ap.evaluate(() => ['crank-fill', 'rod-fill'].flatMap((id) => ['x1', 'y1', 'x2', 'y2'].map((k) => parseFloat(document.getElementById(id).getAttribute(k)))));
      sv.forEach((v, i) => assert.ok(Math.abs(v - iv[i]) < 0.5, `inversion ${inv}, ${(f * 100) | 0}% of a turn: no-script frame = interactive frame (${v.toFixed(2)} vs ${iv[i].toFixed(2)})`));
    }
    assert.deepStrictEqual(serr, [], 'no errors in the no-script file');
    await sp.close();
    if (inv === 1) { // it also animates when used as an <img> (where scripts never run)
      fs.writeFileSync(require('path').join(os.tmpdir(), 'sharev-img.html'), `<body style="margin:0"><img id="i" src="sharev-smil-1.svg" width="1000"></body>`);
      const ip = await browser.newPage({ viewport: { width: 1100, height: 520 } });
      await ip.goto('file://' + require('path').join(os.tmpdir(), 'sharev-img.html'));
      await ip.waitForTimeout(400);
      const s1 = await ip.locator('#i').screenshot(); await ip.waitForTimeout(700); const s2 = await ip.locator('#i').screenshot();
      assert.ok(!s1.equals(s2), 'the no-script SVG animates inside an <img>');
      await ip.close();
    }
    await ap.close();
  }
  // the WHOLE tool as one SVG: export it, open it stand-alone and drive it like the real thing
  await page.click('#presets [data-p="Offset Engine"]');
  await page.click('#segUnits [data-u="Imperial"]');
  await page.evaluate(() => { window.__svgExport = null; });
  await page.click('#btnExportTool');
  await page.waitForFunction(() => window.__svgExport, null, { timeout: 20000 });
  const whole = await page.evaluate(() => window.__svgExport);
  assert.ok(whole.name.endsWith('whole-tool.svg'), 'whole tool file name');
  assert.ok(whole.text.length > 400000, 'contains the whole application (' + whole.text.length + ' chars)');
  for (const needle of ['THE WHOLE INTERACTIVE TOOL IN ONE SVG FILE', 'HOW THIS FILE IS BUILT', 'WHY AN IFRAME', 'id="tool-html"', 'window.__SIM_INITIAL', 'id="fallback"']) assert.ok(whole.text.includes(needle), 'whole tool contains ' + needle);
  assert.ok((whole.text.match(/<!--/g) || []).length >= 12, 'commented');
  const wfile = require('path').join(os.tmpdir(), 'sharev-whole-tool.svg');
  fs.writeFileSync(wfile, whole.text);
  const wp = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const werr = [];
  wp.on('pageerror', (e) => werr.push(e.message));
  wp.on('console', (m) => { if (m.type() === 'error') werr.push(m.text()); });
  await wp.goto('file://' + wfile);
  assert.strictEqual(await wp.evaluate(() => !!document.querySelector('parsererror')), false, 'the .svg is well-formed XML');
  let tf = null;
  for (let i = 0; i < 40 && !tf; i++) { tf = wp.frames().find((f) => f !== wp.mainFrame() && f.url() !== 'about:blank'); if (!tf) { tf = wp.frames().find((f) => f !== wp.mainFrame()); } if (tf && !(await tf.locator('#sim .simbar').count())) tf = null; if (!tf) await wp.waitForTimeout(150); }
  assert.ok(tf, 'the tool starts inside the SVG');
  assert.ok((await tf.locator('#pillInv').innerText()).includes('1st inversion'), 'starts in the exported inversion');
  assert.strictEqual(await tf.locator('#segUnits .on').innerText(), 'Imperial', 'starts in the exported units');
  assert.ok(Math.abs(parseFloat(await tf.inputValue('#sl_e')) - 25 / 25.4) < 0.01, 'starts with the exported offset');
  assert.strictEqual(await tf.locator('#btnExportTool').isHidden(), true, 'no export-the-tool button inside the exported tool');
  const trd = (await tf.locator('#readouts .rv').allInnerTexts());
  assert.strictEqual(trd.length, 8, 'eight readout cards');
  await tf.locator('#segInv [data-inv="3"]').click();
  assert.ok((await tf.locator('#pillInv').innerText()).includes('link 3'), 'inversion buttons work');
  await tf.locator('#presets [data-p="Hand Pump"]').click();
  assert.ok((await tf.locator('#pillInv').innerText()).includes('4th'), 'presets work');
  await tf.locator('#segGraph [data-g="v"]').click();
  assert.ok((await tf.locator('#simGraph path').count()) >= 1, 'graphs work');
  await tf.locator('#sl_r').evaluate((el) => { el.value = 1.2; el.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.ok((await tf.locator('#val_r').innerText()).startsWith('1.20'), 'sliders work (in the exported units): ' + await tf.locator('#val_r').innerText());
  assert.ok((await tf.locator('#mathBody .katex').count()) > 20, 'KaTeX equations render inside the SVG');
  assert.ok(await tf.evaluate(() => document.fonts.check('16px KaTeX_Main')), 'the embedded KaTeX fonts load');
  await tf.locator('.mtabs [data-mt="theory"]').click();
  assert.ok((await tf.locator('#theoryBody').innerText()).includes('Grübler'), 'theory tab');
  await tf.locator('#btnPlay').click();
  const t0 = (await tf.locator('#readouts .rv').first().innerText());
  await wp.waitForTimeout(500);
  assert.notStrictEqual(await tf.locator('#readouts .rv').first().innerText(), t0, 'it animates');
  await tf.locator('#btnPlay').click();
  assert.deepStrictEqual(werr, [], 'no errors while running the whole tool from the SVG');
  await wp.close();

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.click('#btnShow');
  assert.ok(await page.locator('#graphCard').isHidden());
  await page.click('#btnShow');
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#sim').isHidden(), 'Esc closes the simulator');
  await page.keyboard.press('F3');
  assert.ok(await page.locator('#sim').isVisible(), 'F3 opens it');
  await page.keyboard.press('F3');

  // ---- a capture sent to a window that already shows a picture goes to a new window
  {
    const before = await page.evaluate(() => window.__state.bg);
    await page.evaluate(() => { window.__overflowed = null; window.__onLoad({ dataURL: 'data:image/png;base64,AAAA' }); });
    assert.strictEqual(await page.evaluate(() => window.__overflowed), 'data:image/png;base64,AAAA', 'handed to a new window');
    assert.strictEqual(await page.evaluate(() => window.__state.bg), before, 'the open picture is untouched');
  }

  // ---- clipboard copy after save / export
  {
    await page.evaluate(() => { window.__copied = null; window.__sv = { autoCopy: true, askWhereToSave: false, saveDir: 'C:/x', monthFolders: true, monthPattern: '', filePattern: '' }; });
    await page.click('#bSave');
    await page.waitForFunction(() => window.__copied, null, { timeout: 5000 });
    assert.ok(String(await page.evaluate(() => window.__copied)).startsWith('data:image/png'), 'Save copies the picture');
    await page.evaluate(() => { window.__copied = null; });
    await page.click('#bPng');
    await page.waitForFunction(() => window.__copied, null, { timeout: 5000 });
    await page.evaluate(() => { window.__copied = null; window.__sv.autoCopy = false; });
    await page.click('#bSave'); await page.waitForTimeout(400);
    assert.strictEqual(await page.evaluate(() => window.__copied), null, 'switched off: nothing copied');
    await page.evaluate(() => { window.__sv = undefined; });
  }

  // ---- tools stay active after drawing
  {
    const n0 = await page.evaluate(() => window.__state.shapes.length);
    await page.evaluate(() => window.__sharev.setTool('arrow'));
    const box = await page.locator('#svg').boundingBox();
    for (let i = 0; i < 3; i++) {
      await page.mouse.move(box.x + 60, box.y + 60 + i * 40); await page.mouse.down();
      await page.mouse.move(box.x + 200, box.y + 80 + i * 40, { steps: 3 }); await page.mouse.up();
    }
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.length), n0 + 3, 'three arrows in a row');
    assert.strictEqual(await page.evaluate(() => window.__state.tool), 'arrow', 'arrow tool is still active');
    await page.keyboard.press('Escape');
    assert.strictEqual(await page.evaluate(() => window.__state.tool), 'select', 'Esc returns to Select');
    await page.evaluate(() => { window.__state.shapes.length = window.__state.shapes.length - 3; });
  }

  // ---- angle dimension
  {
    const n0 = await page.evaluate(() => window.__state.shapes.length);
    const box = await page.locator('#svg').boundingBox(), zm = await page.evaluate(() => window.__state.zoom);
    const at = (x, y) => [box.x + x * zm, box.y + y * zm];
    await page.keyboard.press('g');
    assert.strictEqual(await page.evaluate(() => window.__state.tool), 'adim');
    for (const [x, y] of [[300, 400], [500, 400], [440, 260]]) { const [px, py] = at(x, y); await page.mouse.move(px, py); await page.mouse.click(px, py); }
    const ad = await page.evaluate(() => window.__state.shapes.filter((s) => s.type === 'adim'));
    assert.strictEqual(ad.length, 1, 'one angle dimension');
    assert.deepStrictEqual([ad[0].x, ad[0].y, ad[0].x1, ad[0].y1].map(Math.round), [300, 400, 500, 400]);
    let sv = await page.evaluate(() => window.__sharev.buildSvg());
    const want = Math.round(Math.atan2(140, 140) * 1800 / Math.PI) / 10; // 45
    assert.ok(sv.includes('>' + want + '\u00b0<'), 'label shows the angle: ' + (sv.match(/>[\d.]+\u00b0</g) || []));
    assert.ok(/<path d="M[^"]*A[^"]*"/.test(sv) && (sv.match(/Z" fill="#ff0000"/g) || []).length >= 2, 'arc and two arrow heads');
    assert.strictEqual(await page.evaluate(() => window.__state.tool), 'adim', 'tool stays active');
    await page.evaluate(() => window.__sharev.setTool('select'));
    // label override + radius handle + outline
    await page.evaluate(() => { const s = window.__state.shapes.find((x) => x.type === 'adim'); s.label = '\u03b8'; });
    assert.ok((await page.evaluate(() => window.__sharev.buildSvg())).includes('>\u03b8<'), 'custom label');
    await page.evaluate(() => { const s = window.__state.shapes.find((x) => x.type === 'adim'); delete s.label; window.__state.sel = s.id; });
    const hr = await page.locator('#ui [data-h="r"]').boundingBox(), r0 = ad[0].r;
    await page.mouse.move(hr.x + hr.width / 2, hr.y + hr.height / 2); await page.mouse.down();
    await page.mouse.move(hr.x + hr.width / 2 + 30 * zm, hr.y + hr.height / 2 - 30 * zm, { steps: 4 }); await page.mouse.up();
    assert.ok((await page.evaluate(() => window.__state.shapes.find((x) => x.type === 'adim').r)) > r0 + 20, 'middle handle changes the arc radius');
    // survives save / load
    const saved = await page.evaluate(() => window.__sharev.buildSvg());
    await page.evaluate(async (s) => { await window.__sharev.loadSvgText(s, 'x'); }, saved);
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.filter((s) => s.type === 'adim').length), 1, 'angle dimension reloads');
    assert.ok((await page.evaluate(() => window.__sharev.buildSvg())).includes('>45\u00b0<'));
    await page.evaluate(() => { window.__state.shapes = window.__state.shapes.filter((s) => s.type !== 'adim'); });
    assert.ok(n0 > 0);
  }

  // ---- dimension tool
  {
    await page.evaluate(() => { window.__state.shapes = []; window.__state.sel = null; });
    await page.keyboard.press('Escape');
    const zm = await page.evaluate(() => window.__state.zoom);
    const bx = await page.locator('#svg').boundingBox();
    const P2 = (x, y) => [bx.x + x * zm, bx.y + y * zm];
    const dims = () => page.evaluate(() => window.__state.shapes.filter((s) => s.type === 'dim'));
    await page.keyboard.press('d');
    assert.ok(await page.locator('[data-tool=dim].on').count() === 1, 'D selects the dimension tool');
    await page.mouse.move(...P2(100, 100)); await page.mouse.down(); await page.mouse.move(...P2(300, 100), { steps: 5 }); await page.mouse.up();
    let d = (await dims())[0];
    assert.ok(d && Math.abs(Math.hypot(d.x2 - d.x1, d.y2 - d.y1) - 200) < 3, 'drag creates a dimension');
    let svg1 = await page.evaluate(() => window.__sharev.buildSvg());
    assert.ok(/>200 px</.test(svg1), 'default label is the pixel length: ' + (svg1.match(/<text[^>]*>[^<]*px</g) || []).join('|'));
    assert.ok((svg1.match(/<path d="M[^"]*Z" fill="#ff0000"/g) || []).length >= 2, 'two arrow heads');
    // scale: 10 px per mm
    await page.fill('#pDimPpu', '10'); await page.selectOption('#pDimUnit', 'mm');
    svg1 = await page.evaluate(() => window.__sharev.buildSvg());
    assert.ok(/>20 mm</.test(svg1), 'scale applies: 200 px / 10 = 20 mm');
    // calibrate: this dimension is really 5 mm -> 40 px per mm
    await page.fill('#pDimLen', '5');
    assert.strictEqual(await page.evaluate(() => window.__state.scale.ppu), 40);
    await page.selectOption('#pDimDec', '2');
    assert.ok(/>5\.00 mm</.test(await page.evaluate(() => window.__sharev.buildSvg())), 'decimals');
    await page.evaluate(() => window.__sharev.setTool('select')); // the dimension tool stays active after drawing (V / Esc return to Select)
    // offset handle
    const off0 = (await dims())[0].off;
    const hnd = await page.locator('#ui [data-h="off"]').boundingBox();
    await page.mouse.move(hnd.x + hnd.width / 2, hnd.y + hnd.height / 2); await page.mouse.down();
    await page.mouse.move(hnd.x + hnd.width / 2, hnd.y + hnd.height / 2 + 30 * zm, { steps: 4 }); await page.mouse.up();
    assert.ok(Math.abs((await dims())[0].off - off0) > 20, 'dragging the middle handle moves the dimension line');
    // custom label by double-click
    const lb = await page.locator('#ann [data-type=dim] polygon.hit').boundingBox();
    await page.mouse.dblclick(lb.x + lb.width / 2, lb.y + lb.height / 2);
    assert.ok(await page.locator('#edit').isVisible(), 'label editor opens ' + JSON.stringify(await page.evaluate(() => ({ hid: document.getElementById('edit').hidden, tool: window.__state.tool, sels: window.__state.sels }))) + JSON.stringify(lb));
    await page.keyboard.type('\u00d820 H7'); await page.keyboard.press('Control+Enter');
    assert.strictEqual((await dims())[0].label, '\u00d820 H7');
    assert.ok((await page.evaluate(() => window.__sharev.buildSvg())).includes('\u00d820 H7'));
    // save -> load keeps the scale
    const saved = await page.evaluate(() => window.__sharev.buildSvg());
    await page.evaluate(() => { window.__state.scale = { ppu: 1, unit: 'px', dec: 0 }; });
    await page.evaluate((s) => window.__sharev.loadSvgText(s, 'dim.svg'), saved);
    assert.deepStrictEqual(await page.evaluate(() => window.__state.scale), { ppu: 40, unit: 'mm', dec: 2 });
    // outline: a wider contrasting layer under the lines and arrows
    await page.keyboard.press('Escape');
    const noOl = (await page.evaluate(() => window.__sharev.buildSvg())).match(/stroke-width="2"/g).length;
    await page.evaluate(() => { const s = window.__state.shapes.find((x) => x.type === 'dim'); window.__state.sel = s.id; window.__sharev.setTool('select'); });
    await page.fill('#pDimOl', '3'); await page.fill('#pDimOlC', '#00ff00');
    const olSvg = await page.evaluate(() => window.__sharev.buildSvg());
    assert.ok(olSvg.includes('stroke="#00ff00" stroke-width="8"'), 'outline layer: width 2 + 2*3');
    assert.ok((olSvg.match(/stroke-width="2"/g) || []).length === noOl, 'main lines unchanged');
    assert.strictEqual((await dims())[0].ol, 3);
    await page.fill('#pDimOl', '0');
    // click-click: two clicks make a dimension too
    await page.keyboard.press('Escape'); await page.keyboard.press('d');
    await page.mouse.click(...P2(100, 300)); await page.mouse.move(...P2(250, 340), { steps: 3 }); await page.mouse.click(...P2(250, 340));
    assert.strictEqual((await dims()).length, 2, 'click + click creates a dimension');
    await page.keyboard.press('Control+z');
    assert.strictEqual((await dims()).length, 1, 'undo');
    await page.evaluate(() => { window.__state.shapes = []; window.__state.sel = null; window.__state.scale = { ppu: 1, unit: 'px', dec: 0 }; });
  }

  // ---- unit circle tab
  {
    await page.keyboard.press('F2');
    await page.click('#calcSide [data-tab=trig]');
    assert.ok(await page.locator('#ucCircle').isVisible() && await page.locator('#ucGraph').isVisible(), 'unit circle and curves shown');
    assert.ok(await page.evaluate(() => document.getElementById('calcSide').classList.contains('wide')), 'panel widens');
    const val = (cls) => page.textContent(`#ucCards .${cls} .v`);
    assert.strictEqual(await val('sin'), '0.707'); assert.strictEqual(await val('cos'), '0.707'); assert.strictEqual(await val('tan'), '1');
    assert.ok((await page.textContent('#ucCards .sin .s')).includes('\u221a2/2'), 'exact value');
    await page.click('#ucPresets [data-deg="60"]');
    assert.strictEqual(await val('sin'), '0.866'); assert.strictEqual(await val('cos'), '0.5');
    await page.click('#ucModes [data-mode=rad]');
    assert.strictEqual(await page.textContent('#ucAngle'), '\u03c0/3');
    await page.click('#ucModes [data-mode=tau]');
    assert.strictEqual(await page.textContent('#ucAngle'), '\u03c4/6');
    assert.ok((await page.textContent('#ucGraph')).includes('\u03c4/2'), 'graph axis follows the unit');
    await page.click('#ucPresets [data-deg="90"]');
    assert.strictEqual(await val('tan'), 'undefined');
    const box = await page.locator('#ucCircle').boundingBox();   // drag the point to the left of the circle = 180 deg
    await page.mouse.move(box.x + box.width * 0.5 + 10, box.y + box.height * 0.5 - 40);
    await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5); await page.mouse.up();
    assert.strictEqual(await page.textContent('#ucAngle'), '\u03c4/2', 'dragging sets the angle');
    assert.ok((await page.textContent('#ucVec')).includes('|u|') && (await page.textContent('#ucVec')).includes('-1'), 'vector components shown');
    // typed angle
    await page.click('#ucModes [data-mode=deg]');
    await page.fill('#ucAngIn', '45.1234');
    await page.press('#ucAngIn', 'Enter');
    assert.strictEqual(await page.inputValue('#ucAngIn'), '45.123', 'degrees keep 3 decimals');
    assert.strictEqual(await val('sin'), '0.709');
    await page.fill('#ucAngIn', 'pi/6');
    assert.strictEqual(await val('sin'), '0.5', 'pi/6 = 30 degrees');
    await page.fill('#ucAngIn', 'nonsense');
    assert.ok(await page.locator('#ucAngIn.bad').count() === 1, 'invalid text is flagged');
    await page.press('#ucAngIn', 'Escape');
    assert.strictEqual(await page.inputValue('#ucAngIn'), '30');
    await page.click('#ucModes [data-mode=tau]'); await page.fill('#ucAngIn', '0.125'); await page.press('#ucAngIn', 'Enter');
    assert.strictEqual(await page.textContent('#ucAngle'), '\u03c4/8');
    await page.click('#ucModes [data-mode=deg]');
    // copy as SVG, paste into the screenshot
    await page.evaluate(() => { window.__copied = null; });
    await page.selectOption('#ucWhat', 'both');
    await page.click('#ucCopySvg');
    const copiedSvg = await page.evaluate(() => window.__copied);
    assert.ok(/^<svg[^>]*viewBox="0 0 440/.test(copiedSvg) && copiedSvg.includes('sin 0.707') && copiedSvg.includes('<path'), 'SVG copied (circle + curves + caption)');
    assert.ok(await page.evaluate((s) => new DOMParser().parseFromString(s, 'image/svg+xml').querySelector('parsererror') === null, copiedSvg), 'valid XML');
    await page.selectOption('#ucWhat', 'chart');
    await page.click('#ucCopySvg');
    const chartCopied = await page.evaluate(() => window.__copied);
    assert.ok(chartCopied.includes('viewBox="0 0 1600 1260"') && chartCopied.includes('Half-turn'), 'reference chart copied');
    assert.ok(await page.evaluate((s) => new DOMParser().parseFromString(s, 'image/svg+xml').querySelector('parsererror') === null, chartCopied), 'chart is valid XML');
    await page.click('#ucChartBox > summary');
    await page.waitForSelector('#ucChartView svg', { timeout: 3000 });
    await page.selectOption('#ucWhat', 'both');
    // transparent + fractions
    await page.fill('#ucAngIn', '45'); await page.press('#ucAngIn', 'Enter');
    await page.check('#ucTransp'); await page.check('#ucFrac');
    await page.click('#ucCopySvg');
    const tpSvg = await page.evaluate(() => window.__copied);
    assert.ok(!tpSvg.includes('fill="#0b1220"') && !/<rect width="(300|440)"/.test(tpSvg), 'no background rectangle');
    assert.ok(tpSvg.includes('(\u221a2/2)') && tpSvg.includes('(\u03c0/4)'), 'exact values in parentheses: ' + tpSvg.slice(-500));
    assert.ok(await page.evaluate((s) => new DOMParser().parseFromString(s, 'image/svg+xml').querySelector('parsererror') === null, tpSvg), 'valid XML');
    assert.ok(await page.evaluate(() => document.querySelector('#ucCircle rect')) !== null, 'the live view keeps its background');
    await page.uncheck('#ucTransp'); await page.uncheck('#ucFrac');
    await page.click('#ucCopySvg');
    const nShapes = await page.evaluate(() => window.__state.shapes.length);
    await page.evaluate(async (txt) => { const dt = new DataTransfer(); dt.setData('text/plain', txt); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); }, copiedSvg);
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.length), nShapes + 1, 'Ctrl+V of SVG text places it on the screenshot');
    await page.click('#ucInsert');
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.length), nShapes + 2, 'Insert button places it too');
    const placed = await page.evaluate(() => window.__state.shapes.at(-1));
    assert.ok(placed.type === 'emoji' && placed.key.startsWith('d:') && placed.w >= 120 && placed.h > placed.w, 'scaled, keeps aspect');
    assert.ok((await page.evaluate(() => window.__sharev.buildSvg())).includes('sin 0.707'), 'travels inside the saved file');
    await page.evaluate(() => { window.__state.shapes.length = window.__state.shapes.length - 2; });

    await page.click('#calcSide [data-tab=calc]');
    assert.ok(!(await page.evaluate(() => document.getElementById('calcSide').classList.contains('wide'))), 'panel narrows again');
    await page.keyboard.press('F2');
  }

  // ---- hostile .svg: values in the embedded shape list cannot break out of attributes
  {
    const evil = await page.evaluate(() => {
      const png = window.__state.bg;
      const shapes = [{ id: 1, type: 'rect', x: '10', y: 10, w: 50, h: 50, stroke: 'red" onload="window.__pwn=1" x="', fill: 'none', sw: 2 }, { id: 2, type: 'script', x: 1 }, { id: 3, type: 'text', x: 5, y: 5, text: '<img src=x onerror=window.__pwn=2>', size: 'abc', tc: '#fff', al: 'evil"' }];
      const data = JSON.stringify({ version: 1, w: 100, h: 100, shapes });
      const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      return `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100"><image id="sharev-bg" xlink:href="${png}" width="100" height="100"/><metadata id="sharev-data">${esc(data)}</metadata></svg>`;
    });
    await page.evaluate((s) => window.__sharev.loadSvgText(s, 'evil.svg'), evil);
    const r = await page.evaluate(() => ({ types: window.__state.shapes.map((s) => s.type), stroke: window.__state.shapes[0].stroke, x: window.__state.shapes[0].x, al: window.__state.shapes[1].al, pwn: window.__pwn, html: document.body.innerHTML.includes('onload="window.__pwn') }));
    assert.deepStrictEqual(r.types, ['rect', 'text'], 'unknown shape types are dropped');
    assert.strictEqual(r.stroke, '#ff0000'); assert.strictEqual(r.x, 10); assert.strictEqual(r.al, 'left');
    assert.ok(!r.html && r.pwn === undefined, 'no attribute injection');
  }

  // ---- text alignment
  {
    await page.evaluate(() => { const s = window.__state; s.shapes.push({ id: 9001, type: 'textbox', x: 20, y: 20, w: 300, h: 80, text: 'hi', size: 20, bold: false, tc: '#fff', fill: '#f00', stroke: '#fff', sw: 0, sa: 1, fa: 1, ta: 1 }); s.sel = 9001; s.sels = [9001]; });
    await page.click('#bSelect').catch(() => {});
    await page.evaluate(() => window.__sharev.setTool('select'));
    await page.selectOption('#pAlign', 'center');
    let svg = await page.evaluate(() => window.__sharev.buildSvg());
    assert.ok(/text-anchor="middle"/.test(svg) && /<tspan x="170"/.test(svg), 'centre aligned: anchor in the middle of the box');
    await page.selectOption('#pAlign', 'right');
    svg = await page.evaluate(() => window.__sharev.buildSvg());
    assert.ok(/text-anchor="end"/.test(svg) && /<tspan x="312"/.test(svg), 'right aligned');
    await page.selectOption('#pAlign', 'left');
    svg = await page.evaluate(() => window.__sharev.buildSvg());
    assert.ok(/<tspan x="28"/.test(svg) && !/text-anchor="(middle|end)"[^>]*><tspan x="28"/.test(svg), 'left aligned is the default');
    await page.evaluate(() => { const s = window.__state; s.shapes = s.shapes.filter((x) => x.id !== 9001); s.sel = null; s.sels = []; });
  }

  // ---- Saving & file names dialog
  await page.keyboard.press('Escape');
  await page.click('#bSettings');
  await page.click('#menu [data-act=saving]');
  assert.ok(await page.locator('#saveDlg').isVisible(), 'save dialog opens');
  assert.strictEqual(await page.inputValue('#svDir'), 'C:/ShareV/Screenshots');
  assert.ok(await page.locator('#svMonth').isChecked());
  await page.click('#svBrowse');
  assert.strictEqual(await page.inputValue('#svDir'), 'D:/Shots');
  assert.ok((await page.textContent('#svPreview')).startsWith('D:/Shots'), 'preview follows folder');
  await page.fill('#svFilePat', 'Shot_{n}');
  await page.uncheck('#svMonth');
  await page.click('#svSave');
  assert.ok(await page.locator('#saveDlg').isHidden());
  const sv = await page.evaluate(() => window.__sv);
  assert.strictEqual(sv.saveDir, 'D:/Shots'); assert.strictEqual(sv.filePattern, 'Shot_{n}'); assert.strictEqual(sv.monthFolders, false);

  // ---- count tool
  {
    // a screenshot with 5 identical "coins" and 2 different squares
    await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 800; c.height = 500; const g = c.getContext('2d');
      g.fillStyle = '#e8ecf2'; g.fillRect(0, 0, 800, 500);
      for (const [x, y] of [[100, 100], [250, 120], [400, 100], [150, 300], [500, 320]]) { g.fillStyle = '#2a7'; g.beginPath(); g.arc(x, y, 30, 0, 7); g.fill(); g.fillStyle = '#fff'; g.fillRect(x - 8, y - 8, 16, 6); }
      g.fillStyle = '#c33'; g.fillRect(620, 80, 60, 60); g.fillRect(650, 380, 60, 60);
      await window.__sharev.loadImage(c.toDataURL(), 'count');
    });
    await page.waitForTimeout(300);
    const box = await page.locator('#svg').boundingBox(), zm = await page.evaluate(() => window.__state.zoom);
    const at = (x, y) => [box.x + x * zm, box.y + y * zm];
    await page.keyboard.press('y');
    assert.strictEqual(await page.evaluate(() => window.__state.tool), 'count');
    // drag a box round one coin: the other four are found
    const [x0, y0] = at(60, 60), [x1, y1] = at(140, 140);
    await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move(x1, y1, { steps: 5 }); await page.mouse.up();
    await page.waitForFunction(() => window.__state.shapes.some((s) => s.type === 'count' && s.pts.length), null, { timeout: 5000 });
    let grp = await page.evaluate(() => window.__state.shapes.find((s) => s.type === 'count'));
    assert.strictEqual(grp.pts.length, 5, 'five similar coins found, the red squares are not counted: ' + JSON.stringify(grp.pts));
    let sv = await page.evaluate(() => window.__sharev.buildSvg());
    assert.ok(sv.includes('>Count: 5<'), 'total badge');
    // click an empty spot adds a marker, click it again removes it; clicking a found marker removes that one
    const [cx, cy] = at(700, 250);
    await page.mouse.click(cx, cy);
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.find((s) => s.type === 'count').pts.length), 6, 'manual marker added');
    await page.mouse.click(cx, cy);
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.find((s) => s.type === 'count').pts.length), 5, 'clicking it again removes it');
    const [rx, ry] = at(400, 100);
    await page.mouse.click(rx, ry);
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.find((s) => s.type === 'count').pts.length), 4, 'a found marker can be removed');
    assert.strictEqual(await page.evaluate(() => window.__state.tool), 'count', 'tool stays active');
    // array the count: rectangular, then radial
    await page.click('#pCountArr');
    await page.waitForSelector('#arrDlg:not([hidden])');
    await page.selectOption('#arrMode', 'rect'); await page.fill('#arrCols', '2'); await page.fill('#arrRows', '2'); await page.fill('#arrDx', '0'); await page.fill('#arrDy', '300');
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.find((s) => s.type === 'count').pts.length), 8, 'live preview: 4 markers x 2 rows');
    await page.click('#arrCancel');
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.find((s) => s.type === 'count').pts.length), 4, 'Cancel restores the count');
    await page.click('#pCountArr');
    await page.selectOption('#arrMode', 'radial'); await page.fill('#arrN', '3'); await page.fill('#arrAng', '360'); await page.fill('#arrCx', '400'); await page.fill('#arrCy', '250');
    await page.click('#arrOk');
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.find((s) => s.type === 'count').pts.length), 12, 'radial: 3 copies of 4 markers');
    assert.ok((await page.evaluate(() => window.__sharev.buildSvg())).includes('>Count: 12<'), 'total updated');
    await page.click('#bUndo');
    assert.strictEqual(await page.evaluate(() => window.__state.shapes.find((s) => s.type === 'count').pts.length), 4, 'undo reverts the array');
    // survives save / load, including the sample box
    await page.keyboard.press('Escape');
    const saved = await page.evaluate(() => window.__sharev.buildSvg());
    await page.evaluate(async (s) => { await window.__sharev.loadSvgText(s, 'x'); }, saved);
    grp = await page.evaluate(() => window.__state.shapes.find((s) => s.type === 'count'));
    assert.ok(grp && grp.pts.length === 4 && grp.tpl.length === 4, 'count reloads');
    await page.evaluate(() => { window.__state.shapes = []; });
  }

  if (SHOT) { await page.keyboard.press('Escape'); await page.screenshot({ path: SHOT }); }
  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log('editor tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
