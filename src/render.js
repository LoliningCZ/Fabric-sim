import * as THREE from 'three';
import { THICK } from './cloth.js';

const CAMERA = 1100; // perspective distance (cut.js uses the same number)
const HOME = { yaw: 0, pitch: 0.2, zoom: 0.82, panX: 0, panY: 0 }; // slightly from above, so the floor shows

export function createView(canvas) {
  // three.js draws the fabric and the mannequin on a canvas underneath; the original canvas stays
  // on top for touch input, pins, the selection outline and the cut line.
  const under = document.createElement('canvas');
  canvas.before(under);
  const ctx = canvas.getContext('2d');
  const renderer = new THREE.WebGLRenderer({ canvas: under, antialias: true, alpha: true });
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  camera.position.z = CAMERA;

  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(0.35, 0.55, 0.75);
  scene.add(new THREE.AmbientLight(0xffffff, 1.5), sun);

  // everything in the world hangs in here and turns with the view
  const world = new THREE.Group();
  world.matrixAutoUpdate = false;
  scene.add(world);
  const view = { ...HOME, W: 0, H: 0, fit: 1 };
  view.home = () => Object.assign(view, HOME);
  view.resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    view.W = canvas.clientWidth; view.H = canvas.clientHeight;
    canvas.width = view.W * ratio; canvas.height = view.H * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    renderer.setPixelRatio(ratio);
    renderer.setSize(view.W, view.H, false);
    view.fit = Math.min(view.W / (innerHeight > innerWidth ? 580 : 700), view.H / 520);
  };

  // fabric space -> rotated by the current view (y down, z away from you)
  const rotate = p => {
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
    const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const x = p.x * cy + p.z * sy, z1 = -p.x * sy + p.z * cy;
    return [x, p.y * cp - z1 * sp, p.y * sp + z1 * cp];
  };

  // world -> screen
  view.project = p => {
    const [x, y, z] = rotate(p);
    const f = CAMERA / Math.max(CAMERA + z, 100) * view.fit * view.zoom;
    p.sx = view.W / 2 + view.panX + x * f;
    p.sy = view.H / 2 + view.panY + y * f;
    p.d = z;
  };

  // screen -> world, keeping the given depth
  view.unproject = (sx, sy, depth) => {
    const f = CAMERA / Math.max(CAMERA + depth, 100) * view.fit * view.zoom;
    const x = (sx - view.W / 2 - view.panX) / f, y = (sy - view.H / 2 - view.panY) / f;
    const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const wy = y * cp + depth * sp, z1 = -y * sp + depth * cp;
    const c = Math.cos(view.yaw), s = Math.sin(view.yaw);
    return { x: x * c - z1 * s, y: wy, z: x * s + z1 * c };
  };

  // the same perspective, zoom and pan as project(), written as a matrix
  const aimCamera = () => {
    const s = 2 * CAMERA * view.fit * view.zoom, near = 50, far = 6000;
    camera.projectionMatrix.set(
      s / view.W, 0, -2 * view.panX / view.W, 0,
      0, s / view.H, 2 * view.panY / view.H, 0,
      0, 0, -(far + near) / (far - near), -2 * far * near / (far - near),
      0, 0, -1, 0);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  };

  let body = null;
  view.addBody = b => {
    body = b;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(b.index, 1));
    geometry.setAttribute('normal', new THREE.BufferAttribute(b.normals, 3));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xb9aea1, roughness: 0.75 }));
    mesh.frustumCulled = false;
    world.add(mesh);
  };

  // Is p behind the mannequin, seen from here?
  view.hidden = p => {
    if (!body) return false;
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
    const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    return body.hides(p, { x: CAMERA * cp * sy, y: -CAMERA * sp, z: -CAMERA * cp * cy });
  };

  // Two meshes per fabric: the front with the rounded edge, and the back. At zero
  // thickness they lie in the same place and each is only visible from its own side.
  const shown = new Map();
  const addMesh = f => {
    const part = () => {
      const geometry = new THREE.BufferGeometry();
      const material = new THREE.MeshStandardMaterial({ side: THREE.FrontSide });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      world.add(mesh);
      return { geometry, material, mesh };
    };
    const s = { front: part(), back: part(), points: [] };
    shown.set(f.id, s);
    return s;
  };
  const setShape = (part, corners, count) => {
    const { geometry } = part;
    geometry.dispose();
    for (const name of ['position', 'normal']) {
      part[name] = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
      part[name].setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, part[name]);
    }
    geometry.setIndex(corners);
  };

  // Place both sides half the thickness away from the middle, and round off the edge
  const shape = (s, half) => {
    const { points, corners, rim, front, back } = s, count = points.length;
    const A = front.position.array, N = front.normal.array, B = back.position.array, M = back.normal.array;
    N.fill(0);
    s.area = s.area?.length === count ? s.area.fill(0) : new Float32Array(count);
    s.depth = s.depth?.length === count ? s.depth : new Float32Array(count);
    for (let i = 0; i < count; i++) { const p = points[i]; B[i * 3] = p.x; B[i * 3 + 1] = p.y; B[i * 3 + 2] = p.z; }
    for (let t = 0; t < corners.length; t += 3) {
      const a = corners[t] * 3, b = corners[t + 1] * 3, c = corners[t + 2] * 3;
      const ux = B[b] - B[a], uy = B[b + 1] - B[a + 1], uz = B[b + 2] - B[a + 2];
      const vx = B[c] - B[a], vy = B[c + 1] - B[a + 1], vz = B[c + 2] - B[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const size = Math.sqrt(x * x + y * y + z * z);
      s.area[corners[t]] += size; s.area[corners[t + 1]] += size; s.area[corners[t + 2]] += size;
      N[a] += x; N[a + 1] += y; N[a + 2] += z; N[b] += x; N[b + 1] += y; N[b + 2] += z; N[c] += x; N[c + 1] += y; N[c + 2] += z;
    }
    for (let i = 0; i < count * 3; i += 3) {
      const l = Math.sqrt(N[i] * N[i] + N[i + 1] * N[i + 1] + N[i + 2] * N[i + 2]) || 1;
      for (let k = i; k < i + 3; k++) N[k] /= l;
      // in a sharp crease the fabric is squeezed thinner, or its inside would turn out
      const flatness = Math.min(1, l / (s.area[i / 3] || 1));
      s.depth[i / 3] = half * flatness ** 4;
    }
    // the edge: after the front come two more rows of points, a bulging middle and the back
    const mid = count * 3, low = mid + rim.points.length * 3;
    for (let k = mid; k < low; k++) N[k] = 0;
    for (const [i, j, p, q] of rim.pairs) { // p and q are the same points, counted along the edge
      const a = i * 3, b = j * 3, dx = B[b] - B[a], dy = B[b + 1] - B[a + 1], dz = B[b + 2] - B[a + 2];
      for (const [n, r] of [[a, p], [b, q]]) {
        const o = mid + r * 3;
        N[o] += dy * N[n + 2] - dz * N[n + 1]; N[o + 1] += dz * N[n] - dx * N[n + 2]; N[o + 2] += dx * N[n + 1] - dy * N[n];
      }
    }
    rim.points.forEach((i, r) => {
      const o = mid + r * 3, w = low + r * 3, n = i * 3, half = s.depth[i];
      const l = Math.sqrt(N[o] * N[o] + N[o + 1] * N[o + 1] + N[o + 2] * N[o + 2]) || 1;
      for (let k = 0; k < 3; k++) {
        N[o + k] /= l;
        A[o + k] = B[n + k] + N[o + k] * half * 0.7;
        A[w + k] = B[n + k] - N[n + k] * half; N[w + k] = -N[n + k];
      }
    });
    for (let i = 0; i < count; i++) for (let k = i * 3; k < i * 3 + 3; k++) {
      A[k] = B[k] + N[k] * s.depth[i]; B[k] -= N[k] * s.depth[i]; M[k] = -N[k];
    }
    for (const part of [front, back]) part.position.needsUpdate = part.normal.needsUpdate = true;
  };

  let shownTris, shownFabrics;
  const rebuild = ({ tris, fabrics }) => { // after a cut, tear, undo, new or removed fabric
    shownTris = tris; shownFabrics = fabrics.map(f => f.id).join();
    const ids = new Set(fabrics.map(f => f.id));
    for (const [id, s] of shown) if (!ids.has(id)) {
      world.remove(s.front.mesh, s.back.mesh);
      for (const part of [s.front, s.back]) { part.geometry.dispose(); part.material.dispose(); }
      shown.delete(id);
    }
    const parts = new Map(fabrics.map(f => [f, { index: new Map(), corners: [] }]));
    for (const [a, b, c] of tris) {
      const { index, corners } = parts.get(a.f);
      // corners are listed b/c swapped so the side facing up at the start is the front
      for (const p of [a, c, b]) {
        if (!index.has(p)) index.set(p, index.size);
        corners.push(index.get(p));
      }
    }
    for (const [f, { index, corners }] of parts) {
      const s = shown.get(f.id) || addMesh(f);
      s.points = [...index.keys()];
      s.corners = corners;
      // the edge is every side that belongs to one triangle only
      const count = index.size, sides = new Set();
      for (let t = 0; t < corners.length; t += 3) for (let k = 0; k < 3; k++) sides.add(corners[t + k] * count + corners[t + (k + 1) % 3]);
      const order = new Map(), pairs = [];
      const place = i => { if (!order.has(i)) order.set(i, order.size); return order.get(i); };
      for (const side of sides) {
        const i = Math.floor(side / count), j = side % count;
        if (!sides.has(j * count + i)) pairs.push([i, j, place(i), place(j)]);
      }
      s.rim = { points: [...order.keys()], pairs };
      const all = [...corners], flipped = [], mid = count, low = count + order.size;
      for (const [i, j, p, q] of pairs) all.push(i, mid + p, mid + q, i, mid + q, j, mid + p, low + p, low + q, mid + p, low + q, mid + q);
      for (let t = 0; t < corners.length; t += 3) flipped.push(corners[t], corners[t + 2], corners[t + 1]);
      setShape(s.front, all, count + order.size * 2);
      setShape(s.back, flipped, count);
      s.fresh = true;
    }
  };

  const drawWorld = cloth => {
    if (cloth.tris !== shownTris || cloth.fabrics.map(f => f.id).join() !== shownFabrics) rebuild(cloth);
    for (const f of cloth.fabrics) {
      const s = shown.get(f.id);
      if (s.fresh || !f.asleep || !s.asleep) { // resting fabric looks the same as last time
        shape(s, f.thickness * THICK / 2);
        s.fresh = false; s.asleep = f.asleep;
      }
      const clear = f.transparency > 0;
      for (const m of [s.front.material, s.back.material]) {
        if (m.transparent !== clear) { m.transparent = clear; m.needsUpdate = true; }
        m.depthWrite = !clear;
        m.opacity = 1 - f.transparency;
        m.roughness = 1 - f.gloss * 0.8;
        m.color.set(f.color);
      }
      s.back.material.color.multiplyScalar(0.55 + Math.min(0.3, f.thickness * 0.6)); // thick fabric looks like one solid thing;
    }
    // the same turning as rotate(), with y and z flipped to what three.js expects
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
    const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    world.matrix.set(
      cy, 0, sy, 0,
      -sy * sp, -cp, cy * sp, 0,
      sy * cp, -sp, -cy * cp, 0,
      0, 0, 0, 1);
    world.matrixWorldNeedsUpdate = true;
    aimCamera();
    renderer.render(scene, camera);
  };

  // The fabric in front at a place on the screen. Points must already be projected.
  view.fabricUnder = (cloth, x, y) => {
    let best = null, depth = Infinity;
    for (const [a, b, c] of cloth.tris) {
      const ux = b.sx - a.sx, uy = b.sy - a.sy, vx = c.sx - a.sx, vy = c.sy - a.sy, wx = x - a.sx, wy = y - a.sy;
      const det = ux * vy - uy * vx;
      if (!det) continue;
      const s = (wx * vy - wy * vx) / det, t = (ux * wy - uy * wx) / det;
      if (s < 0 || t < 0 || s + t > 1) continue;
      const d = a.d + (b.d - a.d) * s + (c.d - a.d) * t;
      if (d < depth) { depth = d; best = a; }
    }
    return best && !view.hidden(best) ? best : null; // a point of that fabric
  };

  // One vertex for each layer under a place on the screen, front to back. Stops at the
  // mannequin and at the first big gap, so the back of a skirt is not caught from the front.
  view.layersUnder = (cloth, x, y) => {
    const hits = [];
    for (const tri of cloth.tris) {
      const [a, b, c] = tri;
      const ux = b.sx - a.sx, uy = b.sy - a.sy, vx = c.sx - a.sx, vy = c.sy - a.sy, wx = x - a.sx, wy = y - a.sy;
      const det = ux * vy - uy * vx;
      if (!det) continue;
      const s = (wx * vy - wy * vx) / det, t = (ux * wy - uy * wx) / det;
      if (s < 0 || t < 0 || s + t > 1) continue;
      const away = p => Math.hypot(p.sx - x, p.sy - y);
      hits.push({ d: a.d + (b.d - a.d) * s + (c.d - a.d) * t, p: tri.reduce((m, p) => away(p) < away(m) ? p : m) });
    }
    hits.sort((a, b) => a.d - b.d);
    const layers = [];
    let last = null;
    for (const { d, p } of hits) {
      if (last !== null && d - last > 30 || view.hidden(p)) break;
      last = d;
      const same = q => q.f === p.f && Math.hypot(q.u - p.u, q.v - p.v) < cloth.gap * 2.5;
      if (!layers.some(same)) layers.push(p);
    }
    return layers;
  };

  const line = (points, color, width) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.sx, p.sy) : ctx.moveTo(p.sx, p.sy)));
    ctx.stroke();
  };
  // The needle tool: all edges, finished seams, and the two stretches that are chosen
  const drawSewing = (cloth, { chains, links }) => {
    ctx.save();
    ctx.strokeStyle = '#8fb7ea'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [a, b] of cloth.edge) { ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); }
    ctx.stroke();
    ctx.setLineDash([6, 6]);
    for (const s of cloth.seams) line(s.a, '#ffffff', 2.5);
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.7;
    for (const [p, q] of links) line([p, q], '#ff8ac2', 1.5);
    ctx.globalAlpha = 1;
    for (const chain of chains) {
      line(chain, '#ff8ac2', 5);
      for (const p of [chain[0], chain.at(-1)]) {
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#ff8ac2'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(p.sx, p.sy, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    ctx.restore();
  };

  view.draw = (cloth, state) => {
    // Safari can report the size late, or change it without telling, so check every frame
    if (canvas.clientWidth !== view.W || canvas.clientHeight !== view.H) view.resize();
    const { cutLine } = state;
    // with the scissors, the outline shows what will be cut
    const selected = state.tool === 'scissors' ? cutLine?.target || state.cutTarget : state.selected;
    drawWorld(cloth);
    ctx.clearRect(0, 0, view.W, view.H);
    cloth.points.forEach(view.project);
    if (selected) {
      ctx.save();
      ctx.strokeStyle = '#ffb000'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.shadowColor = '#ffb000'; ctx.shadowBlur = 12;
      ctx.beginPath();
      for (const [a, b] of cloth.edge) if (a.f === selected) { ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); }
      ctx.stroke();
      ctx.restore();
    }
    const dot = (p, size, color, count) => {
      ctx.globalAlpha = view.hidden(p) ? 0.3 : 1; // faint when it is behind her
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(p.sx, p.sy, size, 0, Math.PI * 2); ctx.fill();
      if (!count) return;
      ctx.fillStyle = '#16191d';
      ctx.fillText(count, p.sx, p.sy + 1);
    };
    ctx.font = '700 14px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of cloth.points) if (p.pin && !p.joint) dot(p, 8, '#f2c14e');
    for (const { points, loose } of cloth.joints) { // merged pins show how many layers they hold
      const color = loose ? '#6fd3b5' : '#f2c14e', [lead, ...others] = points;
      for (const p of others) if (Math.hypot(p.sx - lead.sx, p.sy - lead.sy) > 14) { // still on its way
        ctx.globalAlpha = 0.6; ctx.strokeStyle = color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(lead.sx, lead.sy); ctx.lineTo(p.sx, p.sy); ctx.stroke();
        dot(p, 6, color);
      }
      dot(lead, 11, color, points.length);
    }
    ctx.globalAlpha = 1;
    if (state.merge) { // dragging a pin onto another one
      const { from, to, x, y } = state.merge;
      ctx.strokeStyle = '#f2c14e'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(from.sx, from.sy); ctx.lineTo(x, y); ctx.stroke();
      ctx.beginPath(); ctx.arc(to.sx, to.sy, 18, 0, Math.PI * 2); ctx.stroke();
    }
    if (state.tool === 'sew' && state.sewing) drawSewing(cloth, state.sewing);
    if (cutLine) {
      // black on light fabric, white on dark fabric, with a thin opposite edge
      const [r, g, b] = [1, 3, 5].map(i => parseInt((cutLine.color || '#ffffff').slice(i, i + 2), 16));
      const dark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 100;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.setLineDash([10, 9]);
      for (const [style, width] of [[dark ? '#000' : '#fff', 4], [dark ? '#fff' : '#000', 2]]) {
        ctx.strokeStyle = style; ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(cutLine.from.x, cutLine.from.y); ctx.lineTo(cutLine.to.x, cutLine.to.y);
        ctx.stroke();
      }
      ctx.restore();
    }
  };
  return view;
}
