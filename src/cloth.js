const SIZE = 240;      // fabric width in world units
import { findContacts, resolveContacts } from './collide.js';

const ITERATIONS = 10; // higher = firmer but slower
export const FLOOR = 240; // y points down

export function createCloth(N = 48) {
  const points = [], links = [], tris = [], edge = [];
  const GAP = SIZE / N, WIDE = Math.round(N / 8);
  const at = (i, j) => points[j * (N + 1) + i];

  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const u = i * GAP, v = j * GAP; // position on the flat pattern
      const x = u - SIZE / 2, y = v - 180, z = Math.sin(i * 0.5) * 3 * (j / N);
      points.push({ u, v, x, y, z, px: x, py: y, pz: z, held: false,
        pin: j === 0 && (i === 0 || i === N), n: new Set() });
    }
  }
  const link = (p, q, type) => {
    links.push({ p, q, type, len: Math.hypot(p.u - q.u, p.v - q.v) });
    p.n.add(q); q.n.add(p);
  };
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      if (i < N) link(at(i, j), at(i + 1, j), 'thread');
      if (j < N) link(at(i, j), at(i, j + 1), 'thread');
      if (i < N && j < N) {
        const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
        link(a, c, 'shear'); link(b, d, 'shear');
        tris.push([a, b, c], [a, c, d]);
      }
      if (i < N - 1) link(at(i, j), at(i + 2, j), 'bend');
      if (j < N - 1) link(at(i, j), at(i, j + 2), 'bend');
      if (i <= N - WIDE) link(at(i, j), at(i + WIDE, j), 'wide'); // resists large folds
      if (j <= N - WIDE) link(at(i, j), at(i, j + WIDE), 'wide');
    }
  }
  for (let i = 0; i < N; i++) edge.push([at(i, 0), at(i + 1, 0)], [at(N, i), at(N, i + 1)],
    [at(i, N), at(i + 1, N)], [at(0, i), at(0, i + 1)]);
  return { points, links, tris, edge, torn: false, gap: GAP, reach: new Map() };
}

const maxStretch = s => 1.02 + s.elasticity * 0.8; // 2% to 82% longer

// Spatial hash: only compare points that are in neighbouring cells
function selfCollide(points, GAP) {
  const THICK = GAP * 0.9; // closest two separate parts of the cloth may get
  const cells = new Map();
  const key = (x, y, z) => (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
  for (const p of points) {
    const x = Math.floor(p.x / THICK), y = Math.floor(p.y / THICK), z = Math.floor(p.z / THICK);
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) for (let k = z - 1; k <= z + 1; k++) {
      const near = cells.get(key(i, j, k));
      if (!near) continue;
      for (const q of near) {
        if (Math.abs(p.u - q.u) < GAP * 2.5 && Math.abs(p.v - q.v) < GAP * 2.5) continue; // neighbours
        const dx = p.x - q.x, dy = p.y - q.y, dz = p.z - q.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const wp = p.held || p.pin ? 0 : 1, wq = q.held || q.pin ? 0 : 1;
        if (d2 >= THICK * THICK || d2 === 0 || !(wp + wq)) continue;
        const d = Math.sqrt(d2), c = (THICK - d) / d / (wp + wq);
        p.x += dx * c * wp; p.y += dy * c * wp; p.z += dz * c * wp;
        q.x -= dx * c * wq; q.y -= dy * c * wq; q.z -= dz * c * wq;
      }
    }
    const k = key(x, y, z);
    if (cells.has(k)) cells.get(k).push(p); else cells.set(k, [p]);
  }
}

// Shortest way from a to p through the fabric that is still in one piece
function distance(cloth, a, p) {
  const straight = Math.hypot(p.u - a.u, p.v - a.v);
  if (!cloth.torn) return straight;
  let map = cloth.reach.get(a);
  if (!map) { // walk outwards from a once, and remember the result until the next rip
    map = new Map([[a, 0]]);
    const queue = [a];
    for (let i = 0; i < queue.length; i++) {
      const x = queue[i];
      for (const y of x.n) {
        const d = map.get(x) + Math.hypot(x.u - y.u, x.v - y.v);
        if (d < (map.get(y) ?? Infinity) - 0.01) { map.set(y, d); queue.push(y); }
      }
    }
    cloth.reach.set(a, map);
  }
  return Math.max(straight, (map.get(p) ?? Infinity) * 0.96);
}

export function step(cloth, state) {
  checkOverpull(cloth, state);
  const { points, links } = cloth;
  const { gravity, elasticity, stiffness } = state;
  const bend = 0.005 + stiffness * stiffness * 0.8;
  const wide = stiffness * stiffness * 0.4;
  const limit = maxStretch(state);
  const soft = 1 - 0.85 * elasticity;
  const fixed = p => p.held || p.pin;

  const maxMove = cloth.gap * 0.6; // nothing may jump through a layer in one step
  const thickness = cloth.gap * 0.45;
  // the search is the slow part, so its result is reused for one more step
  if (!cloth.age || cloth.searched !== cloth.tris) {
    cloth.contacts = findContacts(cloth, thickness + maxMove * 4);
    cloth.searched = cloth.tris;
    cloth.age = 2;
  }
  cloth.age--;
  const contacts = cloth.contacts;
  for (const p of points) {
    // a held point travels toward the finger at a limited speed
    if (p.held && p.target) {
      const dx = p.target.x - p.x, dy = p.target.y - p.y, dz = p.target.z - p.z;
      const k = Math.min(1, maxMove * 4 / (Math.hypot(dx, dy, dz) || 1));
      p.x += dx * k; p.y += dy * k; p.z += dz * k;
    } else p.target = null;
    if (fixed(p)) { p.px = p.x; p.py = p.y; p.pz = p.z; continue; }
    const vx = (p.x - p.px) * 0.98, vy = (p.y - p.py) * 0.98, vz = (p.z - p.pz) * 0.98;
    const fall = vy + (gravity ? 0.3 : 0);
    const k = Math.min(1, maxMove / (Math.hypot(vx, fall, vz) || 1));
    p.px = p.x; p.py = p.y; p.pz = p.z;
    p.x += vx * k; p.y += fall * k; p.z += vz * k;
  }
  // pins that are further apart than the fabric reaches get drawn together
  const pins = points.filter(fixed);
  for (let n = 0; n < 8; n++) {
    for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) {
      const a = pins[i], b = pins[j];
      const wa = a.held ? 0 : 1, wb = b.held ? 0 : 1;
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const max = distance(cloth, a, b) * limit;
      if (d <= max || !(wa + wb)) continue;
      const k = (d - max) / d * 0.5 / (wa + wb);
      a.x += dx * k * wa; a.y += dy * k * wa; a.z += dz * k * wa;
      b.x -= dx * k * wb; b.y -= dy * k * wb; b.z -= dz * k * wb;
      for (const p of [a, b]) { p.px = p.x; p.py = p.y; p.pz = p.z; }
    }
  }
  // tethers: no point may get further from a pin or finger than the fabric reaches
  const tethers = [];
  for (const a of points.filter(fixed)) {
    for (const p of points) {
      if (fixed(p)) continue;
      const along = distance(cloth, a, p);
      if (along < Infinity) tethers.push([p, a, along * limit]);
    }
  }
  for (let n = 0; n < ITERATIONS; n++) {
    for (const [p, a, max] of tethers) {
      const dx = p.x - a.x, dy = p.y - a.y, dz = p.z - a.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= max * max) continue;
      const r = max / Math.sqrt(d2);
      p.x = a.x + dx * r; p.y = a.y + dy * r; p.z = a.z + dz * r;
    }
    for (const { p, q, type, len } of links) {
      const wp = fixed(p) ? 0 : 1, wq = fixed(q) ? 0 : 1;
      if (!wp && !wq) continue;
      const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      let k = type === 'bend' ? bend : type === 'wide' ? wide : type === 'shear' ? 0.4 * soft : soft;
      let target = len;
      if (type !== 'bend' && d > len * limit) { target = len * limit; k = 1; }
      const c = (d - target) / d * k / (wp + wq);
      p.x += dx * c * wp; p.y += dy * c * wp; p.z += dz * c * wp;
      q.x -= dx * c * wq; q.y -= dy * c * wq; q.z -= dz * c * wq;
    }
    if (n % 4 === 1) resolveContacts(contacts, thickness, FLOOR);
    for (const p of points) {
      if (p.y > FLOOR) { p.y = FLOOR; p.px += (p.x - p.px) * 0.5; p.pz += (p.z - p.pz) * 0.5; }
    }
  }
  // extra passes so over-stretched threads don't stay stretched
  for (let n = 0; n < 8; n++) {
    for (const { p, q, type, len } of links) {
      if (type === 'bend') continue;
      const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z;
      const d2 = dx * dx + dy * dy + dz * dz, max = len * limit;
      if (d2 <= max * max) continue;
      const wp = fixed(p) ? 0 : 1, wq = fixed(q) ? 0 : 1;
      if (!(wp + wq)) continue;
      const d = Math.sqrt(d2), c = (d - max) / d / (wp + wq);
      p.x += dx * c * wp; p.y += dy * c * wp; p.z += dz * c * wp;
      q.x -= dx * c * wq; q.y -= dy * c * wq; q.z -= dz * c * wq;
    }
  }
  selfCollide(points, cloth.gap);
  for (let n = 0; n < 1; n++) resolveContacts(contacts, thickness, FLOOR);
  const limitSpeed = maxMove * (points.some(p => p.held) ? 3 : 1);
  // Final speed limit, applied after all corrections. Without it, constraints and
  // collisions can feed each other until a tight fold blows up into a ball.
  for (const p of points) {
    if (p.y > FLOOR) p.y = FLOOR;
    if (fixed(p)) continue;
    const dx = p.x - p.px, dy = p.y - p.py, dz = p.z - p.pz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d > limitSpeed) {
      const k = limitSpeed / d;
      p.x = p.px + dx * k; p.y = p.py + dy * k; p.z = p.pz + dz * k;
    }
  }
}

// Cut every thread that a swipe across the screen passes over, front layer only.
// Points must have been projected to the screen already.
export function scratch(cloth, from, to) {
  const side = (ax, ay, bx, by, x, y) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  const hit = cloth.links.filter(({ p, q }) =>
    side(from.x, from.y, to.x, to.y, p.sx, p.sy) * side(from.x, from.y, to.x, to.y, q.sx, q.sy) <= 0 &&
    side(p.sx, p.sy, q.sx, q.sy, from.x, from.y) * side(p.sx, p.sy, q.sx, q.sy, to.x, to.y) < 0);
  if (!hit.length) return;
  const front = Math.min(...hit.filter(l => l.type === 'thread').map(l => (l.p.d + l.q.d) / 2));
  const gone = new Set(hit.filter(l => (l.p.d + l.q.d) / 2 < front + 25));
  if (!gone.size) return;
  for (const { p, q } of gone) { p.n.delete(q); q.n.delete(p); p.torn = q.torn = true; p.smoothed = q.smoothed = 0; }
  cloth.softening = true;
  cloth.links = cloth.links.filter(l => !gone.has(l));
  const joined = (x, y) => x.n.has(y);
  cloth.tris = cloth.tris.filter(([x, y, z]) => joined(x, y) && joined(y, z) && joined(x, z));
  cloth.edge = cloth.edge.filter(([x, y]) => joined(x, y));
  cloth.torn = true;
  cloth.reach.clear();
}

// Rip a short slit where the fabric is tightest, across the direction it is stretched
function ripTensest(cloth) {
  // stay clear of the grip itself, or only a crumb would come away in your fingers
  const near = (f, p) => Math.hypot(f.u - p.u, f.v - p.v) < cloth.gap * (f.held ? 9 : 5);
  const fixed = cloth.points.filter(p => p.held || p.pin);
  let worst = null, most = 1.005; // only threads that are actually stretched
  for (const l of cloth.links) {
    if (l.type !== 'thread' || l.len < cloth.gap * 0.5) continue;
    const ratio = Math.hypot(l.p.x - l.q.x, l.p.y - l.q.y, l.p.z - l.q.z) / l.len;
    if (ratio > most && !fixed.some(f => near(f, l.p))) { most = ratio; worst = l; }
  }
  if (!worst) return;
  const du = (worst.q.u - worst.p.u) / worst.len, dv = (worst.q.v - worst.p.v) / worst.len;
  const mu = (worst.p.u + worst.q.u) / 2, mv = (worst.p.v + worst.q.v) / 2, half = cloth.gap * 3.3;
  const a = { u: mu + dv * half, v: mv - du * half }, b = { u: mu - dv * half, v: mv + du * half };
  const turn = (p, q, r) => (q.u - p.u) * (r.v - p.v) - (q.v - p.v) * (r.u - p.u);
  cloth.links = cloth.links.filter(l => {
    const { p, q } = l;
    if (l !== worst && !(turn(a, b, p) * turn(a, b, q) <= 0 && turn(p, q, a) * turn(p, q, b) < 0)) return true;
    p.n.delete(q); q.n.delete(p);
    p.torn = q.torn = true; p.smoothed = q.smoothed = 0;
    return false;
  });
  const joined = (x, y) => x.n.has(y);
  cloth.tris = cloth.tris.filter(([x, y, z]) => joined(x, y) && joined(y, z) && joined(x, z));
  cloth.edge = cloth.edge.filter(([x, y]) => joined(x, y));
  cloth.torn = cloth.softening = true;
  cloth.reach.clear();
}

// Dragging past the stretch limit: more tearing means less extra distance is needed
function checkOverpull(cloth, state) {
  if (cloth.wait > 0) cloth.wait--;
  for (const p of cloth.points) {
    if (!p.held) { p.want = p.rippedAt = null; continue; }
    if (!p.want) continue;
    reachToward(cloth, p, state);
    const needed = 15 + (1 - state.tearing) * 200;
    const arrived = Math.hypot(p.x - p.target.x, p.y - p.target.y, p.z - p.target.z) < cloth.gap * 2;
    const moved = !p.rippedAt || Math.hypot(p.want.x - p.rippedAt.x, p.want.y - p.rippedAt.y, p.want.z - p.rippedAt.z) > 8;
    if (state.tearing > 0 && arrived && moved && p.over > needed && !cloth.wait) {
      ripTensest(cloth);
      p.rippedAt = p.want;
      cloth.wait = 5; // the rip spreads in stages, not all at once
    }
  }
}

// Round off the jagged edge a tear leaves behind. Called every frame while needed;
// each torn vertex gets a fixed number of passes, so holes don't keep growing.
export function softenTears(cloth) {
  const uses = new Map(); // edges belonging to only one triangle are the outline
  for (const tri of cloth.tris) for (let i = 0; i < 3; i++) {
    const p = tri[i], q = tri[(i + 1) % 3];
    if (uses.get(q)?.delete(p)) continue;
    if (!uses.has(p)) uses.set(p, new Set());
    uses.get(p).add(q);
  }
  const next = new Map(), edge = [];
  const add = (p, q) => { if (!next.has(p)) next.set(p, []); next.get(p).push(q); };
  for (const [p, row] of uses) for (const q of row) { edge.push([p, q]); add(p, q); add(q, p); }
  cloth.edge = edge;

  const border = p => p.u < 0.01 || p.v < 0.01 || p.u > SIZE - 0.01 || p.v > SIZE - 0.01;
  const jagged = [...next].filter(([p, n]) => p.torn && p.smoothed < 6 && n.length === 2 && !border(p) && !p.pin && !p.held);
  const keys = ['u', 'v', 'x', 'y', 'z', 'px', 'py', 'pz'];
  {
    const moves = jagged.map(([p, [a, b]]) => keys.map(k => p[k] + ((a[k] + b[k]) / 2 - p[k]) * 0.5));
    jagged.forEach(([p], i) => keys.forEach((k, j) => { p[k] = moves[i][j]; }));
  }
  for (const [p] of jagged) p.smoothed++;
  cloth.softening = jagged.length > 0;
  for (const l of cloth.links) l.len = Math.hypot(l.p.u - l.q.u, l.p.v - l.q.v);
}

// Move a held point toward the finger, but no further than the fabric allows
export function pull(cloth, p, want, state) {
  p.want = want;
  reachToward(cloth, p, state);
}

// Set the held point's target as close to the finger as the fabric allows,
// and note how far beyond that the finger is
function reachToward(cloth, p, state) {
  const want = p.want;
  const limit = maxStretch(state);
  const anchors = cloth.points.filter(a => a !== p && (a.held || a.pin));
  const t = { ...want };
  for (let n = 0; n < 4; n++) {
    for (const a of anchors) {
      const max = distance(cloth, a, p) * limit;
      const dx = t.x - a.x, dy = t.y - a.y, dz = t.z - a.z;
      const d = Math.hypot(dx, dy, dz);
      if (d <= max) continue;
      t.x = a.x + dx * max / d; t.y = a.y + dy * max / d; t.z = a.z + dz * max / d;
    }
  }
  p.target = { x: t.x, y: Math.min(FLOOR, t.y), z: t.z };
  p.over = Math.hypot(want.x - t.x, want.y - t.y, want.z - t.z);
}
