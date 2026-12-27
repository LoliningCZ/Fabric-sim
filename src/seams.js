// Seams: two stretches of edge that are held together along their whole length.
// The points of the finer edge are matched by proportion to places on the other one, so a
// longer edge has to gather, and the fabric behind it ruffles.
import { wake, touched } from './cloth.js';

const flatLength = (p, q) => Math.hypot(p.u - q.u, p.v - q.v);

// How far along the edge each point lies, from 0 to 1
function fractions(chain) {
  const at = [0];
  for (let i = 1; i < chain.length; i++) at.push(at[i - 1] + flatLength(chain[i - 1], chain[i]));
  const total = at.at(-1);
  return { total, at: at.map(d => d / total) };
}
export const edgeLength = chain => fractions(chain).total;

// Which place on edge b belongs to each point of edge a
export function match(a, b) {
  const A = fractions(a).at, B = fractions(b).at;
  let k = 0;
  return a.map((p, i) => {
    while (k < b.length - 2 && B[k + 1] < A[i]) k++;
    const t = Math.max(0, Math.min(1, (A[i] - B[k]) / (B[k + 1] - B[k] || 1)));
    return { p, q: b[k], r: b[k + 1], t };
  }).filter(({ p, q, r }) => p !== q && p !== r);
}

export function sew(cloth, a, b) {
  const la = edgeLength(a), lb = edgeLength(b);
  // two pinned edges could never meet, so only the first keeps its pins
  if (a.some(p => p.pin) && b.some(p => p.pin)) for (const p of b) if (!p.joint) p.pin = false;
  const short = Math.min(la, lb);
  const seam = { a, b, gatherA: short / la, gatherB: short / lb, met: false,
    pairs: a.length >= b.length ? match(a, b) : match(b, a) };
  cloth.seams.push(seam);
  touched(cloth);
  return seam;
}

export function unpick(cloth, seam) {
  cloth.seams = cloth.seams.filter(s => s !== seam);
  touched(cloth);
}

// After cuts and tears: forget what is gone, and do not hold a cut in the edge together
export function tidySeams(cloth) {
  for (const s of cloth.seams) {
    s.pairs = s.pairs.filter(({ p, q, r }) => p.n.size && (q.n.size || r.n.size));
    for (const pair of s.pairs) {
      if (pair.q !== pair.r && !pair.q.n.has(pair.r)) {
        const keep = !pair.r.n.size || pair.q.n.size && pair.t < 0.5 ? pair.q : pair.r;
        pair.q = pair.r = keep;
      }
    }
    s.a = s.a.filter(p => p.n.size); s.b = s.b.filter(p => p.n.size);
  }
  cloth.seams = cloth.seams.filter(s => s.pairs.length > 1);
  gather(cloth);
}

// The longer edge is drawn up: along the seam itself its threads really become shorter
export function gather(cloth) {
  if (!cloth.seams.length && !cloth.gathered) return;
  cloth.gathered = cloth.seams.length > 0;
  const drawn = new Map();
  for (const s of cloth.seams) {
    if (s.gatherA < 1) for (const p of s.a) drawn.set(p, [...(drawn.get(p) || []), s]);
    if (s.gatherB < 1) for (const p of s.b) drawn.set(p, [...(drawn.get(p) || []), s]);
  }
  for (const l of cloth.links) {
    l.len = flatLength(l.p, l.q);
    const s = drawn.get(l.p)?.find(o => drawn.get(l.q)?.includes(o));
    if (s) l.len *= Math.min(s.gatherA, s.gatherB);
  }
}

// For each point, the seams it is at or right next to, as bits. There the layers may touch.
export function seamMarks(cloth, list) {
  const Z = new Int32Array(list.length);
  cloth.seams.forEach((s, n) => {
    const bit = 1 << n % 31;
    const mark = p => { if (list[p.i] === p) Z[p.i] |= bit; };
    for (const p of [...s.a, ...s.b]) { mark(p); p.n.forEach(q => { if (flatLength(p, q) < cloth.gap * 1.5) mark(q); }); }
  });
  return Z;
}

// What has to be held together in this step. Edges that are still apart come closer bit by bit.
export function seamPairs(cloth, speed) {
  const out = [];
  for (const s of cloth.seams) {
    if (s.pairs.some(({ p }) => p.f.asleep)) continue;
    let widest = 0;
    for (const { p, q, r, t } of s.pairs) {
      const k = 1 - t;
      const d = Math.hypot(q.x * k + r.x * t - p.x, q.y * k + r.y * t - p.y, q.z * k + r.z * t - p.z);
      if (d > widest) widest = d;
      out.push({ p: p.i, q: q.i, r: r.i, t, max: Math.max(0, d - speed) });
    }
    if (!s.met) {
      s.tries = (s.tries || 0) + 1;
      const near = widest < cloth.gap;
      if (near || s.tries > 720) { s.met = true; s.failed = !near; }
    }
  }
  return out;
}

export function holdSeams(pairs, X, W) {
  for (const { p, q, r, t, max } of pairs) {
    const k = 1 - t, a = p * 3, b = q * 3, c = r * 3;
    const w = W[p] + W[q] * k * k + W[r] * t * t;
    if (!w) continue;
    const dx = X[b] * k + X[c] * t - X[a], dy = X[b + 1] * k + X[c + 1] * t - X[a + 1], dz = X[b + 2] * k + X[c + 2] * t - X[a + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d <= max || d < 1e-9) continue;
    const m = (d - max) / d / w;
    if (W[p]) { X[a] += dx * m; X[a + 1] += dy * m; X[a + 2] += dz * m; }
    if (W[q]) { X[b] -= dx * m * k; X[b + 1] -= dy * m * k; X[b + 2] -= dz * m * k; }
    if (W[r]) { X[c] -= dx * m * t; X[c + 1] -= dy * m * t; X[c + 2] -= dz * m * t; }
  }
}
