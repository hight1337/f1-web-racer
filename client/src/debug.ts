import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TRACK_MAP, TRACKS } from "@f1web/shared";
import { Track } from "./game/track";
import { buildApron, buildClouds, buildGround, buildSky } from "./game/scenery/terrain";
import { buildBanners, buildGrandstands, buildTrees } from "./game/scenery/props";
import { buildTrackVisual } from "./game/trackMesh";
import { buildCarVisual } from "./game/carMesh";

/**
 * Standalone inspector for the game's meshes — terrain, trackside scenery, the
 * car, the whole track. NOT shipped (served only by Vite at /debug.html). Each
 * builder is added as a named, individually-toggleable LAYER so you can isolate
 * any model (hide the rest, Focus it), flip wireframe to check topology, and
 * orbit freely. Add a new model to MODELS below and it shows up in the panel.
 */

const canvas = document.getElementById("c") as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x202428);
const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x3e5f33, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff3d6, 1.6);
sun.position.set(300, 500, 200);
sun.castShadow = true;
scene.add(sun, sun.target);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 9000);
const controls = new OrbitControls(camera, canvas);
controls.autoRotateSpeed = 1.2;

const grid = new THREE.GridHelper(400, 80, 0x666666, 0x333333);
const axes = new THREE.AxesHelper(20);
scene.add(grid, axes);

// ---------------------------------------------------------------------------

type Layer = { name: string; obj: THREE.Object3D };
type Built = { layer: Layer; dispose?: () => void };

/** every inspectable model: a label + how to build it for the current track */
const MODELS: {
  name: string;
  build: (track: Track, disp: Disp, rand: () => number) => Built;
}[] = [
  { name: "Sky", build: (_t, d) => mk("Sky", buildSky(d)) },
  { name: "Clouds", build: (_t, d, r) => mk("Clouds", buildClouds(d, r)) },
  { name: "Ground (floor)", build: (t, d) => mk("Ground (floor)", buildGround(t, d)) },
  { name: "Apron (terrain)", build: (t, d) => mk("Apron (terrain)", buildApron(t, d)) },
  { name: "Trees", build: (t, d, r) => mk("Trees", buildTrees(t, d, r)) },
  { name: "Grandstands", build: (t, d, r) => mk("Grandstands", buildGrandstands(t, d, r)) },
  { name: "Banners", build: (t, d, r) => mk("Banners", buildBanners(t, d, r)) },
  {
    name: "Track (road/walls/kerbs)",
    build: (t) => {
      const v = buildTrackVisual(t);
      return { layer: { name: "Track (road/walls/kerbs)", obj: v.group }, dispose: v.dispose };
    },
  },
  {
    name: "Car",
    build: (t) => {
      const c = buildCarVisual("#16235f", "DEBUG");
      const s = t.samples[0];
      c.group.position.set(s.x, s.y + 0.1, s.z);
      c.group.rotation.y = Math.atan2(s.tx, s.tz);
      return { layer: { name: "Car", obj: c.group }, dispose: c.dispose };
    },
  },
];

type Disp = { dispose(): void }[];
function mk(name: string, obj: THREE.Object3D): Built {
  return { layer: { name, obj } };
}

let track: Track;
let built: Built[] = [];
let disposables: Disp = [];
let wireframe = false;

function clear() {
  for (const b of built) {
    scene.remove(b.layer.obj);
    b.dispose?.();
  }
  for (const d of disposables) d.dispose();
  built = [];
  disposables = [];
}

let seed = 424243;
const rand = () => ((seed = (seed * 16807) % 2147483647), seed / 2147483647);

function load(id: string) {
  clear();
  seed = 424243;
  track = new Track(TRACK_MAP[id]);
  for (const m of MODELS) {
    const b = m.build(track, disposables, rand);
    scene.add(b.layer.obj);
    built.push(b);
  }
  applyWireframe();
  sizeHelpers();
  frameTrack();
  buildPanel(id);
}

function applyWireframe() {
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const mats = mesh.isMesh
      ? Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      : [];
    for (const mat of mats) if (mat && "wireframe" in mat) (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
  });
}

function bounds(obj: THREE.Object3D) {
  return new THREE.Box3().setFromObject(obj);
}

function focus(obj: THREE.Object3D) {
  const box = bounds(obj);
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3()).length() || 50;
  controls.target.copy(c);
  camera.position.set(c.x + size * 0.5, c.y + size * 0.5, c.z + size * 0.7);
  controls.update();
}

function frameTrack() {
  const t = built.find((b) => b.layer.name.startsWith("Track"));
  if (t) focus(t.layer.obj);
}

function sizeHelpers() {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of track.samples) {
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
  }
  const span = Math.max(maxX - minX, maxZ - minZ) * 1.4;
  grid.position.set((minX + maxX) / 2, track.floorY, (minZ + maxZ) / 2);
  grid.scale.setScalar(span / 400);
}

// ---- control panel --------------------------------------------------------

function buildPanel(id: string) {
  const el = document.getElementById("hud")!;
  el.innerHTML = "";
  const add = (html: string) => {
    const d = document.createElement("div");
    d.innerHTML = html;
    el.appendChild(d);
    return d;
  };

  add(`<b>TRACK</b>`);
  const trackRow = add("");
  for (const td of TRACKS) {
    const b = document.createElement("button");
    b.textContent = td.id;
    b.className = td.id === id ? "on" : "";
    b.onclick = () => load(td.id);
    trackRow.appendChild(b);
  }

  add(`<b>VIEW</b>`);
  const viewRow = add("");
  const toggle = (label: string, get: () => boolean, set: (v: boolean) => void) => {
    const b = document.createElement("button");
    const sync = () => (b.className = get() ? "on" : "");
    b.textContent = label;
    b.onclick = () => { set(!get()); sync(); };
    sync();
    viewRow.appendChild(b);
  };
  toggle("wireframe", () => wireframe, (v) => { wireframe = v; applyWireframe(); });
  toggle("grid", () => grid.visible, (v) => (grid.visible = v));
  toggle("axes", () => axes.visible, (v) => (axes.visible = v));
  toggle("autorotate", () => controls.autoRotate, (v) => (controls.autoRotate = v));
  toggle("fog", () => !!scene.fog, (v) => (scene.fog = v ? new THREE.Fog(0x9cc8e8, 600, 2400) : null));
  const fitBtn = document.createElement("button");
  fitBtn.textContent = "fit all";
  fitBtn.onclick = () => focus(scene);
  viewRow.appendChild(fitBtn);

  add(`<b>LAYERS</b> <span class="hint">(toggle / ⊙ focus)</span>`);
  for (const b of built) {
    const row = add("");
    row.className = "layer";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = b.layer.obj.visible;
    cb.onchange = () => (b.layer.obj.visible = cb.checked);
    const lbl = document.createElement("label");
    lbl.textContent = b.layer.name;
    lbl.onclick = () => { cb.checked = !cb.checked; cb.onchange!(new Event("change")); };
    const f = document.createElement("button");
    f.textContent = "⊙";
    f.title = "focus camera on this";
    f.onclick = () => focus(b.layer.obj);
    row.append(cb, lbl, f);
  }
}

// ---------------------------------------------------------------------------

addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (e.key >= "1" && e.key <= String(Math.min(9, TRACKS.length))) load(TRACKS[+e.key - 1].id);
  else if (k === "w") { wireframe = !wireframe; applyWireframe(); }
  else if (k === "g") grid.visible = !grid.visible;
  else if (k === "r") controls.autoRotate = !controls.autoRotate;
});
addEventListener("resize", () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});

load(TRACKS[0].id);
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

// scripted screenshots / automation
(window as unknown as Record<string, unknown>).__debug = {
  scene, camera, controls, load, focus,
  view(px: number, py: number, pz: number, tx: number, ty: number, tz: number) {
    camera.position.set(px, py, pz);
    controls.target.set(tx, ty, tz);
    controls.update();
  },
};
