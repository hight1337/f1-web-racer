import * as THREE from 'three';
import type { TrackDef } from '../data/tracks';
import type { Line } from '../sim/line';
import type { Track } from '../sim/track';
import { glb, tex } from './assets';
import type { Quality } from './stage';
import { buildBarriers } from './track/barriers';
import { buildBridges, buildGantry, buildPaddock, buildPosts, buildStands } from './track/buildings';
import { buildCrowd, buildFence, buildSigns } from './track/cards';
import { propMaterial } from './track/propMaterial';
import { buildKerbs, buildRoad, buildVerges } from './track/road';
import { Site } from './track/site';
import type { GroundTextures } from './track/surface';
import { buildTrees } from './track/trees';

export interface TrackView {
  group: THREE.Group;
  update(cam: THREE.Vector3, time: number, cheer: number): void;
  /** the first `count` red lamps, or all of them green */
  setLights(count: number, green: boolean): void;
  dispose(): void;
}
const RED = new THREE.Color(16, 0.35, 0.2),
  GREEN = new THREE.Color(0.2, 9, 1.2),
  DARK = new THREE.Color(0x140404);

async function loadGround(): Promise<GroundTextures> {
  const tiled = { repeat: true, aniso: 12 },
    colour = { ...tiled, srgb: true },
    [tAsp, tAspN, tGra, tGraN, tGrv, tGrvN, tMac] = (
      await Promise.all([
        tex('tex/asphalt.webp', colour),
        tex('tex/asphalt_n.webp', tiled),
        tex('tex/grass.webp', colour),
        tex('tex/grass_n.webp', tiled),
        tex('tex/gravel.webp', colour),
        tex('tex/gravel_n.webp', tiled),
        tex('tex/macro.webp', tiled),
      ])
    ).map((value) => ({ value }));
  return { tAsp, tAspN, tGra, tGraN, tGrv, tGrvN, tMac };
}
async function loadProps() {
  const srgb = { srgb: true },
    [smallMap, smallNormal, bigMap, bigNormal, small, big] = await Promise.all([
      tex('tex/props_small.webp', srgb),
      tex('tex/props_small_n.webp'),
      tex('tex/props_big.webp', srgb),
      tex('tex/props_big_n.webp'),
      glb('models/props_small.glb'),
      glb('models/props_big.glb'),
    ]);
  return { smallMap, smallNormal, bigMap, bigNormal, small, big };
}
async function loadPictures() {
  const srgb = { srgb: true },
    tiled = { srgb: true, repeat: true },
    [trees, leaves, farTrees, crowd, fence, ads, signs] = await Promise.all([
      glb('models/trees.glb'),
      tex('tex/leaves.webp', srgb),
      tex('tex/far_trees.webp', srgb),
      tex('tex/crowd.webp', tiled),
      tex('tex/fence.webp', tiled),
      tex('tex/ads.webp', srgb),
      tex('tex/signs.webp', srgb),
    ]);
  return { trees, leaves, farTrees, crowd, fence, ads, signs };
}

/** Builds a whole circuit out of its shape and a handful of models and textures.
 *  The order matters: whatever is built first takes the space. */
export async function buildTrack(track: Track, line: Line, def: TrackDef, quality: Quality): Promise<TrackView> {
  const [ground, props, pictures] = await Promise.all([loadGround(), loadProps(), loadPictures()]),
    site = new Site(track, line, def, quality, ground),
    { group } = site;
  buildRoad(site);
  buildKerbs(site);
  buildVerges(site);
  group.add(site.land.mesh);

  const fence = buildBarriers(site),
    stands = buildStands(site),
    lamps = buildGantry(site);
  buildPosts(site);
  buildBridges(site);
  buildPaddock(site);
  const smallMaterial = propMaterial(props.smallMap, props.smallNormal),
    bigMaterial = propMaterial(props.bigMap, props.bigNormal);
  site.putUpModels((name) => {
    const small = props.small.get(name),
      model = small ?? props.big.get(name);
    if (!model) throw new Error(`There is no model called ${name}`);
    return { geometry: model.geometry, material: small ? smallMaterial : bigMaterial };
  });

  buildFence(site, fence, pictures.fence);
  buildSigns(site, pictures.ads, pictures.signs);
  const crowd = buildCrowd(site, stands, pictures.crowd),
    swapTrees = buildTrees(site, pictures.trees, pictures.leaves, pictures.farTrees);
  group.traverse((o) => {
    o.matrixAutoUpdate = false;
  });
  group.updateMatrixWorld(true);

  return {
    group,
    update(cam, time, cheer) {
      crowd.time.value = time;
      crowd.cheer.value = cheer;
      swapTrees(cam);
    },
    setLights(count, green) {
      lamps.forEach((m, i) => m.color.copy(green ? GREEN : i < count ? RED : DARK));
    },
    // materials are left alone: the next circuit uses the same shaders, and compiling them again would cost a pause
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) o.dispose();
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    },
  };
}
