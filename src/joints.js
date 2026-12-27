// Merged pins: one pin that holds points of several layers together.
// A fixed one also stays where it is in the air, a loose one moves with the fabric.
import { FLOOR, THICK, wake } from './cloth.js';

// The first point leads: a fixed joint stays where that one is, and the others come to it
export function join(cloth, points, loose) {
  const all = new Set(points);
  for (const p of points) if (p.joint) for (const q of p.joint.points) all.add(q);
  cloth.joints = cloth.joints.filter(j => !j.points.some(p => all.has(p)));
  const joint = { loose, points: [...all], reach: null };
  for (const p of all) { p.turn = 0; p.joint = joint; p.pin = !loose; }
  cloth.joints.push(joint);
  wake(cloth);
  return joint;
}

export function removePin(cloth, p) {
  const points = p.joint ? p.joint.points : [p];
  cloth.joints = cloth.joints.filter(j => j !== p.joint);
  for (const q of points) { q.pin = false; q.joint = null; }
  wake(cloth);
}

export const isPinned = p => p.pin || Boolean(p.joint);

// Forget points that were torn away or thrown out
export function tidyJoints(cloth) {
  cloth.joints = cloth.joints.filter(j => {
    for (const p of j.points) if (!p.n.size) p.joint = null;
    j.points = j.points.filter(p => p.n.size);
    if (j.points.length > 1) return true;
    for (const p of j.points) p.joint = null; // a fixed one goes on as an ordinary pin
    return false;
  });
}

// How far apart two joined layers rest: just touching
export const layerGap = (p, q, gap) => Math.max(gap * 0.45, (p.f.thickness + q.f.thickness) * THICK / 2) * 1.05;

// Joined fabrics wake up together
// Every group of points that ties fabrics together, by a pin or a seam
export const tiesOf = cloth => [...cloth.joints.map(j => j.points), ...cloth.seams.map(s => [...s.a, ...s.b])];

export function wakeJoined(cloth) {
  if (cloth.fabrics.every(f => !f.asleep)) return;
  const ties = tiesOf(cloth);
  for (let again = true; again;) {
    again = false;
    for (const points of ties) {
      if (points.every(p => p.f.asleep) || !points.some(p => p.f.asleep)) continue;
      for (const { f } of points) if (f.asleep) { f.asleep = false; f.calm = 1; f.rest = null; again = true; }
    }
  }
}

// The point the others go along with: the one under a finger, or the first of a fixed joint.
// Until its layers have met, a loose joint has one too. After that it moves freely.
export const leader = j => j.points.find(p => p.held) || (j.loose && j.met ? null : j.points[0]);

// Has everything arrived? After ten seconds something is in the way, and a loose joint lets go
export function checkMet(cloth) {
  for (const j of cloth.joints) {
    if (j.met || j.points.some(p => p.f.asleep)) continue;
    const [a, ...others] = j.points;
    j.tries = (j.tries || 0) + 1;
    const near = others.every((p, n) => Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z) < layerGap(a, p, cloth.gap) * (n + 1) * 1.3);
    j.met = near || j.tries > 600;
    j.failed = j.met && !near;
  }
}

// One small move of p toward a place, along her skin if she is in between
function walk(p, to, length, turn, body, skin) {
  let dx = to.x - p.x, dy = to.y - p.y, dz = to.z - p.z;
  const l = Math.hypot(dx, dy, dz);
  if (l < 0.01) return false;
  dx /= l; dy /= l; dz /= l;
  let blocked = false;
  if (body && body.distance(p.x, p.y, p.z) < skin + 1.5) {
    const { x, y, z } = body.g, into = dx * x + dy * y + dz * z;
    if (into < -0.05) {
      blocked = true;
      // sideways around her, or around an arm or shoulder that lies level
      let sx = -z, sy = 0, sz = x;
      if (Math.hypot(sx, sz) < 0.5) { sx = 0; sy = -z; sz = y; }
      const s = Math.hypot(sx, sy, sz) || 1, k = turn * 1.2 / s;
      dx += -into * x + sx * k; dy += -into * y + sy * k; dz += -into * z + sz * k;
      const n = Math.hypot(dx, dy, dz) || 1;
      dx /= n; dy /= n; dz /= n;
    }
  }
  const step = Math.min(l, length);
  p.x += dx * step; p.y = Math.min(p.y + dy * step, FLOOR); p.z += dz * step;
  if (body) body.pushOut(p, skin);
  return blocked;
}

// Try both ways around her in advance and take the shorter one
function shorterWay(p, to, body, skin) {
  let best = 1, least = Infinity;
  for (const turn of [1, -1]) {
    const q = { x: p.x, y: p.y, z: p.z };
    let n = 0;
    while (n < 500 && Math.hypot(to.x - q.x, to.y - q.y, to.z - q.z) > 4) { walk(q, to, 3, turn, body, skin); n++; }
    if (n < least) { least = n; best = turn; }
  }
  return best;
}

export function follow(p, lead, gap, length, body, skin) {
  const to = seat(p, lead, gap);
  for (let k = 0; k < 3; k++) {
    if (!p.turn) p.turn = body ? shorterWay(p, to, body, skin) : 1;
    if (walk(p, to, length, p.turn, body, skin)) p.around = 60;
    else if (p.around && !--p.around) p.turn = 0; // she is no longer in the way: choose anew next time
  }
}

// Where a point should be, next to the leading one
function seat(p, lead, gap) {
  const n = Math.max(1, p.joint.points.indexOf(p));
  let dx = p.x - lead.x, dy = p.y - lead.y, dz = p.z - lead.z;
  let l = Math.hypot(dx, dy, dz);
  if (l < 0.01) { dx = 0; dy = -1; dz = 0; l = 1; }
  const far = Math.min(l, layerGap(lead, p, gap) * n);
  return { x: lead.x + dx / l * far, y: lead.y + dy / l * far, z: lead.z + dz / l * far };
}

// Pairs that a loose joint keeps together, drawn in gradually if they start far apart
export function loosePairs(cloth, speed) {
  const pairs = [];
  for (const j of cloth.joints) {
    if (!j.loose || leader(j) || j.points.some(p => p.f.asleep)) continue;
    const [a, ...others] = j.points;
    const far = Math.max(...others.map(p => Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z)));
    j.reach = Math.max(0, Math.min(j.reach ?? far, far + speed) - speed);
    others.forEach((p, n) => pairs.push({ a: a.i, b: p.i, max: Math.max(j.reach, layerGap(a, p, cloth.gap) * (n + 1)) }));
  }
  return pairs;
}
