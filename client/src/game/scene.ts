import * as THREE from "three";
import { Track } from "./track";
import { buildApron, buildClouds, buildGround, buildSky } from "./scenery/terrain";
import { buildBanners, buildGrandstands, buildTrees } from "./scenery/props";

export interface World {
  scene: THREE.Scene;
  /**
   * Re-aim the sun's shadow camera at a world point (the local car). The light
   * DIRECTION is constant, so scene shading never changes — only the tight
   * shadow frustum slides to keep crisp shadows around the action. Called every
   * frame from the render loop.
   */
  updateShadow: (x: number, y: number, z: number) => void;
  dispose: () => void;
}

// The sun is a parallel light, so shading depends only on its DIRECTION, never
// its position. We keep the original look direction and just park the light a
// fixed distance up-sun of whatever point we want shadowed.
export const SUN_DIR = new THREE.Vector3(300, 500, 200).normalize();
const SUN_DIST = 320;
// The blocky "rectangular" shadow edges are texel aliasing, and the only real
// fix is shrinking WORLD-UNITS-PER-TEXEL = (2*SHADOW_HALF) / SHADOW_MAP. No blur
// hides blocks that big; a blur of a coarse map is just a blurry staircase. So
// the two knobs move together: a tight, car-following frustum AND a high-res
// map. Target ≈ 0.02 m/texel (three.js manual's guidance for close shadows).
//   2*50 / 4096 ≈ 0.024 m/texel  — vs the old 2*70/2048 ≈ 0.068 (≈2.8× blockier)
// Tight frustum = crisp shadows on/around the car (where the chase-cam looks);
// it follows the car each frame so distant scenery falls outside it (fogged
// anyway). 4k is a bigger shadow pass — drop SHADOW_MAP to 2048 (≈0.049 m/texel)
// on weak/mobile GPUs if the cost bites.
const SHADOW_HALF = 50;
const SHADOW_MAP = 4096;
// Shadow-camera basis, matching how three.js orients the light's OrthographicCamera
// (local +Z = direction back toward the light = SUN_DIR; world-up as the roll
// reference). The frustum size is FIXED, so this basis never rotates — the
// precondition that makes texel-snapping able to stabilise the shadows.
const SHADOW_Z = SUN_DIR.clone();
const SHADOW_X = new THREE.Vector3()
  .crossVectors(new THREE.Vector3(0, 1, 0), SHADOW_Z)
  .normalize();
const SHADOW_Y = new THREE.Vector3()
  .crossVectors(SHADOW_Z, SHADOW_X)
  .normalize();

/** sky, lights, ground, trees, grandstands and banners around a track */
export function buildWorld(track: Track): World {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87bfe8);
  scene.fog = new THREE.Fog(0x9cc8e8, 600, 2400);

  // Hemi fill is trimmed (was 0.9) now that EVERY surface samples the outdoor
  // sky environment (scene.environment, set in game.ts) for soft sky/ground
  // fill — the two would otherwise double up and wash the scene out.
  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x3e5f33, 0.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3d6, 1.5);
  sun.position.copy(SUN_DIR).multiplyScalar(SUN_DIST);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
  const shadowCam = sun.shadow.camera as THREE.OrthographicCamera;
  // Snug the depth range tightly around the casters (everything sits within
  // ±SHADOW_HALF of the car, at ~SUN_DIST from the light). A tight near/far
  // maximises depth precision, which lets the bias stay small so the car's
  // shadow stays welded to its tyres — the old 10..640 range was wasteful.
  shadowCam.near = SUN_DIST - SHADOW_HALF - 60;
  shadowCam.far = SUN_DIST + SHADOW_HALF + 90;
  shadowCam.left = -SHADOW_HALF;
  shadowCam.right = SHADOW_HALF;
  shadowCam.top = SHADOW_HALF;
  shadowCam.bottom = -SHADOW_HALF;
  // With the texels now fine, PCF only has to soften the EDGE. radius spreads
  // the existing taps into a small bounded penumbra (~radius*texel ≈ 15 cm) —
  // soft, but it can't balloon like VSM would. Bounded penumbra + fine texels =
  // soft AND clean. NOTE: radius is only honoured under PCFShadowMap — the
  // previous PCFSoftShadowMap silently ignored it (see main.ts shadowMap.type).
  sun.shadow.radius = 6;
  // small negative depth bias kills acne on the near-flat road/grass; a light
  // normal-offset cleans the car's curved bodywork. Both kept low — the tight
  // frustum gives plenty of depth precision, and a low normalBias keeps the
  // car's shadow welded to its tyres instead of peter-panning off the ground.
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.3;
  scene.add(sun);
  scene.add(sun.target); // a DirectionalLight only aims at a target in the graph

  // Snap the frustum centre to whole shadow-map texels so the projected shadows
  // don't crawl/shimmer as the light slides with the car. The snap MUST happen
  // in the light's view plane (along its X/Y axes), not world X/Z — which texel
  // a fragment samples is decided by the light's projection, so a world-space
  // round leaves sub-texel drift the shadows still swim on. We decompose the
  // target onto the shadow basis, round the in-plane components, keep the depth
  // component, then rebuild the world position.
  const texel = (SHADOW_HALF * 2) / SHADOW_MAP;
  const updateShadow = (x: number, y: number, z: number) => {
    const dx = x * SHADOW_X.x + y * SHADOW_X.y + z * SHADOW_X.z; // along light X
    const dy = x * SHADOW_Y.x + y * SHADOW_Y.y + z * SHADOW_Y.z; // along light Y
    const dz = x * SHADOW_Z.x + y * SHADOW_Z.y + z * SHADOW_Z.z; // depth (kept)
    const sx = Math.round(dx / texel) * texel;
    const sy = Math.round(dy / texel) * texel;
    const tx = SHADOW_X.x * sx + SHADOW_Y.x * sy + SHADOW_Z.x * dz;
    const ty = SHADOW_X.y * sx + SHADOW_Y.y * sy + SHADOW_Z.y * dz;
    const tz = SHADOW_X.z * sx + SHADOW_Y.z * sy + SHADOW_Z.z * dz;
    sun.target.position.set(tx, ty, tz);
    sun.position.set(
      tx + SUN_DIR.x * SUN_DIST,
      ty + SUN_DIR.y * SUN_DIST,
      tz + SUN_DIR.z * SUN_DIST,
    );
    sun.target.updateMatrixWorld();
  };

  const disposables: { dispose(): void }[] = [];
  const rand = makeRandom(424243);

  scene.add(buildSky(disposables));
  scene.add(buildClouds(disposables, rand));
  scene.add(buildGround(track, disposables));
  scene.add(buildApron(track, disposables));
  scene.add(buildTrees(track, disposables, rand));
  scene.add(buildGrandstands(track, disposables, rand));
  scene.add(buildBanners(track, disposables, rand));

  return {
    scene,
    updateShadow,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

/** small deterministic PRNG seeding the scenery placement (Lehmer/MINSTD) */
function makeRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}
