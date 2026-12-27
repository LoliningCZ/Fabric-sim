// Scissors: split every triangle the line passes over, so the edges come out straight.
import { touched } from './cloth.js';

const CAMERA = 1100; // same as in render.js

// from and to are screen positions, and every point must already be projected.
// Only the fabric `only` is cut. Parts for which hidden() is true, such as those behind the mannequin, are spared.
// With topOnly, layers that lie under another part of the same fabric are spared too.
export function cut(cloth, from, to, hidden = () => false, only = null, topOnly = false) {
  const lx = to.x - from.x, ly = to.y - from.y, len = Math.hypot(lx, ly);
  if (len < 10) return false;
  const side = new Map(); // signed distance of each vertex from the line
  const distanceTo = p => {
    let d = side.get(p);
    if (d === undefined) {
      d = (lx * (p.sy - from.y) - ly * (p.sx - from.x)) / len;
      if (Math.abs(d) < 0.01) d = 0.01;
      side.set(p, d);
    }
    return d;
  };

  // 1. find the edges the line crosses
  const found = new Map();
  const crossing = (a, b) => {
    let row = found.get(a);
    if (row?.has(b)) return row.get(b);
    const da = distanceTo(a), db = distanceTo(b);
    let hit = null;
    if (da * db < 0) {
      const s = da / (da - db);
      const x = a.sx + (b.sx - a.sx) * s, y = a.sy + (b.sy - a.sy) * s;
      const along = ((x - from.x) * lx + (y - from.y) * ly) / (len * len);
      if (along >= 0 && along <= 1 && !hidden(a)) {
        const wa = CAMERA + a.d, wb = CAMERA + b.d; // undo perspective
        const t = Math.max(0.15, Math.min(0.85, s * wa / (s * wa + (1 - s) * wb)));
        hit = { a, b, t, x, y, d: a.d + (b.d - a.d) * t, tip: false, sides: null, spared: false };
      }
    }
    for (const [p, q] of [[a, b], [b, a]]) {
      if (!found.has(p)) found.set(p, new Map());
      found.get(p).set(q, hit);
    }
    return hit;
  };
  const rows = cloth.tris.map(tri => ({ tri,
    hits: only && tri[0].f !== only ? [] : [0, 1, 2].map(i => crossing(tri[i], tri[(i + 1) % 3])) }));
  if (topOnly) spareCovered(rows);
  const plan = rows.map(row => {
    const { tri } = row, hits = row.hits.map(h => h && !h.spared ? h : null);
    const count = hits.filter(Boolean).length;
    if (count === 1) hits.find(Boolean).tip = true; // the slit ends here
    return { tri, hits, count };
  });
  if (!plan.some(t => t.count)) return false;

  // 2. make the new vertices: two where the fabric separates, one at the ends
  const make = h => {
    const { a, b, t } = h;
    const mix = k => a[k] + (b[k] - a[k]) * t;
    const p = { u: mix('u'), v: mix('v'), x: mix('x'), y: mix('y'), z: mix('z'),
      px: mix('px'), py: mix('py'), pz: mix('pz'), held: false, pin: false, f: a.f, n: new Set() };
    cloth.points.push(p);
    return p;
  };
  const vertex = (h, towards) => {
    if (!h.sides) {
      const one = make(h);
      h.sides = h.tip ? [one, one] : [one, make(h)];
    }
    return h.sides[distanceTo(towards) > 0 ? 0 : 1];
  };
  const tris = [], slits = [], nudges = [];
  for (const { tri, hits, count } of plan) {
    if (!count) { tris.push(tri); continue; }
    if (count === 1) {
      const i = hits.findIndex(Boolean);
      const a = tri[i], b = tri[(i + 1) % 3], c = tri[(i + 2) % 3];
      const p = vertex(hits[i], a);
      tris.push([a, p, c], [p, b, c]);
      continue;
    }
    // the corner that is alone on its side of the line
    const i = [0, 1, 2].find(k => hits[k] && hits[(k + 2) % 3]);
    const l = tri[i], m = tri[(i + 1) % 3], n = tri[(i + 2) % 3];
    const e1 = hits[i], e2 = hits[(i + 2) % 3];
    const pl = vertex(e1, l), ql = vertex(e2, l), pm = vertex(e1, m), qm = vertex(e2, m);
    tris.push([l, pl, ql], [pm, m, n], [pm, n, qm]);
    slits.push([pl, ql]);
    if (pl !== pm) nudges.push([pl, l], [pm, m]);
    if (ql !== qm) nudges.push([ql, l], [qm, n]);
  }

  // 3. remove every thread that spans the cut, then join up the new triangles
  const turn = (p, q, r) => (q.u - p.u) * (r.v - p.v) - (q.v - p.v) * (r.u - p.u);
  const stretched = slits.map(([p, q]) => {
    const du = (q.u - p.u) * 0.1, dv = (q.v - p.v) * 0.1;
    return [{ u: p.u - du, v: p.v - dv }, { u: q.u + du, v: q.v + dv }];
  });
  cloth.links = cloth.links.filter(({ p, q }) => {
    if (only && p.f !== only) return true;
    const hit = found.get(p)?.get(q), split = hit && !hit.spared;
    const spans = split || stretched.some(([a, b]) =>
      turn(a, b, p) * turn(a, b, q) < 0 && turn(p, q, a) * turn(p, q, b) < 0);
    if (spans) { p.n.delete(q); q.n.delete(p); }
    return !spans;
  });
  const edges = new Map();
  for (const tri of tris) for (let i = 0; i < 3; i++) {
    const p = tri[i], q = tri[(i + 1) % 3];
    if (!p.n.has(q)) {
      p.n.add(q); q.n.add(p);
      cloth.links.push({ p, q, type: 'thread', len: Math.hypot(p.u - q.u, p.v - q.v) });
    }
    const back = edges.get(q);
    if (back?.has(p)) back.delete(p);
    else {
      if (!edges.has(p)) edges.set(p, new Map());
      edges.get(p).set(q, [p, q]);
    }
  }

  // 4. open the cut very slightly so both sides know which side they are on
  for (const [p, corner] of nudges) {
    for (const k of ['x', 'y', 'z']) {
      const d = (corner[k] - p[k]) * 0.08;
      p[k] += d; p['p' + k] += d;
    }
  }
  cloth.tris = tris;
  cloth.edge = [...edges.values()].flatMap(row => [...row.values()]);
  cloth.torn = true;
  cloth.reach.clear();
  touched(cloth);
  return true;
}

// Mark the crossings that another layer of the same fabric covers, seen from the screen
function spareCovered(rows) {
  const beside = new Map(); // which crossings follow each other along the cut
  for (const { hits } of rows) {
    const list = hits.filter(Boolean);
    for (const h of list) {
      if (!beside.has(h)) beside.set(h, []);
      for (const o of list) if (o !== h) beside.get(h).push(o);
    }
  }
  const covered = h => rows.some(({ tri, hits }) => {
    const [a, b, c] = tri;
    if (!hits.length || a.f !== h.a.f || tri.includes(h.a) || tri.includes(h.b)) return false;
    const ux = b.sx - a.sx, uy = b.sy - a.sy, vx = c.sx - a.sx, vy = c.sy - a.sy, wx = h.x - a.sx, wy = h.y - a.sy;
    const det = ux * vy - uy * vx;
    if (!det) return false;
    const s = (wx * vy - wy * vx) / det, t = (ux * wy - uy * wx) / det;
    if (s < 0 || t < 0 || s + t > 1) return false;
    return a.d + (b.d - a.d) * s + (c.d - a.d) * t < h.d - 0.5;
  });
  for (const h of beside.keys()) h.spared = covered(h);
  // where layers touch, a single crossing can be misjudged: go along with both its neighbours
  const odd = [...beside].filter(([h, near]) => near.length > 1 && near.every(o => o.spared !== h.spared));
  for (const [h] of odd) h.spared = !h.spared;
}
