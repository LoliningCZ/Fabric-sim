// Fabric touching fabric. Works on the flat arrays made in cloth.js:
// X = positions, P = positions one step ago (x, y, z after each other),
// U, V = place on the flat pattern, W = 0 for points that cannot move.
const BUCKETS = 1 << 15;
const heads = new Int32Array(BUCKETS);
let next = new Int32Array(8192), mids = new Float64Array(8192 * 3);
const room = n => { if (next.length < n) { next = new Int32Array(n * 2); mids = new Float64Array(n * 6); } };
const hash = (x, y, z) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & (BUCKETS - 1);

// Pairs of (vertex, triangle) close enough to possibly touch during this step,
// as a list of [vertex, a, b, c, side]
export function findContacts({ X, U, V, tris, count, still }, gap, range) {
  const size = gap * 2.5, total = tris.length / 3;
  room(total);
  heads.fill(-1);
  for (let n = 0; n < total; n++) {
    const a = tris[n * 3] * 3, b = tris[n * 3 + 1] * 3, c = tris[n * 3 + 2] * 3;
    const x = mids[n * 3] = (X[a] + X[b] + X[c]) / 3;
    const y = mids[n * 3 + 1] = (X[a + 1] + X[b + 1] + X[c + 1]) / 3;
    const z = mids[n * 3 + 2] = (X[a + 2] + X[b + 2] + X[c + 2]) / 3;
    const k = hash(Math.floor(x / size), Math.floor(y / size), Math.floor(z / size));
    next[n] = heads[k]; heads[k] = n;
  }
  const contacts = [];
  const reach = (range + gap) ** 2, apart = gap * 5;
  for (let p = 0; p < count; p++) {
    const px = X[p * 3], py = X[p * 3 + 1], pz = X[p * 3 + 2], u = U[p], v = V[p];
    const x = Math.floor(px / size), y = Math.floor(py / size), z = Math.floor(pz / size);
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) for (let k = z - 1; k <= z + 1; k++) {
      for (let n = heads[hash(i, j, k)]; n >= 0; n = next[n]) {
        const a = tris[n * 3];
        // cheap rejections before the exact test: neighbours on the pattern, then distance
        if (Math.abs(u - U[a]) <= apart && Math.abs(v - V[a]) <= apart) continue;
        const dx = px - mids[n * 3], dy = py - mids[n * 3 + 1], dz = pz - mids[n * 3 + 2];
        if (dx * dx + dy * dy + dz * dz > reach) continue;
        const b = tris[n * 3 + 1], c = tris[n * 3 + 2];
        if (still[p] && still[a]) continue;
        if (Math.abs(u - U[b]) <= apart && Math.abs(v - V[b]) <= apart) continue;
        if (Math.abs(u - U[c]) <= apart && Math.abs(v - V[c]) <= apart) continue;
        if (measure(X, p * 3, a * 3, b * 3, c * 3) && Math.abs(m.d) < range) contacts.push(p, a, b, c, m.d < 0 ? -1 : 1);
      }
    }
  }
  return contacts;
}

// Signed distance from p to the triangle's plane, if p is above or below the triangle
const m = { d: 0, x: 0, y: 0, z: 0, s: 0, t: 0 };
function measure(X, p, a, b, c) {
  const ax = X[a], ay = X[a + 1], az = X[a + 2];
  const ux = X[b] - ax, uy = X[b + 1] - ay, uz = X[b + 2] - az;
  const vx = X[c] - ax, vy = X[c + 1] - ay, vz = X[c + 2] - az;
  const wx = X[p] - ax, wy = X[p + 1] - ay, wz = X[p + 2] - az;
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz;
  const wu = wx * ux + wy * uy + wz * uz, wv = wx * vx + wy * vy + wz * vz;
  const det = uu * vv - uv * uv;
  if (det < 1e-9) return false;
  const s = (vv * wu - uv * wv) / det, t = (uu * wv - uv * wu) / det;
  if (s < -0.15 || t < -0.15 || s + t > 1.15) return false;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  m.d = (wx * nx + wy * ny + wz * nz) / len;
  m.x = nx / len; m.y = ny / len; m.z = nz / len; m.s = s; m.t = t;
  return true;
}

// Keeps every vertex on the side of the fabric surface where it started the step
export function resolveContacts(contacts, { X, P, W }, thickness, floor) {
  const move = (v, k) => {
    for (let i = 0; i < 3; i++) {
      const d = (i === 0 ? m.x : i === 1 ? m.y : m.z) * k;
      X[v + i] += d; P[v + i] += d;
      P[v + i] += (X[v + i] - P[v + i]) * 0.3;
    }
  };
  // held, pinned and floor-resting points cannot give way
  const weight = (v, dir) => !W[v] || (X[v * 3 + 1] >= floor - 0.1 && m.y * dir > 0) ? 0 : 1;
  for (let n = 0; n < contacts.length; n += 5) {
    const p = contacts[n], a = contacts[n + 1], b = contacts[n + 2], c = contacts[n + 3], side = contacts[n + 4];
    if (!measure(X, p * 3, a * 3, b * 3, c * 3) || m.d * side >= thickness) continue;
    // already far through: let it be, rather than yanking it back violently
    if (m.d * side < -thickness * 3) continue;
    const push = Math.min(thickness - m.d * side, thickness) * side * 0.3;
    const s = m.s, t = m.t, r = 1 - s - t;
    const wp = weight(p, side), wa = weight(a, -side), wb = weight(b, -side), wc = weight(c, -side);
    const total = wp + wa * r * r + wb * s * s + wc * t * t;
    if (total < 1e-6) continue;
    if (wp) move(p * 3, push / total);
    if (wa) move(a * 3, -push * r / total);
    if (wb) move(b * 3, -push * s / total);
    if (wc) move(c * 3, -push * t / total);
  }
}

// Keeps vertices apart from each other. Only looks in neighbouring cells of a grid.
export function selfCollide({ X, U, V, W, count }, gap) {
  const thick = gap * 0.9, near = gap * 2.5, limit = thick * thick; // closest two separate parts may get
  room(count);
  heads.fill(-1);
  for (let n = 0; n < count; n++) {
    const p = n * 3, wp = W[n];
    const cx = Math.floor(X[p] / thick), cy = Math.floor(X[p + 1] / thick), cz = Math.floor(X[p + 2] / thick);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) for (let k = cz - 1; k <= cz + 1; k++) {
      for (let o = heads[hash(i, j, k)]; o >= 0; o = next[o]) {
        const q = o * 3;
        const dx = X[p] - X[q], dy = X[p + 1] - X[q + 1], dz = X[p + 2] - X[q + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= limit || d2 === 0) continue;
        if (Math.abs(U[n] - U[o]) < near && Math.abs(V[n] - V[o]) < near) continue; // neighbours
        const wq = W[o];
        if (!(wp + wq)) continue;
        const d = Math.sqrt(d2), c = (thick - d) / d / (wp + wq);
        const x = dx * c, y = dy * c, z = dz * c;
        if (wp) { X[p] += x; X[p + 1] += y; X[p + 2] += z; }
        if (wq) { X[q] -= x; X[q + 1] -= y; X[q + 2] -= z; }
      }
    }
    const k = hash(cx, cy, cz);
    next[n] = heads[k]; heads[k] = n;
  }
}
