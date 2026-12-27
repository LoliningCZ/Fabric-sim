// Choosing a stretch of edge with a finger, for sewing.
// A stretch is { loop, from, delta }: it starts at point `from` of a closed outline and
// runs `delta` along it, forwards or backwards, measured on the flat fabric.
import { edgeLength } from './seams.js';

const flat = (p, q) => Math.hypot(p.u - q.u, p.v - q.v);

// The closed outlines of all fabrics, including the edges of cuts and holes
export function outlines(cloth) {
  const next = new Map();
  const add = (p, q) => { if (!next.has(p)) next.set(p, []); next.get(p).push(q); };
  for (const [p, q] of cloth.edge) if (p.n.has(q)) { add(p, q); add(q, p); }
  const loops = [];
  for (const first of next.keys()) {
    while (next.get(first).length) {
      const points = [first];
      for (let p = first; ;) {
        const q = next.get(p).pop();
        if (!q) break;
        const back = next.get(q), i = back.indexOf(p);
        if (i >= 0) back.splice(i, 1);
        if (q === first) break;
        points.push(q); p = q;
      }
      if (points.length < 3) continue;
      const at = [0];
      for (let i = 1; i < points.length; i++) at.push(at[i - 1] + flat(points[i - 1], points[i]));
      const total = at.at(-1) + flat(points.at(-1), first);
      const loop = { points, at, total, place: new Map(points.map((p, i) => [p, i])) };
      loop.corners = points.map((p, i) => i).filter(i => {
        const a = points.at(i - 1), p = points[i], b = points[(i + 1) % points.length];
        const turn = Math.atan2(b.v - p.v, b.u - p.u) - Math.atan2(p.v - a.v, p.u - a.u);
        return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) > 0.6;
      });
      loops.push(loop);
    }
  }
  return loops;
}

// Follow the finger to point i: of the two ways round, keep to the one it was going
export function stretchTo(part, i) {
  const { loop } = part, ahead = loop.at[i] - loop.at[part.from], limit = loop.total - 1;
  let best = null;
  for (const d of [ahead - loop.total, ahead, ahead + loop.total]) {
    if (Math.abs(d) > limit) continue;
    if (best === null || Math.abs(d - part.delta) < Math.abs(best - part.delta)) best = d;
  }
  if (best !== null) part.delta = best;
}

const indexAt = (loop, d) => {
  d = ((d % loop.total) + loop.total) % loop.total;
  let best = 0, least = Infinity;
  loop.at.forEach((a, i) => { const x = Math.min(Math.abs(a - d), loop.total - Math.abs(a - d)); if (x < least) { least = x; best = i; } });
  return best;
};
export const endOf = part => indexAt(part.loop, part.loop.at[part.from] + part.delta);

export function chainOf(part) {
  const { loop, from, delta } = part, n = loop.points.length, end = endOf(part), way = delta < 0 ? -1 : 1;
  const chain = [loop.points[from]];
  for (let i = from; i !== end && chain.length <= n;) { i = (i + way + n) % n; chain.push(loop.points[i]); }
  return chain;
}

// Turn it round, so that the other end can be moved
export function reverse(part) {
  const end = endOf(part);
  part.from = end; part.delta = -part.delta;
}

// Jump to a corner that is close by
export function snap(part, reach) {
  const { loop } = part;
  const near = i => loop.corners.map(c => {
    let d = loop.at[c] - loop.at[i];
    if (d > loop.total / 2) d -= loop.total;
    if (d < -loop.total / 2) d += loop.total;
    return [Math.abs(d), c, d];
  }).sort((a, b) => a[0] - b[0])[0];
  const start = near(part.from), stop = near(endOf(part));
  let { delta } = part;
  if (stop && stop[0] < reach && Math.abs(delta + stop[2]) > reach) delta += stop[2];
  if (start && start[0] < reach && Math.abs(delta - start[2]) > reach) { part.from = start[1]; delta -= start[2]; }
  part.delta = Math.max(1 - loop.total, Math.min(loop.total - 1, delta));
}

// The whole side between two corners that point i lies on
export function sideAt(loop, i) {
  const { corners } = loop;
  if (corners.length < 2) return null;
  const after = corners.find(c => c > i) ?? corners[0];
  const before = [...corners].reverse().find(c => c <= i) ?? corners.at(-1);
  let delta = loop.at[after] - loop.at[before];
  if (delta <= 0) delta += loop.total;
  return { loop, from: before, delta };
}

export { edgeLength };
