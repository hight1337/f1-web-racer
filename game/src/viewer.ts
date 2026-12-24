import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { initAssets, tex } from './view/assets';
import { buildSky, Sun } from './view/sky';
import { Post } from './view/post';
import { CarView, loadCar } from './view/carView';
import { TEAMS } from './data/teams';
const canvas = document.getElementById('c') as HTMLCanvasElement;
const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
r.shadowMap.enabled = true;
r.shadowMap.type = THREE.PCFShadowMap;
r.toneMapping = THREE.NoToneMapping;
r.outputColorSpace = THREE.LinearSRGBColorSpace;
initAssets(r, 4096);
const scene = new THREE.Scene(),
  cam = new THREE.PerspectiveCamera(38, 1, 0.1, 3000),
  post = new Post(r, 4),
  sun = new Sun(scene, 4096, 22),
  ctl = new OrbitControls(cam, canvas);
const size = () => {
  r.setPixelRatio(1);
  r.setSize(innerWidth, innerHeight);
  post.setSize(innerWidth, innerHeight);
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
};
size();
addEventListener('resize', size);
await buildSky(scene, r);
const [a, n] = await Promise.all([
  tex('tex/asphalt.webp', { srgb: true, repeat: true }),
  tex('tex/asphalt_n.webp', { repeat: true }),
]);
for (const t of [a, n]) t.repeat.set(100, 100);
const g = new THREE.Mesh(
  new THREE.PlaneGeometry(120, 120),
  new THREE.MeshStandardMaterial({ map: a, normalMap: n, roughness: 0.88, color: new THREE.Color(2.1, 2.1, 2.1) }),
);
g.rotation.x = -Math.PI / 2;
g.receiveShadow = true;
scene.add(g);
const l = await loadCar();
const cars = TEAMS.slice(0, 6).map((t, i) => {
  const c = new CarView(l, t);
  c.root.position.set((i % 3) * -3.4, 0, i < 3 ? 0 : -8);
  scene.add(c.root);
  return c;
});
cars[1].setWheels(0.25, [0, 0, 0, 0], [0, 0, 0, 0]);
cars[1].setDrs(1);
Object.assign(window as object, {
  cam,
  ctl,
  cars,
  post,
  sun,
  THREE,
  r,
  scene,
  view(p: number[], t: number[], f = 38) {
    cam.position.fromArray(p);
    ctl.target.fromArray(t);
    cam.fov = f;
    cam.updateProjectionMatrix();
    ctl.update();
  },
});
cam.position.set(5, 2, 7);
ctl.target.set(-1, 0.4, 0);
ctl.update();
sun.follow({ x: -3, y: 0, z: -3 }, null);
r.setAnimationLoop(() => {
  ctl.update();
  post.render(scene, cam);
});
