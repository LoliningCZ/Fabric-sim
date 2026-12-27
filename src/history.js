// Undo and redo. Every action stores a compact copy of all fabric from just before it.
import { gather } from './seams.js';

const LIMIT = 40;
const TYPES = ['thread', 'shear', 'bend', 'wide'];
const MOTION = ['x', 'y', 'z', 'px', 'py', 'pz'];

export function pack(cloth) {
  const { points, links, tris, edge, fabrics } = cloth;
  points.forEach((p, i) => { p.at = i; }); // not p.i, which belongs to the physics
  const flat = new Float64Array(points.length * 2), motion = new Float32Array(points.length * 6);
  const info = new Int16Array(points.length * 3);
  points.forEach((p, i) => {
    flat[i * 2] = p.u; flat[i * 2 + 1] = p.v;
    for (let k = 0; k < 6; k++) motion[i * 6 + k] = p[MOTION[k]];
    info[i * 3] = p.pin ? 1 : 0;
    info[i * 3 + 1] = p.torn ? p.smoothed : -1;
    info[i * 3 + 2] = fabrics.indexOf(p.f);
  });
  const ends = new Uint32Array(links.length * 2), types = new Uint8Array(links.length);
  links.forEach((l, i) => { ends[i * 2] = l.p.at; ends[i * 2 + 1] = l.q.at; types[i] = TYPES.indexOf(l.type); });
  return { N: cloth.N, torn: cloth.torn, softening: cloth.softening, flat, motion, info, ends, types,
    tris: Uint32Array.from(tris.flatMap(t => [t[0].at, t[1].at, t[2].at])),
    joints: cloth.joints.map(j => ({ loose: j.loose, met: j.met, points: j.points.map(p => p.at) })),
    seams: cloth.seams.map(s => ({ ...s, a: s.a.map(p => p.at), b: s.b.map(p => p.at),
      pairs: s.pairs.map(({ p, q, r, t }) => ({ p: p.at, q: q.at, r: r.at, t })) })),
    edge: Uint32Array.from(edge.flatMap(e => [e[0].at, e[1].at])),
    fabrics: fabrics.map(f => ({ ...f })) };
}

export function unpack(s, empty) {
  const cloth = empty(s.N);
  cloth.torn = s.torn; cloth.softening = s.softening;
  cloth.fabrics = s.fabrics.map(f => ({ ...f, asleep: false, rest: null, calm: 0 }));
  const count = s.flat.length / 2;
  for (let i = 0; i < count; i++) {
    const p = { u: s.flat[i * 2], v: s.flat[i * 2 + 1], held: false, pin: s.info[i * 3] === 1,
      f: cloth.fabrics[s.info[i * 3 + 2]], n: new Set() };
    for (let k = 0; k < 6; k++) p[MOTION[k]] = s.motion[i * 6 + k];
    if (s.info[i * 3 + 1] >= 0) { p.torn = true; p.smoothed = s.info[i * 3 + 1]; }
    cloth.points.push(p);
  }
  const P = cloth.points;
  for (let i = 0; i < s.types.length; i++) {
    const p = P[s.ends[i * 2]], q = P[s.ends[i * 2 + 1]];
    cloth.links.push({ p, q, type: TYPES[s.types[i]], len: Math.hypot(p.u - q.u, p.v - q.v) });
    p.n.add(q); q.n.add(p);
  }
  for (let i = 0; i < s.tris.length; i += 3) cloth.tris.push([P[s.tris[i]], P[s.tris[i + 1]], P[s.tris[i + 2]]]);
  for (let i = 0; i < s.edge.length; i += 2) cloth.edge.push([P[s.edge[i]], P[s.edge[i + 1]]]);
  cloth.joints = s.joints.map(j => ({ loose: j.loose, met: j.met, points: j.points.map(i => P[i]), reach: null }));
  for (const j of cloth.joints) for (const p of j.points) p.joint = j;
  cloth.seams = s.seams.map(o => ({ ...o, a: o.a.map(i => P[i]), b: o.b.map(i => P[i]),
    pairs: o.pairs.map(({ p, q, r, t }) => ({ p: P[p], q: P[q], r: P[r], t })) }));
  gather(cloth);
  return cloth;
}

export function createHistory(take, restore, changed) {
  let past = [], future = [];
  let before = null, open = 0, dirty = false;
  const tell = () => changed(past.length > 0, future.length > 0);
  return {
    // begin() before an action, end(true) after it if it did something.
    // Overlapping actions, such as two fingers dragging, count as one.
    begin() { if (!open++) { before = take(); dirty = false; } },
    end(did) {
      if (!open) return;
      dirty ||= did;
      if (--open) return;
      if (dirty) { past.push(before); if (past.length > LIMIT) past.shift(); future = []; }
      before = null;
      tell();
    },
    close() { if (open) { open = 1; this.end(false); } }, // finish whatever was left unfinished
    run(action) { this.begin(); try { action(); } finally { this.end(true); } },
    undo() { if (past.length && !open) { future.push(take()); restore(past.pop()); tell(); } },
    redo() { if (future.length && !open) { past.push(take()); restore(future.pop()); tell(); } },
  };
}
