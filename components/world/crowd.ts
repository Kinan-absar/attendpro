// Your team, standing in rings. Every ring is a plan; every person is a seat.
import * as THREE from 'three';

export interface Crowd { set(n: number, plan: number): void; dispose(): void }
const MAX = 300, STEP = 0.46, TEAL = 0x14b8a6;
const rand = (n: number) => { const s = Math.sin(n * 91.7 + 3.1) * 43758.5453; return s - Math.floor(s); };
export const ringOf = (cap: number) => STEP * Math.sqrt(cap + 0.6) + 0.42;

export function createCrowd(canvas: HTMLCanvasElement, caps: number[], labels: () => (HTMLElement | null)[], still: boolean): Crowd {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(24, 1, 0.5, 200), trash: { dispose(): void }[] = [renderer];
  const keep = <T extends { dispose(): void }>(o: T) => { trash.push(o); return o; };
  scene.add(new THREE.HemisphereLight(0xffffff, 0xffc9a0, 1.9));
  const sun = new THREE.DirectionalLight(0xffe0bd, 3.1); sun.position.set(-9, 15, 8); sun.castShadow = true; sun.shadow.mapSize.setScalar(2048);
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 40 }); sun.shadow.normalBias = 0.02; scene.add(sun);

  // ground, one band per plan
  const bands = caps.map((cap, i) => {
    const r0 = i ? ringOf(caps[i - 1]) : 0, r1 = ringOf(cap);
    const mat = keep(new THREE.MeshStandardMaterial({ roughness: 1, color: 0xffffff, transparent: true, opacity: 0 }));
    const m = new THREE.Mesh(keep(new THREE.CylinderGeometry(r1, r1, 0.16, 120)), mat); m.position.y = -0.08 - i * 0.05; m.receiveShadow = true; scene.add(m);
    const line = new THREE.Mesh(keep(new THREE.RingGeometry(r1 - 0.045 - i * 0.006, r1 + 0.02, 128).rotateX(-Math.PI / 2)), keep(new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, toneMapped: false }))); line.position.y = 0.012 - i * 0.05; scene.add(line);
    return { mat, line, r0, r1, on: 0 };
  });
  const body = new THREE.InstancedMesh(keep(new THREE.CapsuleGeometry(0.125, 0.25, 4, 10)), keep(new THREE.MeshStandardMaterial({ roughness: 0.75 })), MAX);
  const head = new THREE.InstancedMesh(keep(new THREE.SphereGeometry(0.115, 12, 10)), keep(new THREE.MeshStandardMaterial({ roughness: 0.6 })), MAX);
  [body, head].forEach((m) => { m.castShadow = true; m.frustumCulled = false; scene.add(m); });
  const wear = [0xff6b4a, 0x142d4e, 0x14b8a6, 0xffb52e, 0xe85d75, 0x5b7fae, 0xffffff].map((c) => new THREE.Color(c)), tops = [0x3a2a22, 0x6b4a35, 0xffd23f, 0xffffff, 0x2f2320, 0x8a5a3c].map((c) => new THREE.Color(c));
  const folk = Array.from({ length: MAX }, (_, i) => {
    const r = STEP * Math.sqrt(i + 0.35), a = i * 2.399963;
    body.setColorAt(i, wear[Math.floor(rand(i) * wear.length)]); head.setColorAt(i, tops[Math.floor(rand(i + 400) * tops.length)]);
    return { x: Math.sin(a) * r + (rand(i + 7) - 0.5) * 0.1, z: Math.cos(a) * r + (rand(i + 17) - 0.5) * 0.1, s: 0, tall: 0.92 + rand(i + 60) * 0.2 };
  });
  const full = new THREE.Color(0xfff6ea), live = new THREE.Color(0xaeeee2);
  const o = new THREE.Object3D(), v = new THREE.Vector3();
  let W = 1, H = 1, raf = 0, last = 0, n = 0, plan = 0, view = ringOf(caps[2]), visible = true, first = true;

  const frame = (ms: number) => {
    raf = 0; const dt = Math.min(0.05, (ms - last) / 1000 || 0.016); last = ms;
    const k = still || first ? 1 : 1 - Math.exp(-dt * 5); let busy = false;
    const want = (plan < caps.length ? ringOf(caps[plan]) : ringOf(caps[caps.length - 1])) * 1.16 + 0.35;
    view += (want - view) * k; if (Math.abs(want - view) > 0.01) busy = true;
    for (let i = 0; i < MAX; i++) {
      const p = folk[i], t = i < n ? 1 : 0, sp = still || first ? 1 : 1 - Math.exp(-dt * (6 + rand(i + 5) * 9));
      p.s += (t - p.s) * sp; if (Math.abs(t - p.s) > 0.004) busy = true; else p.s = t;
      const s = Math.max(0.0001, p.s), hop = Math.sin(Math.min(1, p.s) * Math.PI) * 0.55;
      o.position.set(p.x, 0.25 * p.tall * s + hop, p.z); o.scale.setScalar(s * p.tall); o.updateMatrix(); body.setMatrixAt(i, o.matrix);
      o.position.y = 0.57 * p.tall * s + hop; o.updateMatrix(); head.setMatrixAt(i, o.matrix);
    }
    body.instanceMatrix.needsUpdate = head.instanceMatrix.needsUpdate = true;
    bands.forEach((b, i) => {
      const on = i === plan ? 1 : 0; b.on += (on - b.on) * k; if (Math.abs(on - b.on) > 0.01) busy = true;
      b.mat.color.copy(full).lerp(live, b.on); const op = i <= plan ? 1 : 0; b.mat.opacity += (op - b.mat.opacity) * k; if (Math.abs(op - b.mat.opacity) > 0.01) busy = true; (b.line.material as THREE.MeshBasicMaterial).opacity = 0.22 + b.on * 0.78;
    });
    const half = Math.tan((camera.fov * Math.PI) / 360), d = Math.max(view / (half * camera.aspect), (view * 0.74) / half) * 1.03, el = 0.72;
    camera.position.set(0, Math.sin(el) * d, Math.cos(el) * d); camera.lookAt(0, 0.1, 0); camera.updateMatrixWorld();
    renderer.render(scene, camera);
    labels().forEach((e, i) => {
      if (!e || !bands[i]) return; const show = i === plan || i === plan + 1 && bands[i].r1 < view * 1.0;
      const a = i % 2 ? -0.5 : 0.5; v.set(Math.sin(a) * bands[i].r1, 0, Math.cos(a) * bands[i].r1).project(camera);
      e.style.transform = `translate(-50%, -50%) translate(${((v.x + 1) / 2) * W}px, ${((1 - v.y) / 2) * H}px)`; e.style.opacity = show ? '1' : '0'; e.style.visibility = show ? 'visible' : 'hidden';
    });
    first = false; if (busy) queue();
  };
  const queue = () => { if (!raf && visible) raf = requestAnimationFrame(frame); };
  const size = () => { const r = canvas.getBoundingClientRect(); W = Math.max(1, r.width); H = Math.max(1, r.height); renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix(); queue(); };
  const ro = new ResizeObserver(size); ro.observe(canvas);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; last = performance.now(); queue(); }); io.observe(canvas);
  size();
  return {
    set(count, p) { n = Math.min(MAX, count); plan = p; last = performance.now(); queue(); },
    dispose() { cancelAnimationFrame(raf); visible = false; ro.disconnect(); io.disconnect(); trash.forEach((t) => t.dispose()); },
  };
}
