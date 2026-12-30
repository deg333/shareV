'use strict';
const assert = require('assert');
const { findSimilar, arrayPoints } = require('../src/editor/match.js');
// synthetic screenshot: grey background with 7 red "coins" with a dark dot, 3 blue ones, and noise
function make(w, h) { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { d.set([225, 228, 232, 255], i * 4); } return { data: d, width: w, height: h }; }
function disc(img, cx, cy, r, col, dot) {
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
    const dd = Math.hypot(x - cx, y - cy); if (dd > r) continue;
    img.data.set(dd < r / 3 && dot ? [30, 30, 30, 255] : [...col, 255], (y * img.width + x) * 4);
  }
}
const img = make(600, 400);
const reds = [[60, 60], [160, 80], [270, 60], [90, 200], [250, 220], [400, 300], [520, 120]];
for (const [x, y] of reds) disc(img, x, y, 20, [200, 40, 40], true);
const blues = [[350, 60], [450, 200], [150, 340]];
for (const [x, y] of blues) disc(img, x, y, 20, [40, 60, 200], true);
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
for (let i = 0; i < img.data.length; i += 4) { const n = (rnd() - 0.5) * 10; for (let c = 0; c < 3; c++) img.data[i + c] = Math.max(0, Math.min(255, img.data[i + c] + n)); }

const found = findSimilar(img, { x: 40, y: 40, w: 41, h: 41 }, { threshold: 0.8 });
assert.strictEqual(found.length, 7, 'finds the 7 red items and not the blue ones: ' + JSON.stringify(found));
for (const [x, y] of reds) assert.ok(found.some((f) => Math.hypot(f.x - x, f.y - y) < 4), `red at ${x},${y}`);
assert.ok(found.every((f) => !blues.some(([x, y]) => Math.hypot(f.x - x, f.y - y) < 10)), 'blue ones are different');
assert.deepStrictEqual(findSimilar(make(100, 100), { x: 10, y: 10, w: 20, h: 20 }), [], 'a flat sample matches nothing');
assert.strictEqual(findSimilar(img, { x: 330, y: 40, w: 41, h: 41 }).length, 3, 'blue sample finds only the blue ones');
// arrays
const base = [[10, 10], [20, 10]];
let a = arrayPoints(base, { mode: 'rect', cols: 3, rows: 2, dx: 100, dy: 50 });
assert.strictEqual(a.length, 12); assert.deepStrictEqual(a[0], [10, 10]); assert.deepStrictEqual(a[11], [220, 60]);
assert.deepStrictEqual(arrayPoints([[5, 5]], { mode: 'rect', cols: 2, rows: 1, dx: -10, dy: 0 }), [[5, 5], [-5, 5]], 'negative spacing goes left');
a = arrayPoints([[100, 0]], { mode: 'radial', n: 4, sweep: 360, cx: 0, cy: 0 });
assert.deepStrictEqual(a, [[100, 0], [0, 100], [-100, 0], [0, -100]], 'full circle: 4 copies 90 degrees apart (clockwise on screen)');
a = arrayPoints([[100, 0]], { mode: 'radial', n: 3, sweep: 180, cx: 0, cy: 0 });
assert.deepStrictEqual(a, [[100, 0], [0, 100], [-100, 0]], 'partial sweep ends exactly at the angle');
assert.strictEqual(arrayPoints([[0, 0]], { mode: 'radial', n: 6, sweep: 360, cx: 0, cy: 0 }).length, 1, 'copies on the centre collapse');
assert.strictEqual(arrayPoints([[1, 1]], { mode: 'rect', cols: 200, rows: 200, dx: 1, dy: 1 }).length, 5000, 'capped');
console.log('match tests passed');
