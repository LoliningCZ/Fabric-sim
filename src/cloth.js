import { tidySeams, gather, seamMarks, seamPairs, holdSeams } from './seams.js';
import { tidyJoints, wakeJoined, tiesOf, checkMet, leader, follow, loosePairs } from './joints.js';
import { findContacts, resolveContacts, selfCollide, findPokes, pokeCount, pokes, unpoke } from './collide.js';

const SIZE = 240;      // fabric width in world units
const ITERATIONS = 10; // higher = firmer but slower
export const FLOOR = 240; // y points down

const APART = 1000;       // each fabric has its own area on the flat pattern

// Everything made of fabric lives in one cloth, so that all pieces touch each other
export function emptyCloth(N = 48) {
  return { N, gap: SIZE / N, points: [], links: [], tris: [], edge: [], fabrics: [], joints: [], seams: [], torn: false, reach: new Map(),
    contacts: [], margin: 0, speed: 1 };
}

export const THICK = 10;    // the thickest fabric, in world units (she is 420 tall)
const LOOK = { color: '#4a7fc4', elasticity: 0.3, stiffness: 0.2, thickness: 0, transparency: 0, gloss: 0.2, tearing: 0 };
const unused = (cloth, key) => { let n = 0; while (cloth.fabrics.some(f => f[key] === n)) n++; return n; };

// Lay a new fabric flat on the floor. A height of 1 is the square one, 2 is twice as long.
export function addFabric(cloth, height = 2) {
  const { N, gap: GAP, points, links, tris, edge } = cloth;
  const M = N * height, WIDE = Math.round(N / 8), area = unused(cloth, 'area');
  const f = { id: unused(cloth, 'id'), area, u0: area * APART, w: SIZE, h: SIZE * height, ...LOOK, asleep: false, rest: null, calm: 0 };
  cloth.fabrics.push(f);

  // beside her if there is room, otherwise on top of what is already there
  const spots = [[-195, 60], [195, 60], [0, 330]];
  const taken = ([x, z]) => points.some(p => p.n.size && Math.abs(p.x - x) < f.w / 2 && Math.abs(p.z - z) < f.h / 2);
  const free = spots.find(spot => !taken(spot));
  const [cx, cz] = free || spots[0];
  let top = FLOOR;
  if (!free) for (const p of points) {
    if (Math.abs(p.x - cx) < f.w / 2 + GAP && Math.abs(p.z - cz) < f.h / 2 + GAP) top = Math.min(top, p.y);
  }
  const y = top - 20;

  const first = points.length;
  const at = (i, j) => points[first + j * (N + 1) + i];
  for (let j = 0; j <= M; j++) {
    for (let i = 0; i <= N; i++) {
      const x = cx + i * GAP - f.w / 2, z = cz + f.h / 2 - j * GAP;
      points.push({ u: f.u0 + i * GAP, v: j * GAP, x, y, z, px: x, py: y, pz: z, held: false, pin: false, f, n: new Set() });
    }
  }
  const link = (p, q, type) => {
    links.push({ p, q, type, len: Math.hypot(p.u - q.u, p.v - q.v) });
    p.n.add(q); q.n.add(p);
  };
  for (let j = 0; j <= M; j++) {
    for (let i = 0; i <= N; i++) {
      if (i < N) link(at(i, j), at(i + 1, j), 'thread');
      if (j < M) link(at(i, j), at(i, j + 1), 'thread');
      if (i < N && j < M) {
        const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
        link(a, c, 'shear'); link(b, d, 'shear');
        tris.push([a, b, c], [a, c, d]);
      }
      if (i < N - 1) link(at(i, j), at(i + 2, j), 'bend');
      if (j < M - 1) link(at(i, j), at(i, j + 2), 'bend');
      if (i <= N - WIDE) link(at(i, j), at(i + WIDE, j), 'wide'); // resists large folds
      if (j <= M - WIDE) link(at(i, j), at(i, j + WIDE), 'wide');
    }
  }
  for (let i = 0; i < N; i++) edge.push([at(i, 0), at(i + 1, 0)], [at(i, M), at(i + 1, M)]);
  for (let j = 0; j < M; j++) edge.push([at(N, j), at(N, j + 1)], [at(0, j), at(0, j + 1)]);
  touched(cloth);
  return f;
}

// Call after anything changes the fabric: regroups it and wakes up resting pieces
export function touched(cloth) {
  tidyJoints(cloth);
  tidySeams(cloth);
  cloth.groups = null;
  cloth.margin = 0;
  wake(cloth);
}
export function wake(cloth) {
  for (const f of cloth.fabrics) { f.asleep = f.ready = false; f.calm = 0; f.rest = null; }
}

// Points, links and triangles sorted by fabric
function groupsOf(cloth) {
  if (!cloth.groups) {
    cloth.groups = new Map(cloth.fabrics.map(f => [f, { points: [], links: [], tris: [] }]));
    for (const p of cloth.points) if (p.n.size) cloth.groups.get(p.f).points.push(p);
    for (const l of cloth.links) cloth.groups.get(l.p.f).links.push(l);
    for (const t of cloth.tris) cloth.groups.get(t[0].f).tris.push(t);
  }
  return cloth.groups;
}

// Everything still attached to p
function pieceOf(p) {
  const piece = new Set([p]);
  for (const a of piece) for (const b of a.n) piece.add(b); // a Set also visits what is added on the way
  return piece;
}

export function removePiece(cloth, p) {
  const piece = pieceOf(p);
  cloth.points = cloth.points.filter(a => !piece.has(a) && a.n.size);
  cloth.links = cloth.links.filter(l => !piece.has(l.p));
  cloth.tris = cloth.tris.filter(t => !piece.has(t[0]));
  cloth.edge = cloth.edge.filter(e => !piece.has(e[0]));
  cloth.fabrics = cloth.fabrics.filter(f => cloth.points.some(a => a.f === f));
  for (const a of piece) a.n.clear();
  cloth.reach.clear();
  touched(cloth);
}

// The fabric p belongs to. A piece that was cut off becomes a fabric of its own,
// so that it can have its own settings.
export function fabricAt(cloth, p) {
  const piece = pieceOf(p), old = p.f;
  if (cloth.points.every(a => a.f !== old || !a.n.size || piece.has(a))) return old;
  const f = { ...old, id: unused(cloth, 'id') };
  cloth.fabrics.push(f);
  for (const a of piece) a.f = f;
  touched(cloth);
  return f;
}

// After a cut: every separate piece of f becomes a fabric of its own. The largest keeps f.
export function splitPieces(cloth, f) {
  const left = new Set(cloth.points.filter(p => p.f === f && p.n.size)), pieces = [];
  while (left.size) {
    const piece = pieceOf(left.values().next().value);
    for (const p of piece) left.delete(p);
    pieces.push(piece);
  }
  pieces.sort((a, b) => b.size - a.size);
  for (const [p] of pieces.slice(1)) fabricAt(cloth, p);
}

const maxStretch = s => 1.02 + s.elasticity * 0.8; // 2% to 82% longer

// Shortest way from a to p through the fabric that is still in one piece
function distance(cloth, a, p) {
  if (a.f !== p.f) return Infinity;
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

// A box around some points, used to skip fabrics that are nowhere near each other
function boxOf(points) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of points) {
    if (p.x < b[0]) b[0] = p.x; if (p.y < b[1]) b[1] = p.y; if (p.z < b[2]) b[2] = p.z;
    if (p.x > b[3]) b[3] = p.x; if (p.y > b[4]) b[4] = p.y; if (p.z > b[5]) b[5] = p.z;
  }
  return b;
}
const overlap = (a, b, m) => [0, 1, 2].every(i => a[i] - m < b[i + 3] && b[i] - m < a[i + 3]);

// The physics runs on plain arrays of numbers, which is several times faster than on
// objects. Moving fabrics come first, then resting ones that are close by.
const KIND = { thread: 0, shear: 1, bend: 2, wide: 3 };
function flatten(cloth, moving, resting) {
  const groups = groupsOf(cloth);
  const same = (a, b) => a.length === b.length && a.every((f, i) => f === b[i]);
  const old = cloth.flat;
  if (old && old.groups === groups && same(old.moving, moving) && same(old.resting, resting)) return old;
  const list = [...moving, ...resting].flatMap(f => groups.get(f).points);
  list.forEach((p, i) => { p.i = i; });
  const count = list.length;
  const links = moving.flatMap(f => groups.get(f).links);
  const flat = {
    groups, moving, resting, list, count,
    movers: moving.reduce((n, f) => n + groups.get(f).points.length, 0),
    X: new Float64Array(count * 3), P: new Float64Array(count * 3),
    U: Float64Array.from(list, p => p.u), V: Float64Array.from(list, p => p.v),
    S: new Float64Array(count * 3), // where each point started this step, known to be outside her
    H: new Float64Array(count), // half the fabric's thickness
    D: new Float64Array(count), linkAt: new Int32Array(count + 1), stuck: new Uint8Array(count), // distance to her skin
    W: new Uint8Array(count), still: new Uint8Array(count),
    ends: new Int32Array(links.length * 2), len: Float64Array.from(links, l => l.len),
    kind: Uint8Array.from(links, l => KIND[l.type]), owner: Uint16Array.from(links, l => moving.indexOf(l.p.f)),
    tris: Int32Array.from([...moving, ...resting].flatMap(f => groups.get(f).tris.flatMap(t => [t[0].i, t[1].i, t[2].i]))),
    threads: Int32Array.from([...moving, ...resting].flatMap(f => groups.get(f).links.flatMap(l => l.type === 'thread' ? [l.p.i, l.q.i] : []))),
    tethers: null, tied: '',
  };
  links.forEach((l, i) => { flat.ends[i * 2] = l.p.i; flat.ends[i * 2 + 1] = l.q.i; });
  // which threads each point is part of, one list after the other
  const { ends, kind, linkAt } = flat;
  for (let l = 0; l < links.length; l++) if (kind[l] < 2) { linkAt[ends[l * 2] + 1]++; linkAt[ends[l * 2 + 1] + 1]++; }
  for (let i = 0; i < count; i++) linkAt[i + 1] += linkAt[i];
  const fill = linkAt.slice();
  flat.linksOf = new Int32Array(linkAt[count]);
  for (let l = 0; l < links.length; l++) if (kind[l] < 2) { flat.linksOf[fill[ends[l * 2]]++] = l; flat.linksOf[fill[ends[l * 2 + 1]]++] = l; }
  flat.Z = seamMarks(cloth, list);
  cloth.flat = flat;
  cloth.margin = 0;
  return flat;
}

// Points around p that are still attached to it
function nearby(p, radius) {
  const found = new Set([p]);
  for (const a of found) for (const b of a.n) if (Math.hypot(b.u - p.u, b.v - p.v) < radius) found.add(b);
  return [...found].map(a => a.i);
}

// The last word on every step. It starts from a position in which no thread was inside
// her, and allows each point only as much of its move as keeps it that way. The same goes
// for threads that would stretch far beyond their limit, because a big enough gap between
// two points is a hole that an arm fits through.
const STOP = 1.4;   // a finger stops when the fabric around it is this tight
const SAFE = 1;     // threads stay at least this far from her skin
const HARD = 1.4;   // threads longer than this times what the elasticity allows are pulled short
const BREAK = 2.2;  // and beyond this they may only get longer very slowly, so nothing locks up
const NUDGES = 6;    // rounds of nudging layers apart before a move is stopped
const JAM = 8;       // with this many stopped points, a finger no longer forces its way
const PATIENCE = 6;  // how long a point may be stopped before it is let go
function refuse(gap, flat, body, limits, reachable, touchBody, holdJoints) {
  const { list, S, X, P, D, ends, len, kind, owner, movers, linksOf, linkAt, stuck } = flat;
  const cut = new Uint8Array(movers); // how often a point's move has been halved
  // the deepest place along a thread, now or at the start of the step
  const deepest = (A, i, j, l) => {
    const parts = Math.max(2, Math.ceil(l / 2));
    let low = 99;
    for (let s = 0; s <= parts; s++) {
      const t = s / parts, r = 1 - t;
      const d = body.distance(A[i] * r + A[j] * t, A[i + 1] * r + A[j + 1] * t, A[i + 2] * r + A[j + 2] * t);
      if (d < low) low = d;
    }
    return low;
  };
  const length = (A, i, j) => Math.sqrt((A[i] - A[j]) ** 2 + (A[i + 1] - A[j + 1]) ** 2 + (A[i + 2] - A[j + 2]) ** 2);
  const bad = l => {
    const i = ends[l * 2], j = ends[l * 2 + 1], a = i * 3, b = j * 3;
    const now = length(X, a, b), max = len[l] * limits[owner[l]] * BREAK;
    if (now > max && now > length(S, a, b) * 1.02) return true;
    // only look closer when an end is near enough for the middle to touch her
    if (!body || Math.min(D[i], D[j]) - reachable > now / 2 + SAFE) return false;
    const low = deepest(X, a, b, now);
    return low < SAFE && low < deepest(S, a, b, length(S, a, b)) - 1e-6;
  };
  const shorten = i => {
    // after a few halvings it goes all the way back, also if a nudge has moved it since
    if (cut[i] < 4) cut[i]++;
    const k = cut[i] === 4 ? 0 : 0.5, n = i * 3;
    let any = false;
    for (let c = n; c < n + 3; c++) {
      if (X[c] !== S[c]) any = true;
      const speed = X[c] - P[c];
      X[c] = k ? S[c] + (X[c] - S[c]) * k : S[c];
      P[c] = X[c] - speed * k;
    }
    return any;
  };
  // Shorten overlong threads by moving both ends, a held one too: this is what makes a
  // finger give way. Simply refusing the move here would freeze fabric in mid-air.
  let tight = null; // the first round finds which threads are worth looking at again
  for (let round = 0, busy = true; round < 16 && busy; round++) {
    busy = false;
    holdJoints();
    const some = tight, found = some ? null : (tight = []);
    for (let e = 0, count = some ? some.length : len.length; e < count; e++) {
      const l = some ? some[e] : e;
      if (kind[l] > 1) continue;
      const i = ends[l * 2], j = ends[l * 2 + 1], a = i * 3, b = j * 3, max = len[l] * limits[owner[l]] * HARD;
      const dx = X[b] - X[a], dy = X[b + 1] - X[a + 1], dz = X[b + 2] - X[a + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (found && d2 > max * max * 0.6) found.push(l);
      if (d2 <= max * max * 1.02) continue;
      const wi = list[i].pin ? 0 : 1, wj = list[j].pin ? 0 : 1; // a held point does give way
      if (!(wi + wj)) continue;
      busy = true;
      const now = Math.sqrt(d2), k = (now - max) / now / (wi + wj);
      X[a] += dx * k * wi; X[a + 1] += dy * k * wi; X[a + 2] += dz * k * wi;
      X[b] -= dx * k * wj; X[b + 1] -= dy * k * wj; X[b + 2] -= dz * k * wj;
    }
  }
  if (body) touchBody();
  holdJoints();
  let queue = [];
  const waiting = new Uint8Array(len.length);
  for (let l = 0; l < len.length; l++) if (kind[l] < 2) { queue.push(l); waiting[l] = 1; }
  const moved = new Uint8Array(list.length); // in which sweep a point was last touched
  let sweep = 0;
  const again = i => { // something moved, so check its threads again
    moved[i] = sweep + 1;
    for (let k = linkAt[i]; k < linkAt[i + 1]; k++) {
      const m = linksOf[k];
      if (!waiting[m]) { waiting[m] = 1; queue.push(m); }
    }
  };
  const held = new Set();
  let pairs = null, count = 0;
  for (; ; sweep++) {
    for (let q = 0; q < queue.length; q++) {
      const l = queue[q];
      waiting[l] = 0;
      if (!bad(l)) continue;
      const i = ends[l * 2], j = ends[l * 2 + 1];
      const a = shorten(i), b = shorten(j);
      if (a || b) { again(i); again(j); }
    }
    queue = [];
    if (sweep === NUDGES + 10) break;
    // no thread may newly poke through another layer of fabric either
    if (!pairs) { pairs = findPokes(flat, gap); count = pokeCount; }
    for (let n = 0; n < count; n += 5) {
      const p = pairs[n], q = pairs[n + 1], a = pairs[n + 2], b = pairs[n + 3], c = pairs[n + 4];
      // after the first sweep only what has moved since the last one
      if (sweep && moved[p] < sweep && moved[q] < sweep && moved[a] < sweep && moved[b] < sweep && moved[c] < sweep) continue;
      if (!pokes(X, p, q, a, b, c) || pokes(S, p, q, a, b, c)) continue;
      const five = [p, q, a, b, c];
      if (sweep < NUDGES) { // first try to nudge them apart
        if (unpoke(flat, five, 0.3)) { for (const i of five) if (i < movers) again(i); } else {
          for (const i of five) moved[i] = sweep + 1; // look at it again in the next sweep
          if (!queue.length) queue.push(linkAt[p] < linkAt[p + 1] ? linksOf[linkAt[p]] : 0);
        }
        continue;
      }
      // then stop them, unless that has kept them stuck for a while: slipping beats freezing
      if (five.some(i => stuck[i] > PATIENCE)) continue;
      for (const i of five) if (i < movers && shorten(i)) { again(i); held.add(i); }
    }
    if (!queue.length) break;
  }
  const jams = new Map();
  for (let i = 0; i < movers; i++) {
    stuck[i] = held.has(i) ? Math.min(40, stuck[i] + 2) : Math.max(0, stuck[i] - 1);
    if (stuck[i] > 1) jams.set(list[i].f, (jams.get(list[i].f) || 0) + 1);
  }
  for (const f of flat.moving) f.jammed = (jams.get(f) || 0) > JAM;
}

const GRIP = 1.2; // how well fabric holds on to her: higher slides less

export function step(cloth, state) {
  const { gravity, body } = state;
  if (cloth.fabrics.every(f => f.asleep)) return;
  checkOverpull(cloth, state);
  wakeJoined(cloth);
  checkMet(cloth);
  const groups = groupsOf(cloth);
  const awake = cloth.fabrics.filter(f => !f.asleep);
  for (const f of awake) f.box = boxOf(groups.get(f).points);
  const maxMove = cloth.gap * 0.6; // nothing may jump through a layer in one step
  const thickness = cloth.gap * 0.45;
  const skin = 1.2 + cloth.gap * 0.25; // fabric floats this far above her skin
  const resting = cloth.fabrics.filter(f => f.asleep && awake.some(a => overlap(a.box, f.box, maxMove * 6)));
  const flat = flatten(cloth, awake, resting);
  const { list, movers, X, P, S, D, H, W, ends, len, kind, owner } = flat;

  // 1. read positions, let everything move on and fall
  const pins = [], close = []; // close: points that may touch her during this step
  let holding = false;
  for (let i = 0; i < flat.count; i++) {
    const p = list[i], n = i * 3;
    flat.still[i] = p.f.asleep ? 1 : 0;
    H[i] = p.f.thickness * THICK / 2;
    S[n] = p.x; S[n + 1] = p.y; S[n + 2] = p.z;
    D[i] = body ? body.distance(p.x, p.y, p.z) : 99;
    // a held point travels toward the finger at a limited speed
    if (p.held && p.target) {
      // the tighter the fabric around it already is, the slower it goes, down to a stop
      const slow = (tight, stop, over) => Math.max(0, Math.min(1, (stop - tight) / over));
      // (stiff fabric alone cannot stop a finger, only her body or a jammed tangle can)
      const least = p.f.pressed || p.f.jammed ? 0 : 0.35;
      const speed = maxMove * Math.max(least, Math.min(slow(p.tight || 1, STOP, 0.2), slow(p.f.tight || 1, HARD * 1.15, 0.15)));
      for (let k = 0; k < 3; k++) { // in small moves, so it cannot pass through an arm
        const dx = p.target.x - p.x, dy = p.target.y - p.y, dz = p.target.z - p.z;
        const r = Math.min(1, speed / (Math.hypot(dx, dy, dz) || 1));
        p.x += dx * r; p.y += dy * r; p.z += dz * r;
        if (body) body.pushOut(p, skin + H[i]);
      }
    } else p.target = null;
    const lead = p.joint && !p.held && !p.f.asleep && leader(p.joint);
    if (lead && p !== lead) { // go along with the pin that leads
      follow(p, lead, cloth.gap, maxMove, body, skin + H[i]);
    }
    X[n] = P[n] = p.x; X[n + 1] = P[n + 1] = p.y; X[n + 2] = P[n + 2] = p.z;
    W[i] = p.held || p.pin || lead || p.f.asleep ? 0 : 1;
    if (p.held) holding = true;
    if (!W[i]) { if (!p.f.asleep) pins.push(p); continue; }
    const vx = (p.x - p.px) * 0.98, vz = (p.z - p.pz) * 0.98;
    const vy = (p.y - p.py) * 0.98 + (gravity ? 0.3 : 0);
    const k = Math.min(1, maxMove / (Math.sqrt(vx * vx + vy * vy + vz * vz) || 1));
    X[n] += vx * k; X[n + 1] += vy * k; X[n + 2] += vz * k;
    if (D[i] < skin + H[i] + maxMove * 5) close.push(i);
  }
  const pushed = new Float64Array(close.length);
  const farthest = maxMove * (holding ? 3 : 1);
  const touchBody = () => {
    for (let c = 0; c < close.length; c++) {
      const n = close[c] * 3;
      // near her nothing may jump, or it would come out on the other side of an arm
      const mx = X[n] - S[n], my = X[n + 1] - S[n + 1], mz = X[n + 2] - S[n + 2];
      const m = Math.sqrt(mx * mx + my * my + mz * mz);
      if (m > farthest) { const k = farthest / m; X[n] = S[n] + mx * k; X[n + 1] = S[n + 1] + my * k; X[n + 2] = S[n + 2] + mz * k; }
      const d = skin + H[close[c]] - body.distance(X[n], X[n + 1], X[n + 2]);
      if (d <= 0) continue;
      X[n] += body.g.x * d; X[n + 1] += body.g.y * d; X[n + 2] += body.g.z * d;
      pushed[c] += d;
    }
  };
  // threads that lie on her push back along their whole length, not only at the ends
  const lying = [];
  if (body) for (let l = 0; l < len.length; l++) {
    if (kind[l] < 2 && Math.min(D[ends[l * 2]], D[ends[l * 2 + 1]]) < skin + H[ends[l * 2]] + maxMove * 2 + len[l]) lying.push(l);
  }
  const touchThreads = () => {
    for (const l of lying) {
      const i = ends[l * 2], j = ends[l * 2 + 1], a = i * 3, b = j * 3;
      if (!W[i] && !W[j]) continue;
      for (let t = 0.25; t < 1; t += 0.25) {
        const r = 1 - t;
        const d = skin * 0.9 + H[i] - body.distance(X[a] * r + X[b] * t, X[a + 1] * r + X[b + 1] * t, X[a + 2] * r + X[b + 2] * t);
        if (d <= 0) continue;
        const { x, y, z } = body.g, k = Math.min(d, maxMove) / (r * r + t * t);
        if (W[i]) { X[a] += x * k * r; X[a + 1] += y * k * r; X[a + 2] += z * k * r; }
        if (W[j]) { X[b] += x * k * t; X[b + 1] += y * k * t; X[b + 2] += z * k * t; }
      }
    }
  };
  // The search is the slow part. It looks a bit further than needed, and its result is
  // reused until something may have moved further than that. Calm fabric needs few searches.
  if (!cloth.margin) {
    cloth.margin = maxMove; // a short look ahead, looked up often, turned out fastest
    cloth.contacts = findContacts(flat, cloth.gap, Math.max(thickness, ...cloth.fabrics.map(f => f.thickness * THICK)) + cloth.margin);
  }
  const { contacts } = cloth;

  // merged pins that move with the fabric keep their layers together
  const joined = loosePairs(cloth, maxMove * 0.7);
  const sewn = seamPairs(cloth, maxMove * 0.8);
  const holdJoints = () => {
    holdSeams(sewn, X, W);
    for (const { a: i, b: j, max } of joined) {
      const a = i * 3, b = j * 3, w = W[i] + W[j];
      const dx = X[b] - X[a], dy = X[b + 1] - X[a + 1], dz = X[b + 2] - X[a + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d <= max || !w) continue;
      const k = (d - max) / d / w;
      if (W[i]) { X[a] += dx * k; X[a + 1] += dy * k; X[a + 2] += dz * k; }
      if (W[j]) { X[b] -= dx * k; X[b + 1] -= dy * k; X[b + 2] -= dz * k; }
    }
  };

  // 2. pins that are further apart than the fabric reaches get drawn together
  const limits = awake.map(maxStretch);
  const loose = a => !a.held && (a.x !== X[a.i * 3] || a.y !== X[a.i * 3 + 1] || a.z !== X[a.i * 3 + 2]);
  for (let r = 0; r < 8 && pins.length > 1; r++) {
    for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) {
      const p = pins[i], q = pins[j];
      if (p.f !== q.f) continue;
      const a = p.i * 3, b = q.i * 3, wa = p.held ? 0 : 1, wb = q.held ? 0 : 1;
      const dx = X[b] - X[a], dy = X[b + 1] - X[a + 1], dz = X[b + 2] - X[a + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const max = distance(cloth, p, q) * limits[awake.indexOf(p.f)];
      if (d <= max || !(wa + wb)) continue;
      const k = (d - max) / d * 0.5 / (wa + wb);
      X[a] += dx * k * wa; X[a + 1] += dy * k * wa; X[a + 2] += dz * k * wa;
      X[b] -= dx * k * wb; X[b + 1] -= dy * k * wb; X[b + 2] -= dz * k * wb;
    }
  }
  for (const p of pins) if (loose(p)) {
    const n = p.i * 3, at = { x: X[n], y: X[n + 1], z: X[n + 2] };
    if (body) body.pushOut(at, skin + H[p.i]);
    X[n] = P[n] = at.x; X[n + 1] = P[n + 1] = at.y; X[n + 2] = P[n + 2] = at.z;
  }

  // tethers: no point may get further from a pin or finger than the fabric reaches
  const tied = pins.map(p => p.i).join();
  if (!flat.tethers || flat.tied !== tied) {
    const ids = [], reach = [];
    for (const a of pins) for (const p of groups.get(a.f).points) {
      if (!W[p.i]) continue;
      const along = distance(cloth, a, p);
      if (along < Infinity) { ids.push(p.i * 3, a.i * 3, awake.indexOf(a.f)); reach.push(along); }
    }
    flat.tethers = { ids: Int32Array.from(ids), reach: Float64Array.from(reach) };
    flat.tied = tied;
  }
  const { ids, reach } = flat.tethers;

  // 3. pull threads back to their length, a few rounds
  // how strongly each kind of link pulls, for each fabric
  const strength = Float64Array.from(awake.flatMap(({ elasticity, stiffness: own, thickness: depth }) => {
    const stiffness = own + (1 - own) * depth * 0.3; // thick fabric cannot make tiny folds
    const soft = 1 - 0.85 * elasticity, s2 = stiffness * stiffness;
    return [soft, 0.4 * soft, 0.005 + s2 * 0.8, s2 * 0.4];
  }));
  const floor = () => {
    for (let i = 0; i < movers; i++) {
      const n = i * 3;
      if (X[n + 1] <= FLOOR - H[i]) continue;
      X[n + 1] = FLOOR - H[i]; P[n] += (X[n] - P[n]) * 0.5; P[n + 2] += (X[n + 2] - P[n + 2]) * 0.5;
    }
  };
  const total = len.length;
  for (let round = 0; round < ITERATIONS + 8; round++) {
    const extra = round >= ITERATIONS; // these only fix threads that are still over-stretched
    if (!extra) for (let t = 0; t < reach.length; t++) {
      const p = ids[t * 3], a = ids[t * 3 + 1], max = reach[t] * limits[ids[t * 3 + 2]];
      const dx = X[p] - X[a], dy = X[p + 1] - X[a + 1], dz = X[p + 2] - X[a + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= max * max) continue;
      const r = max / Math.sqrt(d2);
      X[p] = X[a] + dx * r; X[p + 1] = X[a + 1] + dy * r; X[p + 2] = X[a + 2] + dz * r;
    }
    for (let l = 0; l < total; l++) {
      const i = ends[l * 2], j = ends[l * 2 + 1], wp = W[i], wq = W[j];
      if (!wp && !wq) continue;
      const type = kind[l];
      if (extra && type === 2) continue;
      const p = i * 3, q = j * 3;
      const dx = X[q] - X[p], dy = X[q + 1] - X[p + 1], dz = X[q + 2] - X[p + 2];
      const d2 = dx * dx + dy * dy + dz * dz, max = len[l] * limits[owner[l]];
      const over = type !== 2 && d2 > max * max;
      if (extra && !over) continue;
      const d = Math.sqrt(d2) || 1;
      const c = (over ? (d - max) : (d - len[l]) * strength[owner[l] * 4 + type]) / d / (wp + wq);
      const x = dx * c, y = dy * c, z = dz * c;
      if (wp) { X[p] += x; X[p + 1] += y; X[p + 2] += z; }
      if (wq) { X[q] -= x; X[q + 1] -= y; X[q + 2] -= z; }
    }
    holdJoints();
    if (!extra && round % 4 === 1) resolveContacts(contacts, flat, thickness, FLOOR);
    if (round % 3 === 2) touchThreads();
    touchBody(); // every round, so that threads feel her weight instead of slipping through
    if (!extra) floor();
  }
  selfCollide(flat, cloth.gap);
  resolveContacts(contacts, flat, thickness, FLOOR);

  // 4. Final speed limit, applied after all corrections. Without it, constraints and
  // collisions can feed each other until a tight fold blows up into a ball.
  const limitSpeed = maxMove * (holding ? 3 : 1);
  for (let i = 0; i < movers; i++) {
    const n = i * 3;
    if (X[n + 1] > FLOOR - H[i]) X[n + 1] = FLOOR - H[i];
    if (!W[i]) continue;
    const dx = X[n] - P[n], dy = X[n + 1] - P[n + 1], dz = X[n + 2] - P[n + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d <= limitSpeed) continue;
    const k = limitSpeed / d;
    X[n] = P[n] + dx * k; X[n + 1] = P[n + 1] + dy * k; X[n + 2] = P[n + 2] + dz * k;
  }
  touchBody();
  for (let c = 0; c < close.length; c++) {
    if (!pushed[c]) continue;
    const n = close[c] * 3;
    if (body.distance(X[n], X[n + 1], X[n + 2]) === 99) continue;
    const { x: gx, y: gy, z: gz } = body.g;
    let dx = X[n] - P[n], dy = X[n + 1] - P[n + 1], dz = X[n + 2] - P[n + 2];
    const out = dx * gx + dy * gy + dz * gz;
    if (out > 0) { P[n] += gx * out; P[n + 1] += gy * out; P[n + 2] += gz * out; } // no bouncing off
    dx -= gx * out; dy -= gy * out; dz -= gz * out;
    const slide = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const k = slide ? Math.min(1, GRIP * Math.min(pushed[c], 1) / slide) : 0; // friction
    X[n] -= dx * k; X[n + 1] -= dy * k; X[n + 2] -= dz * k;
  }

  refuse(cloth.gap, flat, body, limits, maxMove * 5, touchBody, holdJoints);

  // how tight the fabric is around each finger, compared with what it allows
  if (holding) {
    const most = new Float64Array(awake.length); // the tightest thread anywhere in each fabric
    for (let l = 0; l < total; l++) if (!kind[l]) {
      const a = ends[l * 2] * 3, b = ends[l * 2 + 1] * 3;
      const d2 = (X[a] - X[b]) ** 2 + (X[a + 1] - X[b + 1]) ** 2 + (X[a + 2] - X[b + 2]) ** 2;
      const r = d2 / (len[l] * limits[owner[l]]) ** 2;
      if (r > most[owner[l]]) most[owner[l]] = r;
    }
    awake.forEach((f, i) => { f.tight = Math.sqrt(most[i]); f.pressed = false; });
    for (let c = 0; c < close.length; c++) if (pushed[c] > 0.5) list[close[c]].f.pressed = true;
  }
  for (const p of pins) if (p.held) {
    let tight = 0;
    for (const i of nearby(p, cloth.gap * 4)) for (let k = flat.linkAt[i]; k < flat.linkAt[i + 1]; k++) {
      const l = flat.linksOf[k], a = ends[l * 2] * 3, b = ends[l * 2 + 1] * 3;
      if (kind[l]) continue;
      tight = Math.max(tight, Math.hypot(X[a] - X[b], X[a + 1] - X[b + 1], X[a + 2] - X[b + 2]) / len[l] / limits[owner[l]]);
    }
    p.tight = tight;
    // caught on something: tight, and still well short of where the finger is
    p.snag = Math.max(tight, p.f.tight - 0.3) > 1.12 && p.target && Math.hypot(p.target.x - p.x, p.target.y - p.y, p.target.z - p.z) > 10 ? (p.snag || 0) + 1 : 0;
  }

  // 5. write the result back
  let fastest = 0;
  for (let i = 0; i < movers; i++) {
    const p = list[i], n = i * 3;
    fastest = Math.max(fastest, Math.abs(X[n] - p.x), Math.abs(X[n + 1] - p.y), Math.abs(X[n + 2] - p.z));
    p.x = X[n]; p.y = X[n + 1]; p.z = X[n + 2];
    p.px = P[n]; p.py = P[n + 1]; p.pz = P[n + 2];
  }
  cloth.speed = fastest;
  cloth.margin = Math.max(0, cloth.margin - fastest * 2);
  if (cloth.margin < fastest * 2) cloth.margin = 0; // search again next step
  settle(cloth, awake, groups, flat);
}

// A fabric that has not really moved for a second is left alone until something
// touches it. That keeps several fabrics from slowing everything down.
function settle(cloth, awake, groups, { list, still }) {
  const ties = tiesOf(cloth);
  const calm = f => { // together with every fabric it is joined to
    const all = new Set([f]);
    for (const a of all) for (const points of ties) if (points.some(p => p.f === a)) for (const p of points) all.add(p.f);
    return [...all];
  };
  for (const f of awake) {
    if (f.calm++ % 60) continue;
    const { points } = groups.get(f);
    let moved = Infinity;
    if (f.rest?.length === points.length * 3) {
      const far = points.map((p, i) => Math.max(Math.abs(p.x - f.rest[i * 3]), Math.abs(p.y - f.rest[i * 3 + 1]), Math.abs(p.z - f.rest[i * 3 + 2])));
      moved = far.sort((a, b) => a - b)[Math.floor(far.length * 0.97)]; // ignore a few restless folds
    }
    f.moved = moved;
    // the longer it has been left alone, the sooner it is allowed to rest
    if (moved < 0.5 + f.calm / 150 && !points.some(p => p.held)) {
      f.ready = true;
      const all = calm(f);
      if (all.every(o => o.ready || o.asleep)) for (const o of all) {
        o.asleep = true; o.ready = false;
        for (const s of cloth.seams) if (!s.met && s.a[0]?.f === o) { s.met = s.failed = true; } // came to rest too early
        o.box = boxOf(groups.get(o).points);
        for (const p of groups.get(o).points) { p.px = p.x; p.py = p.y; p.pz = p.z; }
      }
    } else {
      f.ready = false;
      f.rest = new Float32Array(points.length * 3);
      points.forEach((p, i) => { f.rest[i * 3] = p.x; f.rest[i * 3 + 1] = p.y; f.rest[i * 3 + 2] = p.z; });
    }
  }
  // something moving against a resting fabric wakes it up
  const { contacts, gap } = cloth;
  for (let n = 0; n < contacts.length; n += 5) {
    const i = contacts[n], j = contacts[n + 1];
    if (still[i] === still[j]) continue;
    const m = list[still[i] ? j : i], r = list[still[i] ? i : j];
    if (Math.hypot(m.x - m.px, m.y - m.py, m.z - m.pz) < 0.5) continue;
    if (Math.hypot(m.x - r.x, m.y - r.y, m.z - r.z) > gap * 1.5) continue;
    r.f.asleep = false; r.f.calm = 1; r.f.rest = null;
  }
}

// Cut every thread that a swipe across the screen passes over, front layer only.
// Points must have been projected to the screen already.
export function scratch(cloth, from, to, hidden = () => false) {
  const side = (ax, ay, bx, by, x, y) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  const hit = cloth.links.filter(({ p, q }) =>
    side(from.x, from.y, to.x, to.y, p.sx, p.sy) * side(from.x, from.y, to.x, to.y, q.sx, q.sy) <= 0 &&
    side(p.sx, p.sy, q.sx, q.sy, from.x, from.y) * side(p.sx, p.sy, q.sx, q.sy, to.x, to.y) < 0 && !hidden(p));
  if (!hit.length) return false;
  const front = Math.min(...hit.filter(l => l.type === 'thread').map(l => (l.p.d + l.q.d) / 2));
  const gone = new Set(hit.filter(l => (l.p.d + l.q.d) / 2 < front + 25));
  if (!gone.size) return false;
  for (const { p, q } of gone) { p.n.delete(q); q.n.delete(p); p.torn = q.torn = true; p.smoothed = q.smoothed = 0; }
  cloth.softening = true;
  cloth.links = cloth.links.filter(l => !gone.has(l));
  const joined = (x, y) => x.n.has(y);
  cloth.tris = cloth.tris.filter(([x, y, z]) => joined(x, y) && joined(y, z) && joined(x, z));
  cloth.edge = cloth.edge.filter(([x, y]) => joined(x, y));
  cloth.torn = true;
  cloth.reach.clear();
  touched(cloth);
  return true;
}

// Rip a short slit where the fabric is tightest, across the direction it is stretched
function ripTensest(cloth, f) {
  // stay clear of the grip itself, or only a crumb would come away in your fingers
  const near = (f, p) => Math.hypot(f.u - p.u, f.v - p.v) < cloth.gap * (f.held ? 9 : 5);
  const fixed = cloth.points.filter(p => p.f === f && (p.held || p.pin));
  let worst = null, most = 1.005; // only threads that are actually stretched
  for (const l of cloth.links) {
    if (l.type !== 'thread' || l.p.f !== f || l.len < cloth.gap * 0.5) continue;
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
  touched(cloth);
}

// Dragging past the stretch limit: more tearing means less extra distance is needed
function checkOverpull(cloth, state) {
  if (cloth.wait > 0) cloth.wait--;
  for (const p of cloth.points) {
    if (!p.held) { p.want = p.rippedAt = null; p.tight = 1; p.snag = 0; continue; }
    if (!p.want) continue;
    reachToward(cloth, p, state.body);
    const snagged = p.snag > 12; // held back by her, not by pins
    if (snagged) p.over = Math.max(p.over, Math.hypot(p.want.x - p.x, p.want.y - p.y, p.want.z - p.z));
    const needed = 15 + (1 - p.f.tearing) * 200;
    const arrived = Math.hypot(p.x - p.target.x, p.y - p.target.y, p.z - p.target.z) < cloth.gap * 2;
    const moved = !p.rippedAt || Math.hypot(p.want.x - p.rippedAt.x, p.want.y - p.rippedAt.y, p.want.z - p.rippedAt.z) > 8;
    if (p.f.tearing > 0 && (arrived || snagged) && moved && p.over > needed && !cloth.wait) {
      ripTensest(cloth, p.f);
      p.rippedAt = p.want;
      cloth.wait = 5; // the rip spreads in stages, not all at once
    }
  }
}

// Does the straight line from p to a direct neighbour q come too close to her?
function crosses(body, p, q) {
  const l = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z), parts = Math.max(1, Math.ceil(l / 2));
  for (let s = 0; s <= parts; s++) {
    const t = s / parts;
    if (body.distance(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, p.z + (q.z - p.z) * t) < SAFE) return true;
  }
  return false;
}

// Round off the jagged edge a tear leaves behind. Called every frame while needed;
// each torn vertex gets a fixed number of passes, so holes don't keep growing.
export function softenTears(cloth, body) {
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

  const border = ({ u, v, f }) => u < f.u0 + 0.01 || v < 0.01 || u > f.u0 + f.w - 0.01 || v > f.h - 0.01;
  const jagged = [...next].filter(([p, n]) => p.torn && p.smoothed < 6 && n.length === 2 && !border(p) && !p.pin && !p.held);
  const keys = ['u', 'v', 'x', 'y', 'z', 'px', 'py', 'pz'];
  {
    const moves = jagged.map(([p, [a, b]]) => keys.map(k => p[k] + ((a[k] + b[k]) / 2 - p[k]) * 0.5));
    jagged.forEach(([p], i) => {
      const old = keys.map(k => p[k]);
      keys.forEach((k, j) => { p[k] = moves[i][j]; });
      // smoothing must not pull a thread into her either
      if (body && body.distance(p.x, p.y, p.z) < 30 && [...p.n].some(q => crosses(body, p, q))) keys.forEach((k, j) => { p[k] = old[j]; });
    });
  }
  for (const [p] of jagged) p.smoothed++;
  cloth.softening = jagged.length > 0;
  for (const l of cloth.links) l.len = Math.hypot(l.p.u - l.q.u, l.p.v - l.q.v);
  gather(cloth);
  if (jagged.length) cloth.flat = null; // lengths and pattern positions changed
}

// Move a held point toward the finger, but no further than the fabric allows
export function pull(cloth, p, want, state) {
  p.f.asleep = false; p.f.calm = 1;
  p.want = want;
  reachToward(cloth, p, state.body);
}

// Set the held point's target as close to the finger as the fabric allows,
// and note how far beyond that the finger is
function reachToward(cloth, p, body) {
  const want = p.want;
  const limit = maxStretch(p.f);
  const anchors = cloth.points.filter(a => a.f === p.f && a !== p && (a.held || a.pin));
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
  p.target = { x: t.x, y: Math.min(FLOOR - p.f.thickness * THICK / 2, t.y), z: t.z };
  body?.pushOut(p.target, 1.2 + cloth.gap * 0.25 + p.f.thickness * THICK / 2);
  p.over = Math.hypot(want.x - t.x, want.y - t.y, want.z - t.z);
}
