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
export function findContacts({ X, U, V, Z, tris, count, still }, gap, range) {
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
        if (still[p] && still[a] || Z[p] & (Z[a] | Z[b] | Z[c])) continue;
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
export function resolveContacts(contacts, { X, P, W, H }, least, floor) {
  const move = (v, k) => {
    for (let i = 0; i < 3; i++) {
      const d = (i === 0 ? m.x : i === 1 ? m.y : m.z) * k;
      X[v + i] += d; P[v + i] += d;
      P[v + i] += (X[v + i] - P[v + i]) * 0.3;
    }
  };
  // held, pinned and floor-resting points cannot give way
  const weight = (v, dir) => !W[v] || (X[v * 3 + 1] >= floor - H[v] - 0.1 && m.y * dir > 0) ? 0 : 1;
  for (let n = 0; n < contacts.length; n += 5) {
    const p = contacts[n], a = contacts[n + 1], b = contacts[n + 2], c = contacts[n + 3], side = contacts[n + 4];
    const thickness = Math.max(least, H[p] + H[a]);
    if (!measure(X, p * 3, a * 3, b * 3, c * 3) || m.d * side >= thickness) continue;
    // already far through: let it be, rather than yanking it back violently
    if (m.d * side < -least * 3) continue;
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
export function selfCollide({ X, U, V, Z, W, H, count }, gap) {
  const least = gap * 0.9, near = gap * 2.5; // closest two separate parts may get
  let thick = least;
  for (let n = 0; n < count; n++) if (H[n] * 2 > thick) thick = H[n] * 2;
  const limit = thick * thick;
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
        const min = Math.max(least, H[n] + H[o]);
        if (d2 >= min * min) continue;
        if (Z[n] & Z[o]) continue; // sewn together
        const wq = W[o];
        if (!(wp + wq)) continue;
        const d = Math.sqrt(d2), c = (min - d) / d / (wp + wq);
        const x = dx * c, y = dy * c, z = dz * c;
        if (wp) { X[p] += x; X[p + 1] += y; X[p + 2] += z; }
        if (wq) { X[q] -= x; X[q + 1] -= y; X[q + 2] -= z; }
      }
    }
    const k = hash(cx, cy, cz);
    next[n] = heads[k]; heads[k] = n;
  }
}

// Threads and triangles close enough that one might poke through the other,
// as a list of [thread start, thread end, a, b, c]
export function findPokes({ X, U, V, Z, threads, tris, still }, gap, range) {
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
  const pairs = [], reach = Math.min(size, range + gap) ** 2, apart = gap * 3;
  for (let l = 0; l < threads.length; l += 2) {
    const i = threads[l], j = threads[l + 1], p = i * 3, q = j * 3;
    const x = (X[p] + X[q]) / 2, y = (X[p + 1] + X[q + 1]) / 2, z = (X[p + 2] + X[q + 2]) / 2;
    const cx = Math.floor(x / size), cy = Math.floor(y / size), cz = Math.floor(z / size);
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) for (let gz = cz - 1; gz <= cz + 1; gz++) {
      for (let n = heads[hash(gx, gy, gz)]; n >= 0; n = next[n]) {
        const a = tris[n * 3];
        if (Math.abs(U[i] - U[a]) <= apart && Math.abs(V[i] - V[a]) <= apart) continue; // neighbours
        const dx = x - mids[n * 3], dy = y - mids[n * 3 + 1], dz = z - mids[n * 3 + 2];
        if (dx * dx + dy * dy + dz * dz > reach || (still[i] && still[a])) continue;
        if ((Z[i] | Z[j]) & (Z[a] | Z[tris[n * 3 + 1]] | Z[tris[n * 3 + 2]])) continue; // the same seam
        pairs.push(i, j, a, tris[n * 3 + 1], tris[n * 3 + 2]);
      }
    }
  }
  return pairs;
}

// Does thread p-q go through triangle a-b-c?
export function pokes(X, p, q, a, b, c) {
  p *= 3; q *= 3; a *= 3; b *= 3; c *= 3;
  const ax = X[a], ay = X[a + 1], az = X[a + 2];
  const ux = X[b] - ax, uy = X[b + 1] - ay, uz = X[b + 2] - az, vx = X[c] - ax, vy = X[c + 1] - ay, vz = X[c + 2] - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const px = X[p] - ax, py = X[p + 1] - ay, pz = X[p + 2] - az, qx = X[q] - ax, qy = X[q + 1] - ay, qz = X[q + 2] - az;
  const d0 = px * nx + py * ny + pz * nz, d1 = qx * nx + qy * ny + qz * nz;
  if ((d0 > 0) === (d1 > 0)) return false;
  const t = d0 / (d0 - d1), x = px + (qx - px) * t, y = py + (qy - py) * t, z = pz + (qz - pz) * t;
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz;
  const wu = x * ux + y * uy + z * uz, wv = x * vx + y * vy + z * vz, det = uu * vv - uv * uv;
  const s = vv * wu - uv * wv, r = uu * wv - uv * wu;
  return s >= 0 && r >= 0 && s + r <= det;
}

// Undo a poke with the smallest nudge that puts both back on the side they came from (S),
// leaving them free to slide along each other
const n3 = [0, 0, 0];
const cross = (X, a, b, c, d) => { // direction square to the lines a-b and c-d
  const ux = X[b] - X[a], uy = X[b + 1] - X[a + 1], uz = X[b + 2] - X[a + 2];
  const vx = X[d] - X[c], vy = X[d + 1] - X[c + 1], vz = X[d + 2] - X[c + 2];
  n3[0] = uy * vz - uz * vy; n3[1] = uz * vx - ux * vz; n3[2] = ux * vy - uy * vx;
  const l = Math.sqrt(n3[0] ** 2 + n3[1] ** 2 + n3[2] ** 2);
  if (l < 1e-6) return false;
  n3[0] /= l; n3[1] /= l; n3[2] /= l;
  return true;
};
const along = (X, a, b) => (X[a] - X[b]) * n3[0] + (X[a + 1] - X[b + 1]) * n3[1] + (X[a + 2] - X[b + 2]) * n3[2];
export function unpoke({ X, S, P, W }, ids, spare) {
  const [p, q, a, b, c] = ids.map(i => i * 3);
  // each option is one group moving away from another: [group, other group, how far]
  let best = null;
  const offer = (one, two, x, y, before) => {
    const now = along(X, x, y), side = before < 0 ? -1 : 1;
    if (now * side > 0) return; // still on the right side here, so this is not where it went through
    const far = Math.abs(now) + spare;
    if (!best || far < best.far) best = { one, two, far, k: side, n: [...n3] };
  };
  for (const v of [p, q]) {
    if (!cross(S, a, b, a, c)) continue;
    const before = along(S, v, a);
    if (cross(X, a, b, a, c)) offer([v], [a, b, c], v, a, before);
  }
  for (const [x, y] of [[a, b], [b, c], [c, a]]) {
    if (!cross(S, p, q, x, y)) continue;
    const before = along(S, p, x);
    if (cross(X, p, q, x, y)) offer([p, q], [x, y], p, x, before);
  }
  if (!best || best.far > spare * 12) return false;
  const free = v => W[v / 3];
  const one = best.one.some(free) ? 1 : 0, two = best.two.some(free) ? 1 : 0;
  if (!(one + two)) return false;
  const shift = (group, k) => {
    for (const v of group) if (free(v)) for (let i = 0; i < 3; i++) { const d = best.n[i] * k; X[v + i] += d; P[v + i] += d; }
  };
  shift(best.one, best.k * best.far / (one + two)); shift(best.two, -best.k * best.far / (one + two));
  return true;
}
