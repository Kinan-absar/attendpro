// A small living district: a building site, an office, a warehouse, a shop and a clinic.
// Each has its own clock-in zone; requests travel between them.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { skyAt } from './sky';

export interface Shot {
  az: number; el: number; dist: number;
  /** point looked at */
  x: number; y: number; z: number;
  /** where the site sits in the frame, -0.5..0.5 of the width / height */
  ox: number; oy: number;
}
export interface Worksite {
  set(next: Partial<{ hour: number; shot: Shot; floors: number; zone: number; route: number; routeOn: number; people: number | null; focus: number }>): void;
  pulse(): void;
  resize(): void;
  dispose(): void;
}

const TEAL = 0x14b8a6, NAVY = 0x142d4e, CORAL = 0xff6b4a;
const FLOORS = 15, FH = 0.78, TS = 0.78, CREW = 70;
/** The five workplaces, in the order used by `focus`. */
export const PLACES = [
  { id: 'site', x: -7.4, z: -6.3, r: 4.6 },
  { id: 'office', x: 0.9, z: -7.4, r: 3.1 },
  { id: 'warehouse', x: 8.9, z: -5.9, r: 4.5 },
  { id: 'shop', x: -6.7, z: 7.1, r: 4.1 },
  { id: 'clinic', x: 6.9, z: 7.1, r: 4.1 },
] as const;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => { t = clamp(t); return t * t * (3 - 2 * t); };
const rand = (n: number) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

function paint(g: THREE.BufferGeometry, color: number) {
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g.index ? g.toNonIndexed() : g;
}

function windowTexture(cols: number, rows: number, lit: boolean, seed: number) {
  const c = document.createElement('canvas'); c.width = 256; c.height = Math.round((256 / cols) * rows);
  const x = c.getContext('2d')!;
  x.fillStyle = lit ? '#000' : '#dfe8ee'; x.fillRect(0, 0, c.width, c.height);
  const w = c.width / cols, h = c.height / rows;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const r = rand(seed + i * 7.3 + j * 13.1);
    x.fillStyle = lit ? (r > 0.42 ? ['#ffd48a', '#ffbe6b', '#fff0c9'][Math.floor(r * 30) % 3] : '#0a1020') : (r > 0.5 ? '#6fa6c4' : '#5b93b4');
    x.fillRect(i * w + w * 0.12, j * h + h * 0.14, w * 0.76, h * 0.72);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d')!; const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}

export function createWorksite(canvas: HTMLCanvasElement, opts: { still?: boolean } = {}): Worksite {
  const small = Math.min(window.innerWidth, window.innerHeight) < 560;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 1, 260);
  const trash: { dispose(): void }[] = [renderer];
  const keep = <T extends { dispose(): void }>(o: T) => { trash.push(o); return o; };

  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(small ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -21, right: 21, top: 21, bottom: -21, near: 1, far: 95 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03; sun.shadow.radius = 5;
  const hemi = new THREE.HemisphereLight(0xffffff, 0xd9b48f, 1.4);
  scene.add(sun, hemi);

  // ── Everything that never moves, merged into one mesh ──────────────────
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, ry = 0, rz = 0) => {
    g.rotateZ(rz); g.rotateY(ry); g.translate(x, y, z); parts.push(paint(g, color));
  };
  const box = (w: number, h: number, d: number, color: number, x: number, y: number, z: number, ry = 0) => add(new THREE.BoxGeometry(w, h, d), color, x, y + h / 2, z, ry);
  const cyl = (r1: number, r2: number, h: number, color: number, x: number, y: number, z: number, seg = 12, rz = 0, ry = 0) => add(new THREE.CylinderGeometry(r1, r2, h, seg), color, x, y, z, ry, rz);

  // glass that lights up after dark
  const panes: THREE.BufferGeometry[] = [];
  const pane = (w: number, h: number, d: number, x: number, y: number, z: number, ry = 0) => { const g = new THREE.BoxGeometry(w, h, d); g.rotateY(ry); g.translate(x, y + h / 2, z); panes.push(g); };

  cyl(17, 17, 0.7, 0xe9cfae, 0, -0.35, 0, 110);
  cyl(17, 15.8, 1.6, 0x1b3a61, 0, -1.5, 0, 110);
  // streets
  box(33.2, 0.02, 2.5, 0x4a5a70, 0, 0, 0); box(2.4, 0.02, 15.5, 0x4a5a70, 0, 0, 8.9);
  for (let i = -15; i < 16; i += 1.5) if (Math.abs(i) > 1.4) box(0.7, 0.012, 0.09, 0xf5ead8, i, 0.015, 0);
  for (let i = 2.4; i < 16; i += 1.5) box(0.09, 0.012, 0.7, 0xf5ead8, 0, 0.015, i);
  for (let i = 0; i < 6; i++) box(0.24, 0.012, 1.5, 0xf5ead8, -1 + i * 0.4, 0.016, 2.1);
  // forecourts
  const yard = [0xdcb98f, 0xf6ece0, 0xd9d3cb, 0xf3dcc4, 0xeef0ec];
  PLACES.forEach((p, i) => cyl(p.r - 0.35, p.r - 0.35, 0.05, yard[i], p.x, 0.025, p.z, 56));

  const crate = (x: number, y: number, z: number, i: number) => box(0.72, 0.5, 0.72, i % 2 ? 0xc98f5a : 0xd9a56f, x, y, z);
  // 1. building site
  const cabin = (x: number, y: number, z: number, ry: number, color: number) => {
    const g: [number, number, number, number, number, number, number][] = [[2.1, 0.8, 0.95, color, 0, 0, 0], [2.16, 0.06, 1.0, 0xffffff, 0, 0.8, 0], [0.36, 0.6, 0.04, NAVY, -0.62, 0.06, 0.48], [0.6, 0.3, 0.04, 0xbfe3ee, 0.3, 0.36, 0.48]];
    for (const [w, h, d, c, px, py, pz] of g) { const b = new THREE.BoxGeometry(w, h, d); b.translate(px, py + h / 2, pz); add(b, c, x, y, z, ry); }
  };
  cabin(-10.2, 0, -3.9, 0.75, 0xffffff); cabin(-10.2, 0.86, -3.9, 0.75, CORAL);
  for (let q = 0; q < 3; q++) for (let i = 0; i < 4 - q; i++) cyl(0.13, 0.13, 1.9, 0xc9d3dc, -4.4, 0.14 + q * 0.23, -3.6 + (i + q / 2) * 0.27, 10, Math.PI / 2);
  add(new THREE.ConeGeometry(0.75, 0.62, 9), 0xc99a63, -10.6, 0.33, -7.4);
  const CX = -4.3, CZ = -9.0, M = 12.6;
  box(1.2, 0.3, 1.2, 0xb7c0c9, CX, 0, CZ);
  for (const [dx, dz] of [[-0.21, -0.21], [0.21, -0.21], [0.21, 0.21], [-0.21, 0.21]]) box(0.075, M, 0.075, 0xf7b733, CX + dx, 0.25, CZ + dz);
  for (let y = 0; y < M - 0.5; y += 0.5) for (let s = 0; s < 4; s++) {
    const g = new THREE.BoxGeometry(0.04, 0.65, 0.04); g.rotateZ((Math.round(y / 0.5) % 2 ? 1 : -1) * 0.7); g.translate(0, 0.25, 0.21); g.rotateY((s * Math.PI) / 2);
    add(g, 0xf7b733, CX, y + 0.25, CZ);
  }
  // 2. office: podium, canopy and sign (the glass tower itself is below)
  box(4.3, 0.75, 3.7, 0xffffff, 0.9, 0.05, -7.9); pane(3.7, 0.5, 0.05, 0.9, 0.16, -6.03); box(1.7, 0.09, 0.9, TEAL, 0.9, 0.74, -5.7);
  box(3.0, 0.28, 3.0, NAVY, 0.9, 9.2, -8.0); box(1.5, 0.75, 0.1, TEAL, 0.9, 9.45, -6.6);
  // 3. warehouse with docks, trucks and pallets
  box(6.7, 2.3, 3.9, 0xf7f2ec, 8.9, 0.05, -7.4); box(6.76, 0.5, 3.96, 0xffb52e, 8.9, 1.72, -7.4);
  for (let i = 0; i < 4; i++) add(new THREE.CylinderGeometry(0.85, 0.85, 3.9, 3).rotateX(Math.PI / 2).rotateZ(0).scale(1, 0.5, 1), 0xdfe5ea, 6.4 + i * 1.66, 2.5, -7.4);
  for (let i = 0; i < 4; i++) { box(1.05, 1.3, 0.06, i === 1 ? 0x23446f : NAVY, 6.5 + i * 1.6, 0.05, -5.42); box(1.2, 0.12, 0.3, CORAL, 6.5 + i * 1.6, 1.38, -5.35); }
  const truck = (x: number, z: number, c: number, ry = 0) => {
    const g: [number, number, number, number, number, number, number][] = [[0.95, 1.05, 1.9, 0xffffff, 0, 0.28, -0.35], [0.97, 0.26, 1.92, c, 0, 0.55, -0.35], [0.9, 0.78, 0.62, c, 0, 0.2, 0.98], [0.78, 0.32, 0.05, 0xbfe3ee, 0, 0.58, 1.3]];
    for (const [w, h, d, col, px, py, pz] of g) { const b = new THREE.BoxGeometry(w, h, d); b.translate(px, py + h / 2, pz); add(b, col, x, 0, z, ry); }
    for (const [wx, wz] of [[-0.42, 0.95], [0.42, 0.95], [-0.42, -0.85], [0.42, -0.85]]) { const w = new THREE.CylinderGeometry(0.19, 0.19, 0.14, 12); w.rotateZ(Math.PI / 2); w.translate(wx, 0.19, wz); add(w, 0x1c2836, x, 0, z, ry); }
  };
  truck(6.5, -4.2, TEAL); truck(9.7, -4.2, CORAL); truck(-12.4, 0.55, 0xffb52e, Math.PI / 2); truck(11.6, -0.55, NAVY, -Math.PI / 2);
  [[11.6, 0, -3.9], [12.2, 0, -3.3], [11.5, 0.52, -3.85], [11.3, 0, -3.1]].forEach(([x, y, z], i) => crate(x, y + 0.05, z, i));
  // 4. shop with awning and tables outside
  box(5.4, 1.9, 2.9, 0xfff4e4, -6.7, 0.05, 6.3); box(5.6, 0.16, 3.1, 0xffffff, -6.7, 1.95, 6.3);
  pane(3.4, 1.05, 0.06, -7.45, 0.2, 7.78); box(0.75, 1.25, 0.06, NAVY, -4.75, 0.05, 7.78); box(2.7, 0.5, 0.12, 0xffb52e, -6.7, 2.14, 7.55);
  for (let i = 0; i < 10; i++) { const g = new THREE.BoxGeometry(0.54, 0.05, 1.0); g.rotateX(0.42); g.translate(-9.13 + i * 0.54, 1.5, 8.18); parts.push(paint(g, i % 2 ? 0xffffff : CORAL)); }
  [[-8.6, 9.6], [-6.6, 10.1], [-4.8, 9.4]].forEach(([x, z], i) => { cyl(0.3, 0.3, 0.05, 0xffffff, x, 0.5, z, 16); cyl(0.03, 0.03, 1.4, 0x8c97a3, x, 0.7, z, 6); add(new THREE.ConeGeometry(0.75, 0.36, 8), i % 2 ? CORAL : TEAL, x, 1.5, z); });
  // 5. clinic with ambulance bay
  box(4.7, 1.35, 3.1, 0xffffff, 6.9, 0.05, 6.2); box(3.1, 1.25, 2.5, 0xffffff, 6.4, 1.4, 6.0); box(4.75, 0.14, 3.15, TEAL, 6.9, 1.32, 6.2);
  pane(1.5, 0.6, 0.05, 5.6, 0.45, 7.77); pane(1.5, 0.6, 0.05, 8.3, 0.45, 7.77); pane(1.0, 0.5, 0.05, 5.5, 1.85, 7.27); box(0.75, 1.0, 0.06, 0x8fc7d6, 6.95, 0.05, 7.77);
  box(0.26, 0.8, 0.08, TEAL, 7.3, 1.66, 7.28); box(0.8, 0.26, 0.08, TEAL, 7.3, 1.93, 7.28);
  truck(9.7, 8.6, TEAL, 0.5);
  // palms
  const palms = [[-2.2, 2.0], [2.2, 2.0], [-2.1, 5.2], [2.1, 5.4], [-2.1, 11.8], [2.2, 12.0], [-13.4, 3.0], [-14.8, -2.6], [13.6, 3.1], [15.0, -1.9], [-12.0, 9.8], [12.0, 9.6], [-3.4, 14.2], [3.8, 14.4], [4.2, -1.9], [-2.4, -1.9], [-14.2, 6.4], [14.4, 6.0]];
  palms.forEach(([x, z], i) => {
    const h = 1.15 + rand(i + 3) * 0.8;
    cyl(0.055, 0.09, h, 0x9a6b45, x, h / 2, z, 6);
    for (let l = 0; l < 7; l++) { const leaf = new THREE.ConeGeometry(0.15, 0.9, 4); leaf.scale(1, 1, 0.25); leaf.rotateZ(1.95); leaf.translate(0.4, 0, 0); leaf.rotateY((l / 7) * Math.PI * 2); add(leaf, l % 2 ? 0x2f8f6b : 0x3aa57c, x, h, z); }
  });
  const staticGeo = keep(mergeGeometries(parts)!); parts.forEach((p) => p.dispose());
  const matte = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }));
  const ground = new THREE.Mesh(staticGeo, matte); ground.castShadow = ground.receiveShadow = true; scene.add(ground);
  const paneMat = keep(new THREE.MeshStandardMaterial({ color: 0x8fc4d8, emissive: 0xffc877, emissiveIntensity: 0, roughness: 0.25 }));
  const paneMesh = new THREE.Mesh(keep(mergeGeometries(panes)!), paneMat); panes.forEach((p) => p.dispose()); scene.add(paneMesh);

  // ── Neighbourhood ───────────────────────────────────────────────────────
  const dayTex = keep(windowTexture(6, 6, false, 3)), nightTex = keep(windowTexture(6, 6, true, 3));
  const cityMat = keep(new THREE.MeshStandardMaterial({ map: dayTex, emissiveMap: nightTex, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6 }));
  const roofMat = keep(new THREE.MeshStandardMaterial({ color: 0xf4ede4, roughness: 0.9 }));
  const unit = keep(new THREE.BoxGeometry(1, 1, 1));
  const cityMats = [cityMat, cityMat, roofMat, roofMat, cityMat, cityMat];
  const city: [number, number, number, number][] = [];
  for (let i = 0; i < 9; i++) { const a = Math.PI - 0.92 + i * 0.23; city.push([Math.sin(a) * 15.1, Math.cos(a) * 15.1, 1.6 + rand(i + 20) * 3.4, a]); }
  const cityMesh = new THREE.InstancedMesh(unit, cityMats, city.length + 1);
  const o = new THREE.Object3D();
  city.forEach(([x, z, h, a], i) => { o.position.set(x, h / 2, z); o.rotation.set(0, a, 0); o.scale.set(1.9, h, 1.5); o.updateMatrix(); cityMesh.setMatrixAt(i, o.matrix); });
  o.position.set(0.9, 4.95, -8.0); o.rotation.set(0, 0, 0); o.scale.set(3.1, 8.5, 3.1); o.updateMatrix(); cityMesh.setMatrixAt(city.length, o.matrix);
  const tint = new THREE.Color(0xffffff); city.forEach((_, i) => cityMesh.setColorAt(i, tint)); cityMesh.setColorAt(city.length, new THREE.Color(0xa9e4df));
  cityMesh.castShadow = cityMesh.receiveShadow = true; scene.add(cityMesh);

  // ── The tower, one floor at a time ──────────────────────────────────────
  const tower = new THREE.Group(); tower.position.set(-7.5, 0.05, -6.5); tower.rotation.y = 0.3; tower.scale.setScalar(TS); scene.add(tower);
  const slabMat = keep(new THREE.MeshStandardMaterial({ color: 0xf6efe6, roughness: 0.85 }));
  const coreMat = keep(new THREE.MeshStandardMaterial({ color: 0xc8cfd6, roughness: 0.9 }));
  const colMat = keep(new THREE.MeshStandardMaterial({ color: CORAL, roughness: 0.7 }));
  const gd = keep(windowTexture(9, 1, false, 8)), gn = keep(windowTexture(9, 1, true, 8));
  const glassMat = keep(new THREE.MeshStandardMaterial({ map: gd, emissiveMap: gn, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.18, metalness: 0.25 }));
  const slabs = new THREE.InstancedMesh(unit, slabMat, FLOORS), cores = new THREE.InstancedMesh(unit, coreMat, FLOORS);
  const cols = new THREE.InstancedMesh(unit, colMat, FLOORS * 8), glass = new THREE.InstancedMesh(unit, [glassMat, glassMat, slabMat, slabMat, glassMat, glassMat], FLOORS);
  [slabs, cores, cols, glass].forEach((m) => { m.castShadow = m.receiveShadow = true; m.frustumCulled = false; tower.add(m); });
  const colAt = [[-2.1, -2.1], [0, -2.1], [2.1, -2.1], [2.1, 0], [2.1, 2.1], [0, 2.1], [-2.1, 2.1], [-2.1, 0]];
  let builtAt = -1;
  const build = (f: number) => {
    if (Math.abs(f - builtAt) < 0.004) return; builtAt = f;
    o.rotation.set(0, 0, 0);
    for (let i = 0; i < FLOORS; i++) {
      const p = clamp(f - i), k = p <= 0 ? 0.0001 : 1, drop = (1 - smooth(p)) * 2.6, y = i * FH + drop;
      o.position.set(0, y + 0.07, 0); o.scale.set(5 * k, 0.14 * k, 5 * k); o.updateMatrix(); slabs.setMatrixAt(i, o.matrix);
      o.position.set(0, y + FH / 2, 0); o.scale.set(1.5 * k, FH * k, 1.5 * k); o.updateMatrix(); cores.setMatrixAt(i, o.matrix);
      colAt.forEach(([x, z], c) => { o.position.set(x, y + FH / 2, z); o.scale.set(0.16 * k, FH * k, 0.16 * k); o.updateMatrix(); cols.setMatrixAt(i * 8 + c, o.matrix); });
      const gk = smooth(f - i - 2.4) || 0.0001;
      o.position.set(0, y + 0.14 + ((FH - 0.14) * gk) / 2, 0); o.scale.set(4.72 * (gk > 0.01 ? 1 : 0.0001), (FH - 0.14) * gk, 4.72 * (gk > 0.01 ? 1 : 0.0001)); o.updateMatrix(); glass.setMatrixAt(i, o.matrix);
    }
    [slabs, cores, cols, glass].forEach((m) => { m.instanceMatrix.needsUpdate = true; });
  };

  // ── Crane top ───────────────────────────────────────────────────────────
  const jib = new THREE.Group(); jib.position.set(CX, M + 0.2, CZ); jib.scale.setScalar(TS); scene.add(jib);
  const jp: THREE.BufferGeometry[] = [];
  const j = (g: THREE.BufferGeometry, c: number, x: number, y: number, z = 0) => { g.translate(x, y, z); jp.push(paint(g, c)); };
  j(new THREE.BoxGeometry(9.6, 0.09, 0.09), 0xf7b733, -4.8, 0, 0.18); j(new THREE.BoxGeometry(9.6, 0.09, 0.09), 0xf7b733, -4.8, 0, -0.18); j(new THREE.BoxGeometry(9.2, 0.07, 0.07), 0xf7b733, -4.6, 0.42);
  for (let i = 0; i < 18; i++) { const g = new THREE.BoxGeometry(0.045, 0.62, 0.045); g.rotateZ(i % 2 ? 0.72 : -0.72); j(g, 0xf7b733, -0.3 - i * 0.51, 0.21); }
  j(new THREE.BoxGeometry(3, 0.12, 0.4), 0xf7b733, 1.5, 0); j(new THREE.BoxGeometry(0.9, 0.8, 0.6), 0x9aa6b2, 2.6, -0.3);
  j(new THREE.BoxGeometry(0.7, 0.75, 0.6), 0xffffff, -0.45, -0.42, 0.45); j(new THREE.BoxGeometry(0.1, 1.5, 0.1), 0xf7b733, 0, 0.7);
  const jibMesh = new THREE.Mesh(keep(mergeGeometries(jp)!), matte); jibMesh.castShadow = true; jib.add(jibMesh);
  const cable = new THREE.Mesh(unit, keep(new THREE.MeshStandardMaterial({ color: 0x2b3a4d }))); const load = new THREE.Mesh(unit, colMat);
  load.scale.set(1.5, 0.16, 0.5); load.castShadow = true; jib.add(cable, load);

  // ── The clock-in zone ───────────────────────────────────────────────────
  const zoneMat = keep(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { a: { value: 0.5 }, t: { value: 0 }, c: { value: new THREE.Color(TEAL) } },
    vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'uniform float a,t;uniform vec3 c;varying vec2 v;void main(){float s=.75+.25*sin(v.x*188.5+t*1.6);gl_FragColor=vec4(c*1.5,pow(1.-v.y,2.2)*a*s);}',
  }));
  const ringMat = keep(new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, depthWrite: false, toneMapped: false }));
  const zones = PLACES.map((p) => {
    const wm = keep(zoneMat.clone()), rm = keep(ringMat.clone());
    const wall = new THREE.Mesh(keep(new THREE.CylinderGeometry(p.r, p.r, 1.7, 96, 1, true)), wm); wall.position.set(p.x, 0.9, p.z);
    const geo = keep(new THREE.RingGeometry(p.r - 0.08, p.r + 0.08, 96).rotateX(-Math.PI / 2));
    const ring = new THREE.Mesh(geo, rm); ring.position.set(p.x, 0.07, p.z); scene.add(wall, ring);
    return { wm, rm, geo, on: 0.4 };
  });
  const waves = [0, 1, 2].map(() => {
    const m = new THREE.Mesh(zones[0].geo, keep(ringMat.clone())); m.position.y = 0.09; m.visible = false; scene.add(m); return { m, t: -1 };
  });

  // ── Crew ────────────────────────────────────────────────────────────────
  const bodyGeo = keep(new THREE.CapsuleGeometry(0.15, 0.3, 4, 10)), hatGeo = keep(new THREE.SphereGeometry(0.145, 12, 10)), dotGeo = keep(new THREE.CircleGeometry(0.34, 24).rotateX(-Math.PI / 2));
  const skinMat = keep(new THREE.MeshStandardMaterial({ roughness: 0.7 })), hatMat = keep(new THREE.MeshStandardMaterial({ roughness: 0.4 })), dotMat = keep(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false }));
  const bodies = new THREE.InstancedMesh(bodyGeo, skinMat, CREW), hats = new THREE.InstancedMesh(hatGeo, hatMat, CREW), dots = new THREE.InstancedMesh(dotGeo, dotMat, CREW);
  bodies.castShadow = hats.castShadow = true;
  [bodies, hats, dots].forEach((m) => { m.frustumCulled = false; scene.add(m); });
  const wear = [[CORAL, 0xffa14a], [NAVY, 0x5b7fae], [0xffb52e, 0xf7d26a], [0xe85d75, 0xffffff], [0xf4fbfa, TEAL]].map((c) => c.map((q) => new THREE.Color(q)));
  const head = [[0xffffff, 0xffd23f], [0x3a2a22, 0x6b4a35], [0xffd23f, 0xffffff], [0x2f2320, 0x8a5a3c], [0x3a2a22, 0xcfd8dc]].map((c) => c.map((q) => new THREE.Color(q)));
  const inC = new THREE.Color(TEAL), outC = new THREE.Color(CORAL);
  // where people stand at each workplace: x and z offsets from its centre
  const yardOf = [[-3.6, 3.6, 2.4, 3.9], [-2.0, 2.0, 1.9, 2.6], [-3.0, 3.2, 1.6, 3.8], [-3.0, 2.8, 2.0, 3.4], [-2.8, 2.4, 2.0, 3.5]];
  const crew = Array.from({ length: CREW }, (_, i) => {
    const k = i % 5, p = PLACES[k], y = yardOf[k];
    let dx = y[0] + rand(i + 50) * (y[1] - y[0]), dz = y[2] + rand(i + 70) * (y[3] - y[2]);
    const far = Math.hypot(dx, dz) / (p.r - 0.45); if (far > 1) { dx /= far; dz /= far; }
    bodies.setColorAt(i, wear[k][rand(i + 4) > 0.45 ? 0 : 1]); hats.setColorAt(i, head[k][rand(i + 8) > 0.45 ? 0 : 1]);
    const late = k === 3 ? 1.3 : 0; // shops close later
    return { k, come: 5.6 + rand(i) * 1.7, go: 17.1 + rand(i + 31) * 1.5 + late * 2.6, night: k === 4 ? i % 2 === 0 : i % 9 === 0, x: p.x + dx, z: p.z + dz, side: rand(i + 5) * 1.4 - 0.7, ph: rand(i + 90) * 6.28 };
  });

  // ── Approval route ──────────────────────────────────────────────────────
  const stops = [new THREE.Vector3(-6.7, 2.9, 6.6), new THREE.Vector3(6.6, 3.2, 6.2), new THREE.Vector3(8.9, 3.3, -7.2), new THREE.Vector3(0.9, 10.3, -8)];
  const routeMat = keep(new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0, toneMapped: false, depthTest: false }));
  const ghostMat = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, toneMapped: false, depthTest: false }));
  const legs = stops.slice(1).map((b, i) => {
    const a = stops[i], m = a.clone().add(b).multiplyScalar(0.5); m.y += 1.4 + a.distanceTo(b) * 0.26;
    const curve = new THREE.QuadraticBezierCurve3(a, m, b);
    const mk = (r: number, mat: THREE.Material) => { const t = new THREE.Mesh(keep(new THREE.TubeGeometry(curve, 48, r, 8)), mat); t.renderOrder = 5; scene.add(t); return t; };
    return { curve, ghost: mk(0.05, ghostMat), live: mk(0.085, routeMat) };
  });
  const nodeGeo = keep(new THREE.SphereGeometry(0.3, 20, 14));
  const nodes = stops.map((s) => { const m = new THREE.Mesh(nodeGeo, keep(new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false, depthTest: false }))); m.position.copy(s); m.renderOrder = 6; scene.add(m); return m; });
  const glowTex = keep(glowTexture());
  const glow = (color: number, size: number, p: THREE.Vector3, parent: THREE.Object3D = scene) => {
    const s = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })));
    s.scale.setScalar(size); s.position.copy(p); parent.add(s); return s;
  };
  const packet = glow(TEAL, 2.2, stops[0]); packet.renderOrder = 7; packet.material.depthTest = false;

  // ── Night ───────────────────────────────────────────────────────────────
  const lamps = [[-3.4, 1.7], [3.4, 1.7], [-10.6, 1.7], [10.6, 1.7], [-1.7, 9.4], [1.7, 13.2], [-5.0, -2.2], [5.0, -2.2]].map(([x, z]) => glow(0xffd9a0, 2.6, new THREE.Vector3(x, 2.3, z)));
  const posts = new THREE.InstancedMesh(unit, coreMat, lamps.length);
  lamps.forEach((l, i) => { o.position.set(l.position.x, 1.1, l.position.z); o.scale.set(0.07, 2.2, 0.07); o.rotation.set(0, 0, 0); o.updateMatrix(); posts.setMatrixAt(i, o.matrix); }); posts.castShadow = true; scene.add(posts);
  const flood = [[-6.8, 2.4, 9.6], [7, 2.6, 9.8], [-7, 3.4, -2.2], [8.6, 3, -3.4]].map(([x, y, z]) => { const l = new THREE.PointLight(0xffc987, 0, 13, 1.6); l.position.set(x, y, z); scene.add(l); return l; });
  const beacon = glow(0xff4a3a, 1.5, new THREE.Vector3(0, 1.6, 0), jib);

  // ── State ───────────────────────────────────────────────────────────────
  const goal = { hour: 5.7, floors: 3, zone: 0.4, route: 0, routeOn: 0, people: null as number | null, focus: -1 };
  const now = { ...goal };
  let shotGoal: Shot = { az: 0.4, el: 0.34, dist: 70, x: 0, y: 2.4, z: 0, ox: 0, oy: 0 }, shot = { ...shotGoal };
  let W = 0, H = 0, raf = 0, last = 0, T = 0, seen = true, first = true, px = 0, py = 0, mx = 0, my = 0;
  const v = new THREE.Vector3();
  let slow = 0.016, frames = 0, level = 0;

  const frame = (ms: number) => {
    raf = 0;
    const dt = Math.min(0.05, (ms - last) / 1000 || 0.016); last = ms; if (!opts.still) T += dt;
    const k = first || opts.still ? 1 : 1 - Math.exp(-dt * 5.2); first = false;
    now.hour = Math.abs(goal.hour - now.hour) > 12 ? goal.hour : lerp(now.hour, goal.hour, k);
    now.floors = lerp(now.floors, goal.floors, k); now.zone = lerp(now.zone, goal.zone, k); now.route = lerp(now.route, goal.route, k * 0.6); now.routeOn = lerp(now.routeOn, goal.routeOn, k); now.people = goal.people; now.focus = goal.focus;
    (Object.keys(shot) as (keyof Shot)[]).forEach((q) => { shot[q] = lerp(shot[q], shotGoal[q], k); });
    mx = lerp(mx, px, k * 0.5); my = lerp(my, py, k * 0.5);

    const s = skyAt(now.hour), h = now.hour;
    // sun by day, moon by night
    const day = h > 5 && h < 19.6, a = day ? ((h - 5) / 14.6) * Math.PI : 1.1;
    sun.position.set(Math.cos(a) * 26, 5 + Math.sin(a) * 26, 15); sun.color.setRGB(s.sun[0] / 255, s.sun[1] / 255, s.sun[2] / 255, THREE.SRGBColorSpace);
    sun.intensity = s.power; hemi.intensity = s.ambient;
    hemi.color.setRGB(s.mid[0] / 255, s.mid[1] / 255, s.mid[2] / 255, THREE.SRGBColorSpace).lerp(new THREE.Color(0xffffff), 0.35);
    cityMat.emissiveIntensity = s.night * 1.25; glassMat.emissiveIntensity = s.night * 1.7; paneMat.emissiveIntensity = s.night * 1.5;
    lamps.forEach((l) => { l.material.opacity = s.night * 0.85; }); flood.forEach((l) => { l.intensity = s.night * 26; });
    beacon.material.opacity = s.night * (opts.still ? 1 : 0.35 + 0.65 * Math.max(0, Math.sin(T * 2.4)));

    build(now.floors);
    const top = now.floors * FH;
    jib.rotation.y = 0.72 + Math.sin(T * 0.13 + h * 0.35) * 0.42;
    const reach = -5.2 + Math.sin(T * 0.21) * 1.2, len = clamp(M / TS - top - 1.6 + Math.sin(T * 0.3) * 0.6, 1.2, 14);
    cable.scale.set(0.035, len, 0.035); cable.position.set(reach, -len / 2, 0); load.position.set(reach, -len, 0);

    zones.forEach((q, i) => {
      const want = now.focus < 0 ? now.zone * 0.75 : i === now.focus ? 1 : 0.16;
      q.on = lerp(q.on, want, k); q.wm.uniforms.a.value = q.on * 0.7; q.wm.uniforms.t.value = T; q.rm.opacity = 0.15 + q.on * 0.85;
    });
    waves.forEach((w) => {
      if (w.t < 0) return; w.t += dt / 1.5; if (w.t >= 1 || opts.still) { w.t = -1; w.m.visible = false; return; }
      if (w.t < 0) return; const e = 1 - (1 - w.t) ** 3; w.m.visible = true; w.m.scale.set(0.08 + e * 1.35, 1, 0.08 + e * 1.35); (w.m.material as THREE.MeshBasicMaterial).opacity = (1 - w.t) * 0.95;
    });

    for (let i = 0; i < CREW; i++) {
      const c = crew[i]; let p: number, on = 1;
      if (now.people !== null) { p = 1; on = i < now.people ? 1 : 0.0001; }
      else if (c.night) { p = h < 12 ? clamp((6.4 - h) / 0.9) : clamp((h - 18.8) / 0.9); }
      else p = h < 12 ? clamp((h - c.come) / 0.95) : 1 - clamp((h - c.go) / 0.95);
      if (p <= 0) on = 0.0001;
      // along the street, then to their own spot
      let x: number, z: number;
      const south = c.k > 2, left = c.x < 0 ? -1 : 1, q1 = clamp(p / 0.6), q2 = smooth((p - 0.6) / 0.4);
      if (south) { x = lerp(c.side, c.x, q2); z = lerp(16.4, c.z, q1); }
      else { x = lerp(left * 16.4, c.x, q1); z = lerp(c.side, c.z, q2); }
      const idle = p >= 1 ? 1 : 0; x += Math.sin(T * 0.4 + c.ph) * 0.35 * idle; z += Math.cos(T * 0.33 + c.ph) * 0.35 * idle;
      const inside = Math.hypot(x - PLACES[c.k].x, z - PLACES[c.k].z) < PLACES[c.k].r, y = 0.32 + Math.abs(Math.sin(T * 5 + c.ph)) * 0.05 * (idle ? 0.4 : 1);
      o.rotation.set(0, 0, 0); o.scale.setScalar(on); o.position.set(x, y, z); o.updateMatrix(); bodies.setMatrixAt(i, o.matrix);
      o.position.y = y + 0.38; o.updateMatrix(); hats.setMatrixAt(i, o.matrix);
      o.position.y = 0.06; o.updateMatrix(); dots.setMatrixAt(i, o.matrix); dots.setColorAt(i, inside ? inC : outC);
    }
    bodies.instanceMatrix.needsUpdate = hats.instanceMatrix.needsUpdate = dots.instanceMatrix.needsUpdate = true; if (dots.instanceColor) dots.instanceColor.needsUpdate = true;

    const on = now.routeOn; routeMat.opacity = on; ghostMat.opacity = on * 0.9;
    legs.forEach((l, i) => { l.ghost.visible = l.live.visible = on > 0.01; const n = l.live.geometry.index!.count; l.live.geometry.setDrawRange(0, Math.floor((clamp(now.route - i) * n) / 6) * 6); });
    nodes.forEach((n, i) => { const m = n.material as THREE.MeshBasicMaterial; m.opacity = on; n.visible = on > 0.01; const done = now.route >= i - 0.04; m.color.set(done ? TEAL : 0xffffff); n.scale.setScalar(done ? 1.15 : 0.8); });
    const li = Math.min(2, Math.floor(now.route)); legs[li].curve.getPoint(clamp(now.route - li), v); packet.position.copy(v); packet.material.opacity = on; packet.scale.setScalar(2 + Math.sin(T * 4) * 0.25);

    const az = shot.az + mx * 0.09 + (opts.still ? 0 : Math.sin(T * 0.08) * 0.03), el = shot.el + my * 0.04, d = shot.dist;
    camera.position.set(shot.x + Math.sin(az) * Math.cos(el) * d, shot.y + Math.sin(el) * d, shot.z + Math.cos(az) * Math.cos(el) * d);
    camera.lookAt(shot.x, shot.y, shot.z); camera.setViewOffset(W, H, -shot.ox * W, shot.oy * H, W, H);
    renderer.render(scene, camera);
    // Slow device? Drop resolution first, then stop redrawing shadows.
    if (!opts.still && dt < 0.05) { slow = slow * 0.95 + dt * 0.05; } else if (!opts.still) slow = slow * 0.95 + 0.0025;
    if (++frames > 70 && slow > 0.027 && level < 2) { level++; frames = 0; slow = 0.016; if (level === 1) resize(); else renderer.shadowMap.autoUpdate = false; }
    if (!opts.still) queue();
  };
  const queue = () => { if (!raf && seen && !document.hidden) raf = requestAnimationFrame(frame); };

  const resize = () => {
    const r = canvas.getBoundingClientRect(); W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    renderer.setPixelRatio(level ? 1 : Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.75)); renderer.setSize(W, H, false);
    camera.aspect = W / H; camera.updateProjectionMatrix(); queue();
  };
  const move = (e: PointerEvent) => { if (e.pointerType !== 'mouse') return; px = (e.clientX / window.innerWidth) * 2 - 1; py = (e.clientY / window.innerHeight) * 2 - 1; };
  const vis = () => { last = performance.now(); queue(); };
  const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; vis(); }); io.observe(canvas);
  const ro = new ResizeObserver(resize); ro.observe(canvas);
  if (!opts.still) window.addEventListener('pointermove', move, { passive: true });
  document.addEventListener('visibilitychange', vis);
  resize();

  return {
    set(n) { const { shot: sh, ...rest } = n; Object.assign(goal, rest); if (sh) shotGoal = sh; queue(); },
    pulse() { const at = PLACES[Math.max(0, goal.focus)], g = zones[Math.max(0, goal.focus)].geo; waves.forEach((w) => { w.m.geometry = g; w.m.position.set(at.x, 0.09, at.z); }); waves.forEach((w, i) => { w.t = -0.0001 - i * 0.22; if (i === 0) w.t = 0; }); waves.forEach((w, i) => { if (i) setTimeout(() => { w.t = 0; }, i * 220); }); queue(); },
    resize,
    dispose() { cancelAnimationFrame(raf); raf = 0; seen = false; io.disconnect(); ro.disconnect(); window.removeEventListener('pointermove', move); document.removeEventListener('visibilitychange', vis); trash.forEach((t) => t.dispose()); },
  };
}
