// Scissors: split every triangle the line passes over, so the edges come out straight.
import { touched } from './cloth.js';

const CAMERA = 1100; // same as in render.js

// from and to are screen positions, and every point must already be projected.
// Parts for which hidden() is true, such as those behind the mannequin, are spared.
export function cut(cloth, from, to, hidden = () => false) {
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
        hit = { a, b, t, tip: false, sides: null };
      }
    }
    for (const [p, q] of [[a, b], [b, a]]) {
      if (!found.has(p)) found.set(p, new Map());
      found.get(p).set(q, hit);
    }
    return hit;
  };
  const plan = cloth.tris.map(tri => {
    const hits = [0, 1, 2].map(i => crossing(tri[i], tri[(i + 1) % 3]));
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
    const split = found.get(p)?.get(q);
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
