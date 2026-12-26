// Keeps every vertex on the side of the cloth surface where it started the step.

// Pairs of (vertex, triangle) close enough to possibly touch during this step
export function findContacts({ points, tris, gap }, range) {
  const size = gap * 2.5;
  const cells = new Map();
  const key = (x, y, z) => (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
  for (const t of tris) {
    const [a, b, c] = t;
    const mx = (a.x + b.x + c.x) / 3, my = (a.y + b.y + c.y) / 3, mz = (a.z + b.z + c.z) / 3;
    const k = key(Math.floor(mx / size), Math.floor(my / size), Math.floor(mz / size));
    const entry = { a, b, c, mx, my, mz };
    if (cells.has(k)) cells.get(k).push(entry); else cells.set(k, [entry]);
  }
  const contacts = [];
  const reach = (range + gap) ** 2;
  const far = (p, v) => Math.abs(p.u - v.u) > gap * 5 || Math.abs(p.v - v.v) > gap * 5;
  for (const p of points) {
    const x = Math.floor(p.x / size), y = Math.floor(p.y / size), z = Math.floor(p.z / size);
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) for (let k = z - 1; k <= z + 1; k++) {
      const near = cells.get(key(i, j, k));
      if (!near) continue;
      for (const { a, b, c, mx, my, mz } of near) {
        // cheap rejection before the exact test
        const dx = p.x - mx, dy = p.y - my, dz = p.z - mz;
        if (dx * dx + dy * dy + dz * dz > reach) continue;
        if (!far(p, a) || !far(p, b) || !far(p, c)) continue;
        const m = measure(p, a, b, c);
        if (m && Math.abs(m.d) < range) contacts.push({ p, a, b, c, side: m.d < 0 ? -1 : 1 });
      }
    }
  }
  return contacts;
}

// Signed distance from p to the triangle's plane, if p is above or below the triangle
function measure(p, a, b, c) {
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
  const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
  const wx = p.x - a.x, wy = p.y - a.y, wz = p.z - a.z;
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz;
  const wu = wx * ux + wy * uy + wz * uz, wv = wx * vx + wy * vy + wz * vz;
  const det = uu * vv - uv * uv;
  if (det < 1e-9) return null;
  const s = (vv * wu - uv * wv) / det, t = (uu * wv - uv * wu) / det;
  if (s < -0.15 || t < -0.15 || s + t > 1.15) return null;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  return { d: (wx * nx + wy * ny + wz * nz) / len, nx: nx / len, ny: ny / len, nz: nz / len, s, t };
}

export function resolveContacts(contacts, thickness, floor) {
  for (const { p, a, b, c, side } of contacts) {
    const m = measure(p, a, b, c);
    if (!m || m.d * side >= thickness) continue;
    // already far through: let it be, rather than yanking it back violently
    if (m.d * side < -thickness * 3) continue;
    const push = Math.min(thickness - m.d * side, thickness) * side * 0.3;
    const r = 1 - m.s - m.t;
    // held, pinned and floor-resting points cannot give way
    const w = (v, dir) => v.held || v.pin || (v.y >= floor - 0.1 && m.ny * dir > 0) ? 0 : 1;
    const wp = w(p, side), wa = w(a, -side), wb = w(b, -side), wc = w(c, -side);
    const total = wp + wa * r * r + wb * m.s * m.s + wc * m.t * m.t;
    if (total < 1e-6) continue;
    const move = (v, k) => {
      const x = m.nx * k, y = m.ny * k, z = m.nz * k;
      v.x += x; v.y += y; v.z += z;
      v.px += x; v.py += y; v.pz += z;
      v.px += (v.x - v.px) * 0.3; v.py += (v.y - v.py) * 0.3; v.pz += (v.z - v.pz) * 0.3;
    };
    if (wp) move(p, push / total);
    if (wa) move(a, -push * r / total);
    if (wb) move(b, -push * m.s / total);
    if (wc) move(c, -push * m.t / total);
  }
}
