'use strict';
const assert = require('assert');
const U = require('../src/editor/unitcircle.js');
// angle text
assert.strictEqual(U.angleText(45, 'deg').main, '45°');
assert.deepStrictEqual(U.angleText(45, 'rad'), { main: 'π/4', alt: '0.785 rad' });
assert.strictEqual(U.angleText(180, 'rad').main, 'π');
assert.strictEqual(U.angleText(360, 'rad').main, '2π');
assert.strictEqual(U.angleText(270, 'rad').main, '3π/2');
assert.strictEqual(U.angleText(75, 'rad').main, '5π/12');
assert.strictEqual(U.angleText(0, 'rad').main, '0');
assert.deepStrictEqual(U.angleText(45, 'tau'), { main: 'τ/8', alt: '0.125 τ' });
assert.strictEqual(U.angleText(90, 'tau').main, 'τ/4');
assert.strictEqual(U.angleText(270, 'tau').main, '3τ/4');
assert.strictEqual(U.angleText(360, 'tau').main, 'τ');
assert.strictEqual(U.angleText(180, 'tau').main, 'τ/2');
assert.strictEqual(U.angleText(50, 'rad').main, '0.873 rad');
assert.strictEqual(U.angleText(50, 'tau').main, '0.139 τ');
// exact values agree with the numbers for every multiple of 30 and 45 degrees
const num = (s) => { if (s === null) return NaN; const neg = s[0] === '-'; if (neg) s = s.slice(1); let v; const m = s.match(/^(√(\d))?\/?(\d)?$/); if (s.includes('√')) { const [a, b] = s.split('/'); v = Math.sqrt(+a.slice(1)) / (b ? +b : 1); } else if (s.includes('/')) { const [a, b] = s.split('/'); v = +a / +b; } else v = +s; void m; return neg ? -v : v; };
for (let d = 0; d < 360; d += 15) {
  const ex = U.exactValues(d), v = U.values(d);
  if (d % 30 && d % 45) { assert.strictEqual(ex, null, d + ' has no exact value'); continue; }
  assert.ok(Math.abs(num(ex.sin) - v.sin) < 1e-9, `sin ${d}: ${ex.sin} vs ${v.sin}`);
  assert.ok(Math.abs(num(ex.cos) - v.cos) < 1e-9, `cos ${d}: ${ex.cos} vs ${v.cos}`);
  if (ex.tan === null) assert.ok(Number.isNaN(v.tan)); else assert.ok(Math.abs(num(ex.tan) - v.tan) < 1e-9, `tan ${d}: ${ex.tan} vs ${v.tan}`);
}
assert.strictEqual(U.f3(0.70710678), '0.707'); assert.strictEqual(U.f3(-1e-9), '0'); assert.strictEqual(U.f3(1), '1');
// typed angles
const pa = (s, m = 'deg') => U.parseAngle(s, m);
assert.strictEqual(pa('45.123'), 45.123); assert.strictEqual(pa('45.12345'), 45.123, 'degrees keep 3 decimals');
assert.strictEqual(pa('0.785', 'rad'), Math.round(0.785 * 180 / Math.PI * 1e6) / 1e6);
assert.strictEqual(pa('0.125', 'tau'), 45); assert.strictEqual(pa('pi/4'), 45); assert.strictEqual(pa('3pi/2', 'tau'), 270); assert.strictEqual(pa('tau/8'), 45);
assert.strictEqual(pa('\u03c0/6'), 30); assert.strictEqual(pa('90deg', 'rad'), 90); assert.strictEqual(pa('1rad'), Math.round(180 / Math.PI * 1e6) / 1e6);
assert.strictEqual(pa('-90'), 270); assert.strictEqual(pa('450'), 90); assert.strictEqual(pa('360'), 360); assert.strictEqual(pa('2*(15+15)'), 60);
for (const bad of ['', 'abc', '1/', '((3)', '3 4x', 'pi/']) assert.ok(Number.isNaN(pa(bad)), 'rejects ' + JSON.stringify(bad));
assert.strictEqual(U.angleInput(45.123456, 'deg'), '45.123'); assert.strictEqual(U.angleInput(45, 'rad'), '0.785'); assert.strictEqual(U.angleInput(45, 'tau'), '0.125');
// reference chart
const ch = U.chartSvg(), chT = U.chartSvg({ tp: true });
assert.ok(ch.startsWith('<svg') && ch.includes('<rect width="1600"') && !chT.includes('<rect width="1600"'), 'transparent drops the background');
for (const s of ['Half-turn', '1 full turn', '11\u03c0', '\u03c0', 'csc', '5.5', '350']) assert.ok(ch.includes(s), 'chart has ' + s);
console.log('unit circle tests passed');
