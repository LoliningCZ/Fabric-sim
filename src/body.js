// The mannequin: a mesh to look at, and a grid of distances to her skin that the
// fabric uses to rest on her. Both come from public/mannequin.bin.
export async function loadBody(url = './mannequin.bin') {
  const reply = await fetch(url);
  if (!reply.ok) throw new Error('mannequin.bin: ' + reply.status);
  return createBody(await reply.arrayBuffer());
}

export function createBody(buffer) {
  const [verts, corners, nx, ny, nz] = new Uint32Array(buffer, 0, 5);
  const [ox, oy, oz, cell, unit] = new Float32Array(buffer, 20, 5);
  let at = 40;
  const take = (Type, length) => {
    const part = new Type(buffer, at, length);
    at = Math.ceil((at + part.byteLength) / 4) * 4;
    return part;
  };
  const positions = Float32Array.from(take(Int16Array, verts * 3), v => v / 64);
  const index = take(Uint16Array, corners);
  const normals = Float32Array.from(take(Int8Array, verts * 3), v => v / 127);
  const grid = take(Int8Array, nx * ny * nz);

  // Distance from a point to the skin (negative inside), or 99 when far away.
  // Leaves the direction pointing out of the body in g.
  const g = { x: 0, y: 0, z: 0 };
  const distance = (px, py, pz) => {
    const x = (px - ox) / cell, y = (py - oy) / cell, z = (pz - oz) / cell;
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    if (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) return 99;
    const a = x - i, b = y - j, c = z - k;
    const n = (i * ny + j) * nz + k, X = ny * nz, Y = nz;
    const v000 = grid[n], v001 = grid[n + 1], v010 = grid[n + Y], v011 = grid[n + Y + 1];
    const v100 = grid[n + X], v101 = grid[n + X + 1], v110 = grid[n + X + Y], v111 = grid[n + X + Y + 1];
    const v00 = v000 + (v001 - v000) * c, v01 = v010 + (v011 - v010) * c;
    const v10 = v100 + (v101 - v100) * c, v11 = v110 + (v111 - v110) * c;
    const v0 = v00 + (v01 - v00) * b, v1 = v10 + (v11 - v10) * b;
    g.x = v1 - v0;
    g.y = (v01 - v00) * (1 - a) + (v11 - v10) * a;
    g.z = ((v001 - v000) * (1 - b) + (v011 - v010) * b) * (1 - a) + ((v101 - v100) * (1 - b) + (v111 - v110) * b) * a;
    const l = Math.sqrt(g.x * g.x + g.y * g.y + g.z * g.z) || 1;
    g.x /= l; g.y /= l; g.z /= l;
    return (v0 + (v1 - v0) * a) * unit;
  };

  // Move p out of the body until it is `gap` away from the skin
  const pushOut = (p, gap) => {
    for (let n = 0; n < 6; n++) {
      const d = distance(p.x, p.y, p.z);
      if (d >= gap - 0.01) return;
      const k = Math.min(gap - d, 6);
      p.x += g.x * k; p.y += g.y * k; p.z += g.z * k;
    }
  };

  // Is she standing between p and the eye?
  const hides = (p, eye) => {
    const dx = eye.x - p.x, dy = eye.y - p.y, dz = eye.z - p.z;
    const l = Math.hypot(dx, dy, dz) || 1;
    for (let t = 5; t < Math.min(l, 600);) {
      const d = distance(p.x + dx / l * t, p.y + dy / l * t, p.z + dz / l * t);
      if (d < -1) return true;
      t += d === 99 ? 8 : Math.max(1.5, d);
    }
    return false;
  };

  return { positions, normals, index, g, distance, pushOut, hides };
}
