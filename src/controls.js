import { pull, scratch, softenTears } from './cloth.js';
import { cut } from './cut.js';
import { setupWheel } from './wheel.js';

export function setupControls(canvas, view, state) {
  const fingers = new Map();
  const $ = id => document.getElementById(id);
  const select = on => { state.selected = on; $('panel').hidden = !on; };
  const drop = g => {
    if (g.p) g.p.held = false;
    if (g.slide) state.paused = false;
    g.p = g.slide = null;
    clearTimeout(g.timer);
  };
  const camera = () => [...fingers.values()].filter(g => g.camera);

  const local = e => ({ clientX: e.clientX, clientY: e.clientY - canvas.getBoundingClientRect().top });
  const nearest = (e, radius, ok = () => true) => {
    let best = null;
    for (const p of state.cloth.points) {
      if (p.held || !p.n.size || !ok(p)) continue;
      view.project(p);
      const d = Math.hypot(p.sx - e.clientX, p.sy - e.clientY);
      if (d < radius) { best = p; radius = d; }
    }
    return best;
  };

  canvas.addEventListener('pointerdown', e => {
    const at = local(e);
    if (state.tool === 'scissors') {
      canvas.setPointerCapture(e.pointerId);
      const g = { x: at.clientX, y: at.clientY, startX: at.clientX, startY: at.clientY, camera: false, moved: false };
      if (fingers.size) { // a second finger means move the camera instead
        state.cutLine = null;
        for (const other of fingers.values()) { other.line = false; other.camera = true; }
        g.camera = true;
      } else g.line = true;
      fingers.set(e.pointerId, g);
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    const pin = nearest(at, 36, p => p.pin);
    const best = pin || nearest(at, 30);
    const g = { x: at.clientX, y: at.clientY, startX: at.clientX, startY: at.clientY,
      camera: !best, moved: false };
    fingers.set(e.pointerId, g);
    if (!best) return;
    if (state.tool === 'tear') { g.tear = true; return; } // only tears, nothing else
    if (state.tool === 'pin') {
      if (pin) g.slide = pin; else g.place = best;
      return;
    }
    g.p = best;
    best.held = true;
    g.depth = best.d; g.ox = best.sx - at.clientX; g.oy = best.sy - at.clientY;
    if (!pin) g.timer = setTimeout(() => { // long press selects the fabric
      drop(g); select(true); navigator.vibrate?.(30);
    }, 500);
  });

  canvas.addEventListener('pointermove', e => {
    const at = local(e);
    const g = fingers.get(e.pointerId);
    if (!g) return;
    const before = camera().map(f => ({ x: f.x, y: f.y }));
    const dx = at.clientX - g.x, dy = at.clientY - g.y;
    const from = { x: g.x, y: g.y };
    g.x = at.clientX; g.y = at.clientY;
    if (Math.hypot(g.x - g.startX, g.y - g.startY) > 8) { g.moved = true; clearTimeout(g.timer); }

    if (g.line) {
      state.cutLine = { from: { x: g.startX, y: g.startY }, to: { x: g.x, y: g.y } };
    } else if (g.tear) {
      if (!state.tearing) return;
      // more tearing makes a wider gash
      const l = Math.hypot(g.x - from.x, g.y - from.y) || 1;
      const nx = -(g.y - from.y) / l, ny = (g.x - from.x) / l;
      for (const k of [-1, 0, 1]) {
        const w = k * state.tearing * 8;
        state.cloth.points.forEach(view.project);
        scratch(state.cloth, { x: from.x + nx * w, y: from.y + ny * w }, { x: g.x + nx * w, y: g.y + ny * w });
      }
    } else if (g.slide && g.moved) { // pin tool: slide the pin across the fabric
      const to = nearest(at, 40, p => !p.pin);
      if (to) { g.slide.pin = false; to.pin = true; g.slide = to; state.paused = true; }
    } else if (g.p && g.moved) {
      const want = view.unproject(g.x + g.ox, g.y + g.oy, g.depth);
      pull(state.cloth, g.p, want, state);
    } else if (g.camera) {
      const now = camera();
      if (now.length === 1) { // one finger: orbit
        view.yaw -= dx * 0.008;
        view.pitch = Math.max(-1.3, Math.min(1.3, view.pitch + dy * 0.006));
      } else { // two fingers: pan and pinch zoom
        const mid = a => ({ x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2 });
        const gap = a => Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1;
        const m0 = mid(before), m1 = mid(now);
        const zoom = Math.max(0.3, Math.min(4, view.zoom * gap(now) / gap(before)));
        const r = zoom / view.zoom, cx = view.W / 2, cy = view.H / 2;
        view.panX = m1.x - cx - (m0.x - cx - view.panX) * r;
        view.panY = m1.y - cy - (m0.y - cy - view.panY) * r;
        view.zoom = zoom;
      }
    }
  });

  const release = e => {
    const g = fingers.get(e.pointerId);
    if (!g) return;
    if (g.tear) softenTears(state.cloth);
    if (g.line && state.cutLine) {
      if (e.type === 'pointerup') {
        state.cloth.points.forEach(view.project);
        cut(state.cloth, state.cutLine.from, state.cutLine.to);
      }
      state.cutLine = null;
    }
    if (!g.moved && e.type === 'pointerup') {
      if (g.camera) select(false); // tap empty space to close
      if (g.place) g.place.pin = true;
      if (g.slide) g.slide.pin = false; // tap a pin to remove it
    }
    drop(g);
    fingers.delete(e.pointerId);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  const on = (id, fn) => { $(id).onclick = e => fn(e.currentTarget); };
  on('clear', () => state.cloth.points.forEach(p => { p.pin = false; }));
  for (const tool of ['hand', 'pin', 'tear', 'scissors']) on(tool, () => {
    state.tool = tool;
    for (const t of ['hand', 'pin', 'tear', 'scissors']) $(t).setAttribute('aria-pressed', t === tool);
  });
  on('grav', b => { state.gravity = !state.gravity; b.textContent = state.gravity ? 'Gravity off' : 'Gravity on'; });
  on('reset', () => { fingers.forEach(drop); fingers.clear(); state.reset(); });
  on('home', () => view.home());
  on('close', () => select(false));
  on('full', async () => {
    try {
      await document.documentElement.requestFullscreen();
      await screen.orientation.lock('landscape');
    } catch { /* iPhones do not support this; rotate by hand */ }
  });
  setupWheel($('wheel'), $('dot'), $('light'), state);
  $('elasticity').oninput = e => { state.elasticity = e.target.value / 100; };
  $('stiffness').oninput = e => { state.stiffness = e.target.value / 100; };
  $('transparency').oninput = e => { state.transparency = e.target.value / 100; };
  $('gloss').oninput = e => { state.gloss = e.target.value / 100; };
  $('tearing').oninput = e => { state.tearing = e.target.value / 100; };
}
