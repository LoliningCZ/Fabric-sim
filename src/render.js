import * as THREE from 'three';

const CAMERA = 1100; // perspective distance (cut.js uses the same number)
const HOME = { yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0 };

export function createView(canvas) {
  // three.js draws the fabric on a canvas underneath; the original canvas stays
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

  const front = new THREE.MeshStandardMaterial({ side: THREE.FrontSide });
  const back = new THREE.MeshStandardMaterial({ side: THREE.BackSide });
  const geometry = new THREE.BufferGeometry();
  for (const material of [front, back]) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  const view = { ...HOME, W: 0, H: 0, fit: 1 };
  view.home = () => Object.assign(view, HOME);
  view.resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    view.W = canvas.clientWidth; view.H = canvas.clientHeight;
    canvas.width = view.W * ratio; canvas.height = view.H * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    renderer.setPixelRatio(ratio);
    renderer.setSize(view.W, view.H, false);
    view.fit = Math.min(view.W / 700, view.H / 520);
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

  let shownTris, positions;
  const rebuild = ({ points, tris }) => {
    shownTris = tris;
    const index = new Map(points.map((p, i) => [p, i]));
    geometry.dispose();
    positions = new THREE.BufferAttribute(new Float32Array(points.length * 3), 3);
    positions.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', positions);
    geometry.deleteAttribute('normal');
    // corners are listed b/c swapped so the side facing you at the start is the front
    geometry.setIndex(tris.flatMap(([a, b, c]) => [index.get(a), index.get(c), index.get(b)]));
  };

  const drawFabric = (cloth, { color, transparency, gloss }) => {
    if (cloth.tris !== shownTris) rebuild(cloth); // after a cut, tear or reset
    cloth.points.forEach((p, i) => {
      const [x, y, z] = rotate(p);
      positions.setXYZ(i, x, -y, -z);
    });
    positions.needsUpdate = true;
    geometry.computeVertexNormals();
    const clear = transparency > 0;
    for (const m of [front, back]) {
      if (m.transparent !== clear) { m.transparent = clear; m.needsUpdate = true; }
      m.depthWrite = !clear;
      m.opacity = 1 - transparency;
      m.roughness = 1 - gloss * 0.8;
      m.color.set(color);
    }
    back.color.multiplyScalar(0.55);
    aimCamera();
    renderer.render(scene, camera);
  };

  view.draw = (cloth, state) => {
    const { color, selected, cutLine } = state;
    drawFabric(cloth, state);
    ctx.clearRect(0, 0, view.W, view.H);
    cloth.points.forEach(view.project);
    if (selected) {
      ctx.save();
      ctx.strokeStyle = '#ffb000'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.shadowColor = '#ffb000'; ctx.shadowBlur = 12;
      ctx.beginPath();
      for (const [a, b] of cloth.edge) { ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); }
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#f2c14e';
    for (const p of cloth.points) if (p.pin) {
      ctx.beginPath(); ctx.arc(p.sx, p.sy, 8, 0, Math.PI * 2); ctx.fill();
    }
    if (cutLine) {
      // black on light fabric, white on dark fabric, with a thin opposite edge
      const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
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
