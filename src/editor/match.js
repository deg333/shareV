'use strict';
// Find items that look like a sample item: normalised cross-correlation of an RGB template against the screenshot.
// Pure functions (no DOM) so they can be unit-tested in node; the editor passes in ImageData-like {data, width, height}.
(() => {
  /** box-average downscale of RGBA data to `w2 x h2` floats, 3 channels interleaved */
  function shrink(img, f) {
    const w2 = Math.max(1, Math.floor(img.width * f)), h2 = Math.max(1, Math.floor(img.height * f));
    const out = new Float32Array(w2 * h2 * 3), sx = img.width / w2, sy = img.height / h2;
    for (let y = 0; y < h2; y++) {
      const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
      for (let x = 0; x < w2; x++) {
        const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
        let r = 0, g = 0, b = 0, n = 0;
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const i = (yy * img.width + xx) * 4; r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++; }
        const o = (y * w2 + x) * 3; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
      }
    }
    return { d: out, w: w2, h: h2, fx: img.width / w2, fy: img.height / h2 };
  }

  /**
   * @param img {data,width,height} RGBA pixels of the whole screenshot
   * @param box {x,y,w,h} the sample item, in image pixels
   * @param opt {threshold 0..1 similarity (default 0.8), budget max multiply-adds (default 1.2e9)}
   * @returns [{x,y,score}] centres of every similar item (the sample itself included), best first
   */
  function findSimilar(img, box, opt = {}) {
    const thr = opt.threshold ?? 0.8, budget = opt.budget ?? 1.2e9;
    const bx = Math.max(0, Math.round(box.x)), by = Math.max(0, Math.round(box.y));
    const bw = Math.min(img.width - bx, Math.round(box.w)), bh = Math.min(img.height - by, Math.round(box.h));
    if (bw < 4 || bh < 4) return [];
    // work on a smaller copy: the sample is at most ~20px, and the whole search stays within the budget
    let f = Math.min(1, 20 / Math.max(bw, bh));
    const cost = (k) => img.width * k * img.height * k * (bw * k) * (bh * k) * 3;
    while (cost(f) > budget && bw * f > 6 && bh * f > 6) f *= 0.85;
    const S = shrink(img, f);
    const tx = Math.round(bx / S.fx), ty = Math.round(by / S.fy), tw = Math.max(3, Math.round(bw / S.fx)), th = Math.max(3, Math.round(bh / S.fy));
    if (tx + tw > S.w || ty + th > S.h) return [];
    const n = tw * th, W = S.w, H = S.h;
    // zero-mean template per channel
    const T = new Float32Array(n * 3), mean = [0, 0, 0];
    for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) for (let c = 0; c < 3; c++) mean[c] += S.d[((ty + j) * W + tx + i) * 3 + c];
    for (let c = 0; c < 3; c++) mean[c] /= n;
    let tNorm = 0;
    for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) for (let c = 0; c < 3; c++) { const v = S.d[((ty + j) * W + tx + i) * 3 + c] - mean[c]; T[(j * tw + i) * 3 + c] = v; tNorm += v * v; }
    if (tNorm < 1e-3) return []; // a flat sample cannot be matched
    // integral images (per channel sums + all-channel sum of squares) give each window's variance quickly
    const Q = (W + 1) * (H + 1), IC = [new Float64Array(Q), new Float64Array(Q), new Float64Array(Q)], I2 = new Float64Array(Q);
    for (let y = 0; y < H; y++) {
      const r = [0, 0, 0]; let r2 = 0;
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 3, q = (y + 1) * (W + 1) + x + 1, up = y * (W + 1) + x + 1;
        for (let c = 0; c < 3; c++) { const v = S.d[o + c]; r[c] += v; r2 += v * v; IC[c][q] = IC[c][up] + r[c]; }
        I2[q] = I2[up] + r2;
      }
    }
    const win = (I, x, y) => I[(y + th) * (W + 1) + x + tw] - I[y * (W + 1) + x + tw] - I[(y + th) * (W + 1) + x] + I[y * (W + 1) + x];
    const cand = [];
    for (let y = 0; y + th <= H; y++) {
      for (let x = 0; x + tw <= W; x++) {
        let vi = win(I2, x, y);
        for (let c = 0; c < 3; c++) { const s1 = win(IC[c], x, y); vi -= (s1 * s1) / n; }
        if (vi < 1e-3) continue;
        let num = 0;
        for (let j = 0; j < th; j++) {
          let o = ((y + j) * W + x) * 3, k = j * tw * 3;
          for (let e = tw * 3; e > 0; e--) num += S.d[o++] * T[k++];
        }
        const score = num / Math.sqrt(vi * tNorm);
        if (score >= thr) cand.push({ x, y, score });
      }
    }
    // non-maximum suppression: keep the best match in every neighbourhood
    cand.sort((a, b) => b.score - a.score);
    const keep = [], dist = Math.max(2, 0.6 * Math.max(tw, th)), cells = new Map(); // grid buckets keep this fast with thousands of candidates
    for (const c of cand) {
      const gx = Math.floor(c.x / dist), gy = Math.floor(c.y / dist);
      let ok = true;
      for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1 && ok; dx++) {
        const l = cells.get((gx + dx) + ',' + (gy + dy));
        if (l) for (const k of l) if (Math.hypot(k.x - c.x, k.y - c.y) < dist) { ok = false; break; }
      }
      if (!ok) continue;
      keep.push(c);
      const key = gx + ',' + gy; if (cells.has(key)) cells.get(key).push(c); else cells.set(key, [c]);
      if (keep.length >= 2000) break;
    }
    return keep.map((c) => ({ x: Math.round((c.x + tw / 2) * S.fx), y: Math.round((c.y + th / 2) * S.fy), score: +c.score.toFixed(3) }));
  }

  /**
   * Copy a set of marker points into an array pattern (like a CAD array).
   * rect:   {mode:'rect', cols, rows, dx, dy}                    copy (c,r) is shifted by (c*dx, r*dy)
   * radial: {mode:'radial', n, sweep, cx, cy}                    n copies (the original included) rotated about (cx,cy);
   *         a sweep of 360 or more spreads them evenly round the full circle, a smaller sweep puts the last copy at `sweep`.
   *         Positive angles turn clockwise on screen.
   * The original points come first; duplicates (copies landing on the same spot) are dropped; at most 5000 points are produced.
   */
  function arrayPoints(base, o) {
    const out = [], seen = new Set(), add = (x, y) => {
      x = Math.round(x * 10) / 10 + 0; y = Math.round(y * 10) / 10 + 0; // "+ 0" turns -0 into 0
      const k = x + ',' + y; if (seen.has(k) || out.length >= 5000) return; seen.add(k); out.push([x, y]);
    };
    if (o.mode === 'radial') {
      const n = Math.max(1, Math.min(360, Math.round(o.n) || 1)), sw = +o.sweep || 0;
      const step = n < 2 ? 0 : Math.abs(sw) >= 360 ? sw / n : sw / (n - 1);
      for (let i = 0; i < n; i++) {
        const a = (i * step * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
        for (const q of base) add(o.cx + (q[0] - o.cx) * c - (q[1] - o.cy) * s, o.cy + (q[0] - o.cx) * s + (q[1] - o.cy) * c);
      }
    } else {
      const cols = Math.max(1, Math.min(200, Math.round(o.cols) || 1)), rows = Math.max(1, Math.min(200, Math.round(o.rows) || 1));
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) for (const q of base) add(q[0] + c * o.dx, q[1] + r * o.dy);
    }
    return out;
  }

  const api = { findSimilar, arrayPoints };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ShareVMatch = api;
})();
