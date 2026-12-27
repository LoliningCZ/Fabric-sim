import { pull, scratch, addFabric, removePiece, fabricAt, splitPieces, wake } from './cloth.js';
import { join, removePin, isPinned } from './joints.js';
import { sew, unpick, match, edgeLength } from './seams.js';
import { outlines, stretchTo, endOf, chainOf, reverse, snap, sideAt } from './edges.js';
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
    state.cutTarget = f;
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
  const dropAll = () => { fingers.forEach(drop); fingers.clear(); state.cutLine = state.merge = null; };
  state.changed = () => {
    freshSewing(); // after undo or redo: keep the same fabric selected if it still exists
    const f = state.selected && state.cloth.fabrics.find(o => o.id === state.selected.id);
    select(f || null);
    state.cutTarget = state.cutTarget && state.cloth.fabrics.find(o => o.id === state.cutTarget.id) || null;
    $('quality').value = state.quality;
  };
  // Let go of everything: after an error, or when a lifted finger was never reported
  state.letGo = () => {
    dropAll();
    done();
    state.paused = false;
    history.close();
    freshSewing();
  };
  addEventListener('blur', () => { if (fingers.size) state.letGo(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && fingers.size) state.letGo(); });
  // the first finger on the screen: nothing else can still be down. Runs before the tools.
  canvas.addEventListener('pointerdown', e => { if (e.isPrimary && fingers.size) state.letGo(); });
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

  // Without a chosen piece, the scissors take the first one the line touches
  const firstOnLine = (from, to) => {
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 8);
    for (let i = 0; i <= steps; i++) {
      const t = i / (steps || 1);
      const p = view.fabricUnder(state.cloth, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
      if (p) return fabricAt(state.cloth, p);
    }
    return null;
  };

  // ---- needle: choose two stretches of edge, then sew them together
  const freshSewing = () => {
    state.sewing = { parts: [], flip: false, chains: [], links: [], loops: null };
    options();
  };
  const refreshSewing = () => {
    const w = state.sewing;
    w.chains = w.parts.map(chainOf);
    w.links = [];
    if (w.chains.length === 2 && w.chains.every(c => c.length > 1)) {
      const [a, b] = w.chains, far = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
      // start with the way round that does not twist, unless it was flipped by hand
      const crossed = far(a[0], b[0]) + far(a.at(-1), b.at(-1)) > far(a[0], b.at(-1)) + far(a.at(-1), b[0]);
      w.other = crossed !== w.flip ? [...b].reverse() : b;
      const pairs = match(a, w.other), every = Math.max(1, Math.floor(pairs.length / 9));
      w.links = pairs.filter((_, i) => i % every === 0 || i === pairs.length - 1).map(({ p, q, r, t }) => [p, t < 0.5 ? q : r]);
    }
    options();
  };
  const loopOf = p => state.sewing.loops.find(l => l.place.has(p));
  const sewDown = (e, at) => {
    canvas.setPointerCapture(e.pointerId);
    const g = { x: at.clientX, y: at.clientY, startX: at.clientX, startY: at.clientY, camera: false, moved: false };
    const second = fingers.size > 0;
    fingers.set(e.pointerId, g);
    if (second) { // two fingers move the view
      for (const o of fingers.values()) { if (o.isNew && o.moved) { state.sewing.parts.pop(); refreshSewing(); } o.part = o.edge = null; o.camera = true; }
      return;
    }
    const w = state.sewing;
    w.loops = outlines(state.cloth);
    // a handle of a chosen stretch?
    let grip = null, near = 26;
    for (const part of w.parts) {
      const ends = [part.loop.points[part.from], part.loop.points[endOf(part)]];
      ends.forEach((p, k) => {
        view.project(p);
        const d = Math.hypot(p.sx - g.x, p.sy - g.y);
        if (d < near) { near = d; grip = { part, first: k === 0 }; }
      });
    }
    if (grip) { if (grip.first) reverse(grip.part); g.part = grip.part; g.handle = true; return; }
    const p = nearest(at, 34, q => Boolean(loopOf(q)));
    if (!p) { g.camera = true; return; }
    g.edge = p;
    g.part = { loop: loopOf(p), from: loopOf(p).place.get(p), delta: 0 };
    g.isNew = true;
  };
  const sewMove = (g, at) => {
    const w = state.sewing, { part } = g;
    if (g.isNew && !w.parts.includes(part)) { if (w.parts.length === 2) w.parts.pop(); w.parts.push(part); w.flip = false; }
    const current = part.loop.at[part.from] + part.delta;
    let best = null, least = Infinity;
    part.loop.points.forEach((p, i) => {
      view.project(p);
      const away = Math.hypot(p.sx - at.clientX, p.sy - at.clientY);
      let jump = Math.abs(part.loop.at[i] - current) % part.loop.total;
      jump = Math.min(jump, part.loop.total - jump);
      const d = away + jump * 0.12; // stay on this side where edges lie close together
      if (away < 90 && d < least) { least = d; best = i; }
    });
    if (best !== null) stretchTo(part, best);
    refreshSewing();
  };
  const sewUp = (g, done) => {
    const w = state.sewing;
    if (g.moved) {
      if (!g.part || !w.parts.includes(g.part)) return;
      snap(g.part, state.cloth.gap * 2.5);
      if (Math.abs(g.part.delta) < state.cloth.gap * 1.5) w.parts = w.parts.filter(p => p !== g.part); // too short
      refreshSewing();
    } else if (done && !g.handle) {
      if (g.edge) { // a tap: undo the seam here, or take the whole side
        const seam = state.cloth.seams.find(s => s.a.includes(g.edge) || s.b.includes(g.edge));
        if (seam) { history.run(() => unpick(state.cloth, seam)); freshSewing(); return; }
        const side = sideAt(g.part.loop, g.part.from);
        if (!side) return;
        if (w.parts.length === 2) w.parts.pop();
        w.parts.push(side); w.flip = false;
        refreshSewing();
      } else if (g.camera) freshSewing(); // empty space lets go of everything
    }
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
    if (state.tool === 'sew') { sewDown(e, at); return; }
    canvas.setPointerCapture(e.pointerId);
    const pin = nearest(at, 36, isPinned);
    let best = pin || nearest(at, 30);
    const g = { x: at.clientX, y: at.clientY, startX: at.clientX, startY: at.clientY,
      camera: !best, moved: false };
    fingers.set(e.pointerId, g);
    if (!best) return;
    if (state.tool === 'trash') { g.trash = best; g.camera = true; return; } // a drag still turns the view
    start(g);
    if (state.tool === 'tear') { g.tear = true; g.width = 0.3 + best.f.tearing * 0.7; return; } // only tears, nothing else
    if (state.tool === 'pin') {
      if (pin) { g.slide = g.first = pin; } else g.place = best;
      return;
    }
    // a merged pin that is fixed in the air is moved by the point that leads
    if (best.joint && !best.joint.loose) best = best.joint.points[0];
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

    if (g.part) {
      if (g.moved) sewMove(g, at);
    } else if (g.line) {
      if (!g.moved) return; // still a tap
      const start = { x: g.startX, y: g.startY }, to = { x: g.x, y: g.y };
      const target = state.cutTarget || firstOnLine(start, to);
      state.cutLine = { from: start, to, target, color: target?.color };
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
      // near another pin the two can be merged; then this one goes back to where it was
      const other = nearest(at, 30, p => isPinned(p) && p !== g.slide && p !== g.first && (!p.joint || p.joint !== g.first.joint));
      if (other && !g.slide.joint && g.slide !== g.first) { g.slide.pin = false; g.first.pin = true; g.slide = g.first; }
      state.merge = other ? { from: g.first, to: other, x: g.x, y: g.y } : null;
      state.paused = true;
      const to = !other && !g.first.joint && nearest(at, 40, p => !isPinned(p) && p.f === g.slide.f);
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
        const { from, to, target } = state.cutLine;
        g.did = Boolean(target) && cut(state.cloth, from, to, view.hidden, target, state.topOnly);
        if (g.did) splitPieces(state.cloth, target);
      }
      state.cutLine = null;
    }
    if (g.edge || g.part || state.tool === 'sew') sewUp(g, e.type === 'pointerup');
    if (g.slide && state.merge) {
      if (e.type === 'pointerup') { join(state.cloth, [state.merge.to, g.first], state.loosePins); g.did = true; }
      state.merge = null;
    }
    if (!g.moved && e.type === 'pointerup') {
      if (g.line) { // tap a piece to cut only that one, or empty space to let go of it
        const p = view.fabricUnder(state.cloth, g.x, g.y) || nearest({ clientX: g.x, clientY: g.y }, 20);
        state.cutTarget = p ? fabricAt(state.cloth, p) : null;
      }
      if (g.trash?.n.size) {
        history.run(() => removePiece(state.cloth, g.trash));
        if (!state.cloth.fabrics.includes(state.selected)) select(null);
        if (!state.cloth.fabrics.includes(state.cutTarget)) state.cutTarget = null;
      } else if (g.camera) select(null); // tap empty space to close
      if (g.place) {
        const layers = state.loosePins || !state.pinTop ? view.layersUnder(state.cloth, g.x, g.y) : [];
        if (layers.length > 1) { join(state.cloth, layers, state.loosePins); g.did = true; }
        else if (state.loosePins) say('Only one layer here');
        else { g.place.pin = true; g.did = true; wake(state.cloth); }
      }
      if (g.slide) { removePin(state.cloth, g.slide); g.did = true; } // tap a pin to remove it
    }
    drop(g);
    fingers.delete(e.pointerId);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  const on = (id, fn) => { $(id).onclick = e => fn(e.currentTarget); };
  on('clear', () => {
    const pins = state.cloth.points.filter(isPinned);
    if (pins.length) history.run(() => pins.forEach(p => removePin(state.cloth, p)));
  });
  // the small switches that belong to the scissors and the pin
  let quiet;
  const say = text => {
    $('note').textContent = text; $('note').hidden = false;
    clearTimeout(quiet);
    quiet = setTimeout(() => { $('note').hidden = true; }, 1200 + text.length * 50);
  };
  state.say = say;
  const options = () => {
    const sewing = state.tool === 'sew', w = state.sewing, ready = sewing && w?.parts.length === 2 && w.chains.every(c => c.length > 1);
    $('sewnow').hidden = $('flip').hidden = !ready;
    $('hint').hidden = !sewing || ready;
    if (sewing && !ready) $('hint').textContent = w.parts.length ? 'Now the edge to sew it to' : 'Drag along an edge, or tap a whole side';
    if (ready) {
      const [a, b] = w.chains.map(edgeLength), r = Math.max(a, b) / Math.min(a, b);
      $('sewnow').lastElementChild.textContent = r > 1.05 ? `Sew, ruffle ${r.toFixed(1)} : 1` : 'Sew';
    }
    const pin = state.tool === 'pin', top = pin ? state.pinTop : state.topOnly;
    $('hold').hidden = !pin;
    $('hold').setAttribute('aria-pressed', state.loosePins);
    $('hold').lastElementChild.textContent = state.loosePins ? 'Moves along' : 'Fixed in air';
    // a pin that moves along always takes every layer, one layer alone needs no holding
    $('layers').hidden = !(state.tool === 'scissors' || pin && !state.loosePins);
    $('layers').setAttribute('aria-pressed', top);
    $('layers').lastElementChild.textContent = top ? 'Top layer' : 'All layers';
  };
  on('flip', () => { state.sewing.flip = !state.sewing.flip; refreshSewing(); });
  on('sewnow', () => {
    const w = state.sewing, a = w.chains[0], b = w.other;
    const shared = a.filter(p => b.includes(p)).length;
    if (shared > 1) { say('These two overlap. Pick separate stretches.'); return; }
    if (![...a, ...b].every(p => p.n.size)) { freshSewing(); return; }
    history.run(() => sew(state.cloth, a, b));
    freshSewing();
  });
  on('hold', () => { state.loosePins = !state.loosePins; options(); });
  const tools = ['hand', 'pin', 'tear', 'scissors', 'sew', 'trash'];
  for (const tool of tools) on(tool, () => {
    state.tool = tool;
    freshSewing();
    for (const t of tools) $(t).setAttribute('aria-pressed', t === tool);
    options();
  });
  on('layers', () => {
    const key = state.tool === 'pin' ? 'pinTop' : 'topOnly';
    state[key] = !state[key];
    options();
  });
  on('add', () => { dropAll(); history.run(() => addFabric(state.cloth)); if (state.tool === 'sew') freshSewing(); });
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
  on('reset', () => { dropAll(); history.run(() => state.reset()); select(null); state.cutTarget = null; freshSewing(); });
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
