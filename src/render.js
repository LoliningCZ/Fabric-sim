import * as THREE from 'three';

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

  // One mesh per fabric, because each has its own color and finish
  const shown = new Map();
  const addMesh = f => {
    const geometry = new THREE.BufferGeometry();
    const front = new THREE.MeshStandardMaterial({ side: THREE.FrontSide });
    const back = new THREE.MeshStandardMaterial({ side: THREE.BackSide });
    const meshes = [front, back].map(material => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      world.add(mesh);
      return mesh;
    });
    const s = { geometry, front, back, meshes, points: [], positions: null };
    shown.set(f.id, s);
    return s;
  };

  let shownTris, shownFabrics;
  const rebuild = ({ tris, fabrics }) => { // after a cut, tear, undo, new or removed fabric
    shownTris = tris; shownFabrics = fabrics.map(f => f.id).join();
    const ids = new Set(fabrics.map(f => f.id));
    for (const [id, s] of shown) if (!ids.has(id)) {
      world.remove(...s.meshes);
      s.geometry.dispose(); s.front.dispose(); s.back.dispose();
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
      s.geometry.dispose();
      s.points = [...index.keys()];
      s.positions = new THREE.BufferAttribute(new Float32Array(s.points.length * 3), 3);
      s.positions.setUsage(THREE.DynamicDrawUsage);
      s.geometry.setAttribute('position', s.positions);
      s.geometry.deleteAttribute('normal');
      s.geometry.setIndex(corners);
      s.fresh = true;
    }
  };

  const drawWorld = cloth => {
    if (cloth.tris !== shownTris || cloth.fabrics.map(f => f.id).join() !== shownFabrics) rebuild(cloth);
    for (const f of cloth.fabrics) {
      const s = shown.get(f.id);
      if (s.fresh || !f.asleep || !s.asleep) { // resting fabric looks the same as last time
        s.points.forEach((p, i) => s.positions.setXYZ(i, p.x, p.y, p.z));
        s.positions.needsUpdate = true;
        s.geometry.computeVertexNormals();
        s.fresh = false; s.asleep = f.asleep;
      }
      const clear = f.transparency > 0;
      for (const m of [s.front, s.back]) {
        if (m.transparent !== clear) { m.transparent = clear; m.needsUpdate = true; }
        m.depthWrite = !clear;
        m.opacity = 1 - f.transparency;
        m.roughness = 1 - f.gloss * 0.8;
        m.color.set(f.color);
      }
      s.back.color.multiplyScalar(0.55);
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

  view.draw = (cloth, state) => {
    const { selected, cutLine } = state;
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
    ctx.fillStyle = '#f2c14e';
    for (const p of cloth.points) if (p.pin) {
      ctx.globalAlpha = view.hidden(p) ? 0.3 : 1; // faint when it is behind her
      ctx.beginPath(); ctx.arc(p.sx, p.sy, 8, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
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
