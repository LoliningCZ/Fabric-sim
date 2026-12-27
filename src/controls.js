import { pull, scratch, addFabric, removePiece, fabricAt, wake } from './cloth.js';
import { cut } from './cut.js';
import { setupWheel } from './wheel.js';

export function setupControls(canvas, view, state) {
  const fingers = new Map();
  const $ = id => document.getElementById(id);
  const { history } = state;
  const sliders = ['elasticity', 'stiffness', 'thickness', 'transparency', 'gloss', 'tearing'];
  let wheel;
  const select = f => { // show the settings of one fabric, or of none
    state.selected = f;
    if ($('panel').hidden === Boolean(f)) {
      $('panel').hidden = !f;
      document.body.classList.toggle('editing', Boolean(f)); // upright, this makes room for the panel
      view.resize();
    }
    if (!f) return;
    wheel.show(f.color);
    for (const key of sliders) $(key).value = Math.round(f[key] * 100);
  };
  const drop = g => {
    if (g.p) g.p.held = false;
    if (g.slide) state.paused = false;
    g.p = g.slide = null;
    clearTimeout(g.timer);
    if (g.open) { g.open = false; history.end(g.did); }
  };
  // from here until the finger lifts counts as one step for undo
  const start = g => { g.open = true; g.did = false; history.begin(); };
  const dropAll = () => { fingers.forEach(drop); fingers.clear(); state.cutLine = null; };
  state.changed = () => { // after undo or redo: keep the same fabric selected if it still exists
    const f = state.selected && state.cloth.fabrics.find(o => o.id === state.selected.id);
    select(f || null);
    $('quality').value = state.quality;
  };
  const camera = () => [...fingers.values()].filter(g => g.camera);

  const local = e => ({ clientX: e.clientX, clientY: e.clientY - canvas.getBoundingClientRect().top });
  const nearest = (e, radius, ok = () => true) => {
    const near = [];
    for (const p of state.cloth.points) {
      if (p.held || !p.n.size || !ok(p)) continue;
      view.project(p);
      const d = Math.hypot(p.sx - e.clientX, p.sy - e.clientY);
      // of several layers under the finger, prefer the one in front
      if (d < radius) near.push([d + p.d * 0.15, p]);
    }
    near.sort((a, b) => a[0] - b[0]);
    return near.find(([, p]) => !view.hidden(p))?.[1] || null; // not through the mannequin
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
      } else { g.line = true; start(g); }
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
    if (state.tool === 'trash') { g.trash = best; g.camera = true; return; } // a drag still turns the view
    start(g);
    if (state.tool === 'tear') { g.tear = true; g.width = 0.3 + best.f.tearing * 0.7; return; } // only tears, nothing else
    if (state.tool === 'pin') {
      if (pin) g.slide = pin; else g.place = best;
      return;
    }
    g.p = best;
    best.held = true; best.tight = best.f.tight = 1; best.snag = 0;
    g.depth = best.d; g.ox = best.sx - at.clientX; g.oy = best.sy - at.clientY;
    if (!pin) g.timer = setTimeout(() => { // long press selects the fabric
      drop(g); select(fabricAt(state.cloth, best)); navigator.vibrate?.(30);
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
      state.cutLine = { from: { x: g.startX, y: g.startY }, to: { x: g.x, y: g.y },
        color: state.cutLine?.color || nearest(at, 40)?.f.color };
    } else if (g.tear) {
      // more tearing makes a wider gash
      const l = Math.hypot(g.x - from.x, g.y - from.y) || 1;
      const nx = -(g.y - from.y) / l, ny = (g.x - from.x) / l;
      for (const k of [-1, 0, 1]) {
        const w = k * g.width * 8;
        state.cloth.points.forEach(view.project);
        g.did = scratch(state.cloth, { x: from.x + nx * w, y: from.y + ny * w }, { x: g.x + nx * w, y: g.y + ny * w }, view.hidden) || g.did;
      }
    } else if (g.slide && g.moved) { // pin tool: slide the pin across the fabric
      const to = nearest(at, 40, p => !p.pin);
      if (to) { g.slide.pin = false; to.pin = true; g.slide = to; state.paused = true; g.did = true; wake(state.cloth); }
    } else if (g.p && g.moved) {
      const want = view.unproject(g.x + g.ox, g.y + g.oy, g.depth);
      g.did = true;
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
    if (g.line && state.cutLine) {
      if (e.type === 'pointerup') {
        state.cloth.points.forEach(view.project);
        g.did = cut(state.cloth, state.cutLine.from, state.cutLine.to, view.hidden);
      }
      state.cutLine = null;
    }
    if (!g.moved && e.type === 'pointerup') {
      if (g.trash?.n.size) {
        history.run(() => removePiece(state.cloth, g.trash));
        if (!state.cloth.fabrics.includes(state.selected)) select(null);
      } else if (g.camera) select(null); // tap empty space to close
      if (g.place) { g.place.pin = true; g.did = true; wake(state.cloth); }
      if (g.slide) { g.slide.pin = false; g.did = true; wake(state.cloth); } // tap a pin to remove it
    }
    drop(g);
    fingers.delete(e.pointerId);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  const on = (id, fn) => { $(id).onclick = e => fn(e.currentTarget); };
  on('clear', () => {
    if (!state.cloth.points.some(p => p.pin)) return;
    history.run(() => { state.cloth.points.forEach(p => { p.pin = false; }); wake(state.cloth); });
  });
  const tools = ['hand', 'pin', 'tear', 'scissors', 'trash'];
  for (const tool of tools) on(tool, () => {
    state.tool = tool;
    for (const t of tools) $(t).setAttribute('aria-pressed', t === tool);
  });
  on('add', () => { dropAll(); history.run(() => addFabric(state.cloth)); });
  const travel = way => { dropAll(); history[way](); };
  on('undo', () => travel('undo'));
  on('redo', () => travel('redo'));
  addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    travel(key === 'y' || e.shiftKey ? 'redo' : 'undo');
  });
  on('grav', b => { state.gravity = !state.gravity; wake(state.cloth); 
    b.setAttribute('aria-pressed', !state.gravity);
    b.dataset.name = state.gravity ? 'Turn gravity off' : 'Turn gravity on';
    b.setAttribute('aria-label', b.dataset.name);
  });
  on('reset', () => { dropAll(); history.run(() => state.reset()); select(null); });
  on('home', () => view.home());
  on('close', () => select(null));
  on('full', async () => {
    try {
      if (document.fullscreenElement) { await document.exitFullscreen(); return; }
      await document.documentElement.requestFullscreen();
    } catch { /* iPhones do not support this */ }
  });

  $('full').hidden = !document.documentElement.requestFullscreen; // iPhones cannot do this
  document.addEventListener('fullscreenchange', () => {
    const b = $('full'), full = Boolean(document.fullscreenElement);
    b.setAttribute('aria-pressed', full);
    b.dataset.name = full ? 'Leave full screen' : 'Full screen';
    b.setAttribute('aria-label', b.dataset.name);
  });

  // settings of the selected fabric; one drag of a slider is one step for undo
  let editing = false;
  const edit = (key, value) => {
    const f = state.selected;
    if (!f) return;
    if (!editing) { editing = true; history.begin(); }
    f[key] = value;
    wake(state.cloth);
  };
  const done = () => { if (editing) { editing = false; history.end(true); } };
  wheel = setupWheel($('wheel'), $('dot'), $('light'), color => edit('color', color), done);
  for (const key of sliders) {
    $(key).oninput = e => edit(key, e.target.value / 100);
    $(key).onchange = done;
  }
}
