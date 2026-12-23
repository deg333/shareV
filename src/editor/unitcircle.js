'use strict';
/* Unit circle tab of the calculator sidebar: an interactive unit circle, the sin / cos / tan curves and the unit vector
 * with its components. Angles can be shown in degrees, radians (multiples of pi) or tau (turns, tau = 2*pi).
 * Colours are the ones of the crank & slider simulator: sin = teal, cos = purple, tan = gold, angle / vector = orange.
 * The pure helpers (angle text, exact values) are at the top and are unit-tested in test/unitcircle.test.js. */
(() => {
  // ------------------------------------------------------------------ pure helpers
  const TAU = 2 * Math.PI;
  const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));
  const wrap = (deg) => ((deg % 360) + 360) % 360;
  const trim = (n, d) => { const s = (+n).toFixed(d); return (/^-0(\.0*)?$/.test(s) ? s.slice(1) : s).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''); };
  const f3 = (v) => (Number.isFinite(v) ? (Math.abs(v) < 0.0005 ? '0' : trim(v, 3)) : '∞');

  /** "n/d" style text for k parts of a unit: frac(1,4,'τ') -> 'τ/4', frac(3,4,'τ') -> '3τ/4', frac(2,1,'π') -> '2π' */
  function frac(n, d, sym) {
    if (n === 0) return '0';
    const g = gcd(n, d); n /= g; d /= g;
    return (n === 1 ? '' : n) + sym + (d === 1 ? '' : '/' + d);
  }
  /** angle text in the chosen unit. Whole multiples of 15 degrees give exact fractions of pi / tau. Returns {main, alt} */
  function angleText(deg, mode) {
    deg = +deg;
    const exact = Math.abs(deg / 15 - Math.round(deg / 15)) < 1e-9;
    const k = Math.round(deg / 15); // number of 15-degree steps
    if (mode === 'rad') {
      const dec = trim((deg * Math.PI) / 180, 3) + ' rad';
      return exact ? { main: frac(k, 12, 'π'), alt: k === 0 ? '' : dec } : { main: dec, alt: '' };
    }
    if (mode === 'tau') {
      const dec = trim(deg / 360, 3) + ' τ';
      return exact ? { main: frac(k, 24, 'τ'), alt: k === 0 ? '' : dec } : { main: dec, alt: '' };
    }
    return { main: trim(deg, 3) + '°', alt: '' };
  }
  /** axis tick text for a multiple of 90 degrees */
  const tickText = (deg, mode) => angleText(deg, mode).main;

  // exact values of sin / cos / tan for multiples of 30 and 45 degrees, from the first-quadrant table
  const EX = { 0: ['0', '1', '0'], 30: ['1/2', '√3/2', '√3/3'], 45: ['√2/2', '√2/2', '1'], 60: ['√3/2', '1/2', '√3'], 90: ['1', '0', null] };
  /** exact text of sin, cos, tan at this angle ('' when it is not a multiple of 30 / 45 degrees; tan may be null = undefined) */
  function exactValues(deg) {
    deg = Math.round(wrap(deg) * 1e6) / 1e6;
    if (!Number.isInteger(deg) || (deg % 30 !== 0 && deg % 45 !== 0)) return null;
    const q = Math.floor(deg / 90) % 4, r = deg - q * 90; // reference angle r (0..60) inside quadrant q
    const S = EX[r][0], C = EX[r][1];
    const neg = (s) => (s === '0' ? '0' : '-' + s);
    // sin(90+r) = cos r, cos(90+r) = -sin r, sin(180+r) = -sin r, cos(180+r) = -cos r, sin(270+r) = -cos r, cos(270+r) = sin r
    const sin = [S, C, neg(S), neg(C)][q], cos = [C, neg(S), neg(C), S][q];
    let tan;
    const t = deg % 180;
    if (t === 90) tan = null;
    else tan = t < 90 ? EX[t][2] : neg(EX[180 - t][2]);
    return { sin, cos, tan };
  }
  const values = (deg) => {
    const t = (wrap(deg) * Math.PI) / 180, s = Math.sin(t), c = Math.cos(t);
    return { t, sin: s, cos: c, tan: Math.abs(c) < 1e-12 ? NaN : s / c };
  };

  /** Parse what the user typed in the angle box and return degrees (0..360), or NaN.
   *  Plain numbers use the current unit (deg / rad / tau = turns, up to 3 decimals); "45deg", "0.5rad" force a unit;
   *  expressions with pi or tau (pi/4, 3pi/2, tau/8, 2*pi) are radians. + - * / and brackets are allowed. */
  function parseAngle(text, mode) {
    let s = String(text).trim().toLowerCase().replace(/\u03c0/g, 'pi').replace(/\u03c4/g, 'tau').replace(/\u00b0/g, 'deg').replace(/\s+/g, '');
    let unit = null;
    if (/deg$/.test(s)) { unit = 'deg'; s = s.slice(0, -3); } else if (/rad$/.test(s)) { unit = 'rad'; s = s.slice(0, -3); }
    if (!s) return NaN;
    const hasConst = /pi|tau/.test(s);
    s = s.replace(/(\d|\))(?=pi|tau|\()/g, '$1*').replace(/(pi|tau)(?=\d|\()/g, '$1*');
    let i = 0;
    const peek = () => s[i];
    const num = () => { const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i)); if (!m) return NaN; i += m[0].length; return parseFloat(m[0]); };
    const factor = () => {
      if (peek() === '-') { i++; return -factor(); }
      if (peek() === '+') { i++; return factor(); }
      if (peek() === '(') { i++; const v = expr(); if (peek() !== ')') return NaN; i++; return v; }
      if (s.startsWith('pi', i)) { i += 2; return Math.PI; }
      if (s.startsWith('tau', i)) { i += 3; return TAU; }
      return num();
    };
    const term = () => { let v = factor(); while (peek() === '*' || peek() === '/') { const op = s[i++]; const r = factor(); v = op === '*' ? v * r : v / r; } return v; };
    const expr = () => { let v = term(); while (peek() === '+' || peek() === '-') { const op = s[i++]; const r = term(); v = op === '+' ? v + r : v - r; } return v; };
    const val = expr();
    if (i !== s.length || !Number.isFinite(val)) return NaN;
    let deg;
    if (unit === 'deg') deg = val;
    else if (unit === 'rad' || hasConst) deg = (val * 180) / Math.PI;
    else if (mode === 'rad') deg = (val * 180) / Math.PI;
    else if (mode === 'tau') deg = val * 360;
    else deg = val;
    deg = Math.round(deg * 1e6) / 1e6;
    if (deg < 0 || deg > 360) deg = wrap(deg);
    if (!unit && !hasConst && mode === 'deg') deg = Math.round(deg * 1000) / 1000; // up to 3 decimals
    return deg;
  }
  /** the angle as shown in the number box, in the current unit, at most 3 decimals */
  function angleInput(deg, mode) {
    return mode === 'rad' ? trim((deg * Math.PI) / 180, 3) : mode === 'tau' ? trim(deg / 360, 3) : trim(deg, 3);
  }
  const UNIT_SUFFIX = { deg: '\u00b0', rad: 'rad', tau: '\u03c4' };


  /** The classic reference chart: degrees inside the ring, radians outside, pi / tau / turn fractions for the common angles,
   *  and the sign of every trig function in each quadrant. Pure string builder, so it can be tested without a browser.
   *  opt.tp = transparent background (text gets a white outline instead). */
  function chartSvg(opt = {}) {
    const W = 1600, H = 1260, cx = 800, cy = 630, R = 400, SERIF = "'DejaVu Serif', 'Times New Roman', Georgia, serif";
    const e = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const P = (a, r) => [cx + r * Math.cos((a * Math.PI) / 180), cy - r * Math.sin((a * Math.PI) / 180)];
    const n1 = (v) => v.toFixed(1);
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    const BLUE = '#0000ee';
    let s = '';
    const line = (x1, y1, x2, y2, w = 1) => `<line x1="${n1(x1)}" y1="${n1(y1)}" x2="${n1(x2)}" y2="${n1(y2)}" stroke="#000" stroke-width="${w}"/>`;
    const txt = (x, y, t, size = 17, anchor = 'middle', extra = '') => `<text x="${n1(x)}" y="${n1(y)}" font-size="${size}" text-anchor="${anchor}" ${extra}>${e(t)}</text>`;
    // a stacked fraction centred on x, its bar at y
    const stack = (x, y, nu, de, size, col) => {
      const w = Math.max(String(nu).length, String(de).length) * size * 0.62 + 6;
      return `<g fill="${col}">${txt(x, y - 3, nu, size)}${txt(x, y + size - 1, de, size)}<line x1="${n1(x - w / 2)}" y1="${n1(y)}" x2="${n1(x + w / 2)}" y2="${n1(y)}" stroke="${col}" stroke-width="1.2"/></g>`;
    };
    // a row of fractions / words, started at x0 (anchor start), ending at x0 (end) or centred, bar line at y
    const row = (items, x, y, anchor, size = 20) => {
      const wOf = (it) => (it.f ? Math.max(String(it.f[0]).length, String(it.f[1]).length) * size * 0.62 + 6 : it.t.length * size * 0.52 + (it.t.length < 3 ? 16 : 6));
      const total = items.reduce((a, it) => a + wOf(it), 0);
      let px = anchor === 'start' ? x : anchor === 'end' ? x - total : x - total / 2, out = '';
      for (const it of items) {
        const w = wOf(it);
        out += it.f ? stack(px + w / 2, y, it.f[0], it.f[1], size, it.c || '#000') : txt(px + w / 2, y + size * 0.45, it.t, size, 'middle', `fill="${it.c || '#000'}"`);
        px += w;
      }
      return out;
    };
    // ring + ticks (1 degree short, 5 degrees longer), degree numbers inside, radian numbers outside
    s += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#000" stroke-width="3.5"/>`;
    for (let d = 0; d < 360; d++) {
      const L = d % 10 === 0 ? 0 : d % 5 === 0 ? 20 : 12, [x1, y1] = P(d, R), [x2, y2] = P(d, R - (L || 12));
      if (d % 10) s += line(x1, y1, x2, y2, 0.8);
    }
    for (let d = 0; d < 360; d += 10) { // long degree ticks, label at the end
      const [x1, y1] = P(d, R), [x2, y2] = P(d, R - 48), [lx, ly] = P(d, R - 66);
      s += line(x1, y1, x2, y2, 1.4) + txt(lx, ly + 6, d === 0 ? '0 & 360' : d, 18);
    }
    for (let k = 1; k <= 62; k++) { // radians, every 0.1
      const a = (k / 10) * (180 / Math.PI), [x1, y1] = P(a, R), [x2, y2] = P(a, R + 24), [lx, ly] = P(a, R + 42);
      s += line(x1, y1, x2, y2, 1.2) + txt(lx, ly + 5, (k / 10).toFixed(1), 15);
    }
    // common angles with their exact forms
    const TURN = { 45: [1, 8], 90: [1, 4], 270: [3, 4], 315: [7, 8] };
    for (let d = 30; d < 360; d += 15) {
      if (d % 30 && d % 45) continue;
      const g = gcd(d, 180), g2 = gcd(d, 360), k = d / g, m = 180 / g, k2 = d / g2, m2 = 360 / g2;
      const items = [];
      if (d === 180) items.push({ t: 'Half-turn =' }, { f: ['τ', 2], c: BLUE }, { t: '= π' });
      else {
        items.push({ f: [k === 1 ? 'π' : k + 'π', m] }, { t: '=' }, { f: [k2 === 1 ? 'τ' : k2 + 'τ', m2], c: BLUE });
        if (TURN[d]) items.push({ t: '=' }, { f: TURN[d] }, { t: 'turn' });
      }
      const [x1, y1] = P(d, R + 52), [x2, y2] = P(d, R + 80), c = Math.cos((d * Math.PI) / 180);
      const anchor = c > 0.3 ? 'start' : c < -0.3 ? 'end' : 'middle';
      s += line(x1, y1, x2, y2, 1.2) + row(items, x2 + (anchor === 'start' ? 6 : anchor === 'end' ? -6 : 0), y2 + (Math.abs(c) <= 0.3 ? (d === 90 ? -22 : 24) : 0), anchor);
    }
    s += row([{ t: '0 & 2π =' }, { t: 'τ', c: BLUE }, { t: '= 1 full turn' }], cx + R + 82, cy + 14, 'start');
    s += txt(cx + R + 82, cy + 52, '\u2248 6.283185307', 18, 'start', 'font-style="italic"');
    s += txt(cx - R - 82, cy + 52, '\u2248 3.141592654', 18, 'end', 'font-style="italic"');
    // axes, centre mark, quadrant numerals
    s += line(cx - 290, cy, cx + 290, cy, 1.6) + line(cx, cy - 290, cx, cy + 290, 1.6);
    s += `<circle cx="${cx}" cy="${cy}" r="9" fill="none" stroke="#000" stroke-width="1.2"/>`;
    s += txt(cx - 14, cy - 12, 'II', 36, 'end', 'font-style="italic"') + txt(cx + 14, cy - 12, 'I', 36, 'start', 'font-style="italic"') +
      txt(cx - 14, cy + 38, 'III', 36, 'end', 'font-style="italic"') + txt(cx + 14, cy + 38, 'IV', 36, 'start', 'font-style="italic"');
    s += txt(cx, cy - 262, 'Degrees', 34, 'middle', 'font-style="italic" fill="#555" letter-spacing="2"');
    // signs per quadrant (+ true): sin cos tan cot sec csc
    const SIGNS = { 1: '++++++', 2: '+----+', 3: '--++--', 4: '-+--+-' };
    const names = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc'];
    for (const q of [1, 2, 3, 4]) {
      const right = q === 1 || q === 4, top = q <= 2, nx = right ? cx + 68 : cx - 196, sx = right ? cx + 168 : cx - 96, y0 = top ? cy - 218 : cy + 72;
      names.forEach((nm, i) => {
        const y = y0 + i * 36;
        s += txt(nx, y, nm, 32, 'start') + txt(sx, y, SIGNS[q][i] === '+' ? '+' : '\u2212', 32, 'middle', 'font-weight="700"');
      });
    }
    // conversion hints in the corners
    const conv = (x, y, k1, k2) => {
      let o = txt(x, y, 'Degrees', 26, 'start') + txt(x + 260, y, 'Radians', 26, 'start');
      o += txt(x + 150, y - 16, '\u00d7', 22) + stack(x + 205, y - 22, k1[0], k1[1], 18, '#000');
      o += txt(x + 150, y + 44, '\u00d7', 22) + stack(x + 205, y + 38, k2[0], k2[1], 18, '#000');
      return o;
    };
    s += conv(1170, 60, ['τ', '360'], ['360', 'τ']) + conv(1170, 1140, ['π', '180'], ['180', 'π']);
    s += txt(20, 44, 'Degrees (inner ring) and radians (outer ring)', 18, 'start', 'font-style="italic" fill="#555"');
    const halo = opt.tp ? ' stroke="#fff" stroke-width="3.5" paint-order="stroke" stroke-linejoin="round"' : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="${SERIF}">` +
      (opt.tp ? '' : `<rect width="${W}" height="${H}" fill="#fff"/>`) +
      `<g fill="#000"${halo}>${s}</g></svg>`;
  }

  const api = { chartSvg, parseAngle, angleInput, angleText, tickText, exactValues, values, wrap, f3, frac };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;
  window.UnitCircle = api;

  // ------------------------------------------------------------------ colours (the simulator's palette)
  const COL = { sin: '#2ea898', cos: '#8f64d8', tan: '#d3a92f', ang: '#ff6a00', vec: '#e8591a', axis: '#8e9bb3', grid: '#1f2b45', bg: '#0b1220', card: '#111a2e', txt: '#dfe6f3' };
  const MODES = [['deg', 'Degrees'], ['rad', 'Radians'], ['tau', 'Tau τ']];
  const PRESETS = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330];
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  /** Build the tab inside `root`. `st` = {deg, mode} is the saved state object; `hooks` = {save(), copy(text, what)} */
  window.UnitCircle.mount = function mount(root, st, hooks) {
    root.innerHTML = `
      <div class="uc">
        <div class="ucrow">
          <div class="ucseg" id="ucModes">${MODES.map(([k, l]) => `<button data-mode="${k}">${l}</button>`).join('')}</div>
          <button id="ucPlay" class="ucplay" title="Spin the angle">&#9654; Play</button>
        </div>
        <div class="uccard"><svg id="ucCircle" viewBox="0 0 300 300" tabindex="0" aria-label="Unit circle - drag to change the angle"></svg></div>
        <div class="ucrow"><input type="range" id="ucSlider" min="0" max="360" step="1" aria-label="Angle"><span class="ucang" id="ucAngle"></span></div>
        <div class="ucrow ucinrow"><label for="ucAngIn">Angle</label>
          <input type="text" id="ucAngIn" inputmode="decimal" autocomplete="off" spellcheck="false" title="Type an angle (up to 3 decimals). In the current unit, or e.g. 45deg, 0.5rad, pi/6, 3pi/2, tau/8"><span id="ucUnit" class="ucunit"></span></div>
        <div class="ucrow ucact"><span class="ucfill">SVG:</span>
          <label class="chk" title="No dark background: lines and text sit directly on the screenshot"><input type="checkbox" id="ucTransp"> Transparent</label>
          <label class="chk" title="Show exact values in parentheses, e.g. 0.707 (\u221a2/2) and \u03b8 = 45\u00b0 (\u03c0/4)"><input type="checkbox" id="ucFrac"> (Fractions)</label>
          <select id="ucWhat" title="What the SVG contains"><option value="circle">Circle</option><option value="both">Circle + curves</option><option value="chart">Reference chart</option></select>
          <button id="ucCopySvg" title="Copy the picture as SVG; paste it into the screenshot with Ctrl+V">&#10064; Copy SVG</button>
          <button id="ucInsert" title="Place the picture on the current screenshot">&#8615; Insert</button></div>
        <details class="ucchart" id="ucChartBox"><summary>Reference chart (degrees, radians, \u03c4, quadrant signs)</summary><div id="ucChartView"></div></details>
        <div class="ucpresets" id="ucPresets"></div>
        <div class="uccards" id="ucCards"></div>
        <div class="uccard"><svg id="ucGraph" viewBox="0 0 440 210" aria-label="sin, cos and tan curves - click to change the angle"></svg>
          <div class="uclegend"><span style="--c:${COL.sin}">sin &theta;</span><span style="--c:${COL.cos}">cos &theta;</span><span style="--c:${COL.tan}">tan &theta;</span></div></div>
        <div class="uccard ucvec" id="ucVec"></div>
      </div>`;
    const $ = (id) => root.querySelector('#' + id);
    const NS = 'http://www.w3.org/2000/svg';
    let timer = null, last = 0;

    // ---- circle geometry: unit = R px, centre (150,150); the view shows +-1.5
    const R = 100, CX = 150, CY = 150;
    const X = (x) => CX + x * R, Y = (y) => CY - y * R;
    const L = (x1, y1, x2, y2, c, w = 2, extra = '') => `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${c}" stroke-width="${w}" ${extra}/>`;
    /** export options while a picture for copying is built: transparent background, exact fractions in parentheses */
    const EXP = { tp: false, frac: false };
    const HALO = 'stroke="#0b1220" stroke-width="3" stroke-linejoin="round" paint-order="stroke"'; // keeps light text readable on any screenshot
    const T = (x, y, s, c, anchor = 'middle', size = 12, extra = '') => `<text ${EXP.tp && !/stroke/.test(extra) ? HALO + ' ' : ''}x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="${c}" font-size="${size}" ${/font-weight/.test(extra) ? '' : 'font-weight="700" '}text-anchor="${anchor}" ${extra}>${esc(s)}</text>`;

    function circleMarkup(v, deg) {
      const px = X(v.cos), py = Y(v.sin);
      let s = EXP.tp ? '' : `<rect width="300" height="300" rx="10" fill="${COL.bg}"/>`;
      // axes, unit circle, tangent axis x = 1
      s += L(10, CY, 290, CY, COL.axis, 1) + L(CX, 10, CX, 290, COL.axis, 1);
      s += `<circle cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="${EXP.tp ? '#6f86c4' : '#3a4a74'}" stroke-width="1.5"/>`;
      s += L(X(1), 12, X(1), 288, '#2a3558', 1, 'stroke-dasharray="3 4"');
      s += T(X(1) + 3, CY + 13, '1', COL.axis, 'start', 10) + T(X(-1) - 3, CY + 13, '−1', COL.axis, 'end', 10);
      s += T(CX + 5, Y(1) + 3, '1', COL.axis, 'start', 10) + T(CX + 5, Y(-1) + 3, '−1', COL.axis, 'start', 10);
      // tan: ray from the origin through the point, up to the tangent line x = 1; the gold piece is tan(theta)
      const tanOk = Number.isFinite(v.tan);
      if (tanOk) {
        let ty = v.tan; const lim = 1.45;
        const k = Math.abs(ty) > lim ? lim / Math.abs(ty) : 1; // keep the drawing inside the view
        s += L(CX, CY, X(1 * k), Y(ty * k), '#51608a', 1, 'stroke-dasharray="4 3"');
        s += L(X(1), CY, X(1), Y(ty * k), COL.tan, 3);
        if (Math.abs(ty) > 0.12) s += T(X(1) + 6, (CY + Y(ty * k)) / 2 + 4, 'tan', COL.tan, 'start', 11);
      }
      // cos (along the x axis) and sin (up from the axis to the point)
      s += L(CX, CY, px, CY, COL.cos, 3.5) + L(px, CY, px, py, COL.sin, 3.5);
      if (Math.abs(v.cos) > 0.18) s += T((CX + px) / 2, CY + (v.sin >= 0 ? 14 : -6), 'cos', COL.cos, 'middle', 11);
      if (Math.abs(v.sin) > 0.18) s += T(px + (v.cos >= 0 ? -5 : 5), (CY + py) / 2 + 4, 'sin', COL.sin, v.cos >= 0 ? 'end' : 'start', 11);
      // the unit vector with an arrow head, and the angle arc
      const ux = v.cos, uy = v.sin, ah = 9, a = Math.atan2(uy, ux);
      const hx = (ang) => px - ah * Math.cos(a + ang), hy = (ang) => py + ah * Math.sin(a + ang);
      if (deg > 0.01) {
        const r = 26, n = Math.max(2, Math.ceil(deg / 6));
        let d = '';
        for (let i = 0; i <= n; i++) { const t = (v.t * i) / n; d += (i ? 'L' : 'M') + (CX + r * Math.cos(t)).toFixed(1) + ' ' + (CY - r * Math.sin(t)).toFixed(1); }
        s += `<path d="${d}" fill="none" stroke="${COL.ang}" stroke-width="2"/>`;
      }
      s += L(CX, CY, px, py, COL.vec, 3);
      s += `<path d="M${px.toFixed(1)} ${py.toFixed(1)} L${hx(0.4).toFixed(1)} ${hy(0.4).toFixed(1)} L${hx(-0.4).toFixed(1)} ${hy(-0.4).toFixed(1)}Z" fill="${COL.vec}"/>`;
      s += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5" fill="${EXP.tp ? 'none' : COL.bg}" stroke="${COL.vec}" stroke-width="2.5"/>`;
      s += T(CX + 36 * Math.cos(v.t / 2) , CY - 36 * Math.sin(v.t / 2) + 4, 'θ', COL.ang, 'middle', 13);
      const lbl = (txt, dy) => T(px + (ux >= 0 ? 8 : -8), py + (uy >= 0 ? -8 : 16) + dy, txt, COL.txt, ux >= 0 ? 'start' : 'end', 11, 'style="paint-order:stroke" stroke="#0b1220" stroke-width="3"');
      const ex = EXP.frac ? exactValues(deg) : null;
      s += lbl(`(${f3(ux)}, ${f3(uy)})`, ex ? (uy >= 0 ? -13 : 0) : 0);
      if (ex) s += lbl(`(${ex.cos}, ${ex.sin})`, uy >= 0 ? 0 : 13); // the same point with exact values
      return s;
    }

    // ---- curves: x = angle 0..360, y = -2..2 (tan is cut off outside)
    const G = { l: 34, r: 12, t: 12, b: 28, w: 440, h: 210 };
    const GX = (d) => G.l + (d / 360) * (G.w - G.l - G.r), GY = (y) => G.t + ((2 - y) / 4) * (G.h - G.t - G.b);
    function graphMarkup(v, deg) {
      let s = EXP.tp ? '' : `<rect width="${G.w}" height="${G.h}" rx="10" fill="${COL.bg}"/>`;
      for (const y of [-2, -1, 0, 1, 2]) {
        s += L(G.l, GY(y), G.w - G.r, GY(y), y === 0 ? COL.axis : EXP.tp ? '#5a6b94' : COL.grid, y === 0 ? 1.2 : 1);
        s += T(G.l - 5, GY(y) + 4, String(y), COL.axis, 'end', 10, 'font-weight="400"');
      }
      for (const d of [0, 90, 180, 270, 360]) {
        s += L(GX(d), G.t, GX(d), G.h - G.b, EXP.tp ? '#5a6b94' : COL.grid, 1);
        s += T(GX(d), G.h - G.b + 15, tickText(d, st.mode), COL.ang, d === 0 ? 'start' : d === 360 ? 'end' : 'middle', 10.5, 'font-weight="600"');
      }
      const path = (fn, c, clip) => {
        let d = '', pen = false, prev = null;
        for (let a = 0; a <= 360; a += clip ? 0.5 : 2) {
          const y = fn(a);
          const bad = !Number.isFinite(y) || Math.abs(y) > 2.4 || (clip && prev !== null && Math.sign(y) !== Math.sign(prev) && Math.abs(y - prev) > 1);
          if (bad) { pen = false; prev = Number.isFinite(y) ? y : null; continue; }
          d += (pen ? 'L' : 'M') + GX(a).toFixed(1) + ' ' + GY(y).toFixed(1);
          pen = true; prev = y;
        }
        return `<path d="${d}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/>`;
      };
      const rad = (a) => (a * Math.PI) / 180;
      s += path((a) => Math.sin(rad(a)), COL.sin) + path((a) => Math.cos(rad(a)), COL.cos);
      s += path((a) => { const c = Math.cos(rad(a)); return Math.abs(c) < 1e-9 ? NaN : Math.sin(rad(a)) / c; }, COL.tan, true);
      // the cursor follows the angle
      const x = GX(deg);
      s += L(x, G.t, x, G.h - G.b, COL.ang, 1.5, 'stroke-dasharray="4 3"');
      for (const [val, c] of [[v.sin, COL.sin], [v.cos, COL.cos], [v.tan, COL.tan]]) {
        if (Number.isFinite(val) && Math.abs(val) <= 2.2) s += `<circle cx="${x.toFixed(1)}" cy="${GY(val).toFixed(1)}" r="4" fill="${c}" stroke="${COL.bg}" stroke-width="1.5"/>`;
      }
      return s;
    }

    // ---- numbers
    function cards(v, deg) {
      const ex = exactValues(deg);
      const at = angleText(deg, st.mode);
      const item = (cls, label, val, sub, copy) => `<button class="ucc ${cls}" data-copy="${esc(copy)}" title="Click to copy ${esc(copy)}"><span class="l">${label}</span><span class="v">${esc(val)}</span><span class="s">${esc(sub || ' ')}</span></button>`;
      $('ucCards').innerHTML =
        item('ang', 'θ', at.main, at.alt || (st.mode === 'deg' ? trim((deg * Math.PI) / 180, 3) + ' rad' : trim(deg, 3) + '°'), at.main) +
        item('sin', 'sin θ', f3(v.sin), ex ? '= ' + ex.sin : '', f3(v.sin)) +
        item('cos', 'cos θ', f3(v.cos), ex ? '= ' + ex.cos : '', f3(v.cos)) +
        item('tan', 'tan θ', Number.isFinite(v.tan) ? f3(v.tan) : 'undefined', ex && ex.tan ? '= ' + ex.tan : '', Number.isFinite(v.tan) ? f3(v.tan) : 'undefined');
    }
    function vector(v) {
      const c = f3(v.cos), s = f3(v.sin);
      const bar = (val, col, lbl) => {
        const w = Math.abs(val) * 50;
        return `<div class="ucbar"><span class="bl" style="color:${col}">${lbl}</span><svg viewBox="-60 0 120 12"><line x1="-50" y1="6" x2="50" y2="6" stroke="#1f2b45" stroke-width="1"/><line x1="0" y1="1" x2="0" y2="11" stroke="#566080"/>` +
          `<rect x="${val >= 0 ? 0 : -w}" y="2" width="${w.toFixed(1)}" height="8" rx="2" fill="${col}"/></svg><span class="bv" style="color:${col}">${val >= 0 ? '+' : ''}${f3(val)}</span></div>`;
      };
      $('ucVec').innerHTML = `
        <div class="uvh"><b>Unit vector</b> <span>u(θ) = &lang;cos θ, sin θ&rang;</span><button id="ucCopyVec" title="Copy the vector">&#10064; copy</button></div>
        ${bar(v.cos, COL.cos, 'x = cos θ')}${bar(v.sin, COL.sin, 'y = sin θ')}
        <div class="uvf">u = <i style="color:${COL.cos}">${c}</i> <b>î</b> + <i style="color:${COL.sin}">${s}</i> <b>ĵ</b> &nbsp;=&nbsp; &lang;<i style="color:${COL.cos}">${c}</i>, <i style="color:${COL.sin}">${s}</i>&rang;</div>
        <div class="uvf dim">|u| = √(cos²θ + sin²θ) = √(${f3(v.cos * v.cos)} + ${f3(v.sin * v.sin)}) = <b>${f3(Math.hypot(v.cos, v.sin))}</b></div>`;
    }

    /** A self-contained SVG of the current picture (circle, optionally the curves, and a caption) for copying / pasting into a screenshot */
    /** other common form of the angle for the parentheses: degrees -> pi fraction, radians / tau -> degrees (only for multiples of 15 degrees) */
    function commonAngle(deg) {
      if (Math.abs(deg / 15 - Math.round(deg / 15)) > 1e-9) return '';
      return st.mode === 'deg' ? angleText(deg, 'rad').main : trim(deg, 3) + '\u00b0';
    }
    function exportSvg(what, opt = {}) {
      if (what === 'chart') return chartSvg(opt);
      const deg = st.deg >= 360 ? 360 : wrap(st.deg), v = values(deg);
      const both = what !== 'circle';
      EXP.tp = !!opt.tp; EXP.frac = !!opt.frac;
      try {
        const ex = EXP.frac ? exactValues(deg) : null, ca = EXP.frac ? commonAngle(deg) : '';
        const W = both ? 440 : 340, ox = (W - 300) / 2, lines = EXP.frac ? 2 : 1;
        const capY = (both ? 300 + 8 + 210 : 300) + 22, H = capY + (lines - 1) * 19 + 12;
        const at = angleText(deg, st.mode);
        const f = (x) => (Number.isFinite(x) ? f3(x) : 'undefined');
        const par = (t) => (t ? ` (${t})` : '');
        const halo = EXP.tp ? ' ' + HALO : '';
        const parts = [
          [COL.ang, `\u03b8 = ${at.main}${par(ca)}`],
          [COL.sin, `sin ${f(v.sin)}${par(ex && ex.sin)}`],
          [COL.cos, `cos ${f(v.cos)}${par(ex && ex.cos)}`],
          [COL.tan, `tan ${f(v.tan)}${par(ex && ex.tan)}`],
        ];
        const row = (items, y) => `<text x="${W / 2}" y="${y}" text-anchor="middle" font-size="${EXP.frac ? 13 : 14}" font-weight="700"${halo}>` +
          items.map(([c, t], k) => `<tspan fill="${c}"${k ? ' dx="14"' : ''}>${esc(t)}</tspan>`).join('') + '</text>';
        const cap = EXP.frac ? row(parts.slice(0, 1), capY) + row(parts.slice(1), capY + 19) : row(parts, capY);
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="'Segoe UI', Helvetica, Arial, sans-serif">` +
          (EXP.tp ? '' : `<rect width="${W}" height="${H}" rx="12" fill="${COL.bg}"/>`) +
          `<g transform="translate(${ox},0)">${circleMarkup(v, deg)}</g>` +
          (both ? `<g transform="translate(${(W - G.w) / 2},308)">${graphMarkup(v, deg)}</g>` : '') + cap + `</svg>`;
      } finally { EXP.tp = false; EXP.frac = false; } // the live view is never affected
    }
    const what = () => $('ucWhat').value;
    const opts = () => ({ tp: $('ucTransp').checked, frac: $('ucFrac').checked });
    function render() {
      const deg = wrap(st.deg), v = values(deg);
      const shown = st.deg >= 360 ? 360 : deg;
      $('ucCircle').innerHTML = circleMarkup(values(shown), shown); $('ucGraph').innerHTML = graphMarkup(values(shown), shown); cards(values(shown), shown); vector(values(shown));
      $('ucSlider').value = String(Math.round(shown * 100) / 100);
      const at = angleText(shown, st.mode);
      $('ucAngle').textContent = at.main;
      $('ucUnit').textContent = UNIT_SUFFIX[st.mode];
      if (root.ownerDocument.activeElement !== $('ucAngIn')) { $('ucAngIn').value = angleInput(shown, st.mode); $('ucAngIn').classList.remove('bad'); }
      root.querySelectorAll('#ucModes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === st.mode));
      root.querySelectorAll('#ucPresets button').forEach((b) => b.classList.toggle('on', Math.abs(+b.dataset.deg - shown) < 0.5));
      void v;
    }
    function presets() {
      $('ucPresets').innerHTML = [...PRESETS, 360].map((d) => `<button data-deg="${d}" title="${d}°">${esc(tickText(d, st.mode))}</button>`).join('');
    }
    const setDeg = (d, persist = true) => { st.deg = Math.min(360, Math.max(0, d)); render(); if (persist) hooks.save(); };

    // ---- interaction
    function angleFrom(e, svg, cx, cy) {
      const r = svg.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * (svg.viewBox.baseVal.width) - cx;
      const y = cy - ((e.clientY - r.top) / r.height) * (svg.viewBox.baseVal.height);
      return { x, y };
    }
    function snap(d, e) { return e.shiftKey ? Math.round(d / 15) * 15 : Math.round(d); }
    function drag(svg, calc) {
      svg.addEventListener('pointerdown', (e) => {
        stop();
        svg.setPointerCapture(e.pointerId);
        setDeg(calc(e));
        const move = (ev) => setDeg(calc(ev), false);
        const up = () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); hooks.save(); };
        svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', up);
      });
    }
    drag($('ucCircle'), (e) => {
      const p = angleFrom(e, $('ucCircle'), CX, CY);
      return snap(wrap((Math.atan2(p.y + 0, p.x) * 180) / Math.PI), e);
    });
    drag($('ucGraph'), (e) => {
      const r = $('ucGraph').getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * G.w;
      return snap(((x - G.l) / (G.w - G.l - G.r)) * 360, e);
    });
    $('ucCircle').addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 15 : 1;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { setDeg(wrap(st.deg - step)); e.preventDefault(); }
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { setDeg(wrap(st.deg + step)); e.preventDefault(); }
    });
    $('ucSlider').addEventListener('input', (e) => { stop(); setDeg(+e.target.value); });
    root.addEventListener('click', (e) => {
      const m = e.target.closest('[data-mode]');
      if (m) { st.mode = m.dataset.mode; presets(); render(); hooks.save(); return; }
      const p = e.target.closest('#ucPresets [data-deg]');
      if (p) { stop(); setDeg(+p.dataset.deg); return; }
      const c = e.target.closest('[data-copy]');
      if (c) { hooks.copy(c.dataset.copy, 'Value'); return; }
      if (e.target.closest('#ucCopyVec')) { const v = values(st.deg); hooks.copy(`<${f3(v.cos)}, ${f3(v.sin)}>`, 'Unit vector'); return; }
      if (e.target.closest('#ucCopySvg')) { hooks.copy(exportSvg(what(), opts()), 'Unit circle SVG'); return; }
      if (e.target.closest('#ucInsert')) { if (hooks.insert) hooks.insert(exportSvg(what(), opts())); return; }
      if (e.target.closest('#ucPlay')) { timer ? stop() : play(); }
    });
    function play() {
      if (timer) return;
      if (st.deg >= 360) st.deg = 0;
      last = performance.now();
      $('ucPlay').innerHTML = '&#10074;&#10074; Pause';
      const tick = (now) => {
        st.deg = (st.deg + ((now - last) / 1000) * 30) % 360; last = now;
        render();
        timer = requestAnimationFrame(tick);
      };
      timer = requestAnimationFrame(tick);
    }
    function stop() {
      if (!timer) return;
      cancelAnimationFrame(timer); timer = null;
      $('ucPlay').innerHTML = '&#9654; Play';
      hooks.save();
    }
    // typed angle: live while typing (invalid text is marked), committed on Enter / leaving the box, Esc restores
    const angIn = $('ucAngIn');
    angIn.addEventListener('input', () => {
      const d = parseAngle(angIn.value, st.mode);
      angIn.classList.toggle('bad', Number.isNaN(d));
      if (!Number.isNaN(d)) { stop(); st.deg = d; render(); }
    });
    angIn.addEventListener('change', () => { const d = parseAngle(angIn.value, st.mode); if (!Number.isNaN(d)) { st.deg = d; hooks.save(); } angIn.value = angleInput(Math.min(360, wrap(st.deg) || (st.deg >= 360 ? 360 : 0)), st.mode); angIn.classList.remove('bad'); render(); });
    angIn.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { angIn.blur(); }
      if (e.key === 'Escape') { angIn.value = angleInput(st.deg >= 360 ? 360 : wrap(st.deg), st.mode); angIn.classList.remove('bad'); angIn.blur(); }
    });
    $('ucTransp').checked = !!st.tp; $('ucFrac').checked = !!st.frac;
    for (const [id, k] of [['ucTransp', 'tp'], ['ucFrac', 'frac']]) $(id).addEventListener('change', () => { st[k] = $(id).checked; hooks.save(); });
    $('ucChartBox').addEventListener('toggle', () => { if ($('ucChartBox').open && !$('ucChartView').firstChild) $('ucChartView').innerHTML = chartSvg(); });
    presets();
    render();
    return { render, stop, presets };
  };
})();
