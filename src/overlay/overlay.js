'use strict';
const $ = (id) => document.getElementById(id);
const sel = $('sel'), dim = $('dim'), lbl = $('lbl'), gv = $('gv'), gh = $('gh');
let start = null, rect = null, finished = false;
let zones = [], hover = null, moved = false;  // zones: windows in CSS px, top-most first

// The window is created once and re-used: reset all state whenever a new screenshot arrives.
function reset() {
  start = rect = hover = null; finished = false; moved = false; zones = [];
  $('hov').style.display = 'none';
  sel.style.display = lbl.style.display = 'none';
  dim.style.display = '';
  $('hint').style.display = '';
}
async function setImage(url) {
  reset();
  const im = new Image();
  im.src = url;
  try { await im.decode(); } catch { /* show it anyway */ }
  $('bg').style.backgroundImage = `url(${url})`;
  window.api.overlayReady(); // the backend positions and shows the window once the picture is ready
}
const fetchImage = () => window.api.overlayInit().then((d) => {
  if (!d) return;
  const k = innerWidth / (d.imgW || innerWidth); // screenshot px -> CSS px
  setImage(d.url).then(() => { zones = (d.wins || []).map((w) => ({ x: w.x * k, y: w.y * k, w: w.w * k, h: w.h * k, title: w.title })); });
});
if (window.api.onOverlayPending) window.api.onOverlayPending(fetchImage);
fetchImage();

const finish = (r) => { if (!finished) { finished = true; window.api.overlayDone(r); } };

/** Highlight the top-most window under the cursor (only while no drag is in progress). */
function hoverAt(x, y) {
  hover = start && moved ? null : zones.find((z) => x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h) || null;
  const hv = $('hov');
  if (!hover) { hv.style.display = 'none'; if (!start) lbl.style.display = 'none'; return; }
  Object.assign(hv.style, { display: 'block', left: hover.x + 'px', top: hover.y + 'px', width: hover.w + 'px', height: hover.h + 'px' });
  lbl.textContent = `${hover.title || 'Window'}  ${Math.round(hover.w)} × ${Math.round(hover.h)}`;
  lbl.style.display = 'block';
  lbl.style.left = Math.min(Math.max(hover.x, 0), innerWidth - 240) + 'px';
  lbl.style.top = (hover.y > 26 ? hover.y - 26 : hover.y + 6) + 'px';
}
function update(x, y) {
  gv.style.left = x + 'px';
  gh.style.top = y + 'px';
  if (start && !moved && Math.hypot(x - start.x, y - start.y) > 4) { moved = true; $('hov').style.display = 'none'; dim.style.display = 'none'; $('hint').style.display = 'none'; }
  hoverAt(x, y);
  if (!start || !moved) return;
  const l = Math.min(start.x, x), t = Math.min(start.y, y);
  const w = Math.abs(x - start.x), h = Math.abs(y - start.y);
  rect = { x: l, y: t, w, h };
  Object.assign(sel.style, { display: 'block', left: l + 'px', top: t + 'px', width: w + 'px', height: h + 'px' });
  lbl.textContent = `${w} × ${h}`;
  lbl.style.display = 'block';
  lbl.style.left = Math.min(l, innerWidth - 90) + 'px';
  lbl.style.top = (t > 26 ? t - 26 : t + h + 6) + 'px';
}

addEventListener('mousedown', (e) => {
  if (e.button === 2) return finish(null);
  if (e.button !== 0) return;
  start = { x: e.clientX, y: e.clientY };
  moved = false;
  update(e.clientX, e.clientY);
});
addEventListener('mousemove', (e) => update(e.clientX, e.clientY));
addEventListener('mouseup', (e) => {
  if (e.button !== 0 || !start) return;
  const wasMoved = moved, h = hover;
  update(e.clientX, e.clientY);
  if (!wasMoved && h) return finish({ x: h.x, y: h.y, w: h.w, h: h.h }); // plain click on a highlighted window
  if (rect && rect.w > 2 && rect.h > 2) finish(rect);
  else { start = rect = null; moved = false; sel.style.display = lbl.style.display = 'none'; dim.style.display = ''; }
});
addEventListener('keydown', (e) => { if (e.key === 'Escape') finish(null); });
addEventListener('contextmenu', (e) => { e.preventDefault(); finish(null); });
