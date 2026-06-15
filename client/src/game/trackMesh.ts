import * as THREE from "three";
import { Track } from "./track";
import { buildEdgeLines, buildKerbs, buildRoad, buildVerge } from "./trackvis/road";
import { buildBridges, buildWalls } from "./trackvis/barriers";
import {
  buildBrakeMarkers,
  buildGantry,
  buildGridSlots,
  buildStartLine,
} from "./trackvis/trackside";

// re-exported for the scene's apron/infield, which share the verge's detail map
export { DETAIL_UV, makeGroundDetailTexture } from "./trackvis/textures";

export interface TrackVisual {
  group: THREE.Group;
  /** 5 start lights, index 0..4; tint via setStartLights */
  setStartLights: (lit: number, green: boolean) => void;
  dispose: () => void;
}

export function buildTrackVisual(track: Track): TrackVisual {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];

  // big near-flat surfaces RECEIVE the sun's shadows; the upright structures
  // (walls, gantry, bridges, marker boards) CAST them. Flat ground decals (edge
  // lines, start line, grid boxes) are left out — a shadow on a painted line
  // adds nothing and only risks z-fighting with the road beneath it.
  const verge = buildVerge(track, disposables);
  verge.receiveShadow = true;
  group.add(verge);
  const road = buildRoad(track, disposables);
  road.receiveShadow = true;
  group.add(road);
  const bridges = buildBridges(track, disposables);
  castAndReceive(bridges);
  group.add(bridges);
  group.add(buildEdgeLines(track, disposables));
  const kerbs = buildKerbs(track, disposables);
  kerbs.receiveShadow = true;
  group.add(kerbs);
  const walls = buildWalls(track, disposables);
  walls.castShadow = true;
  group.add(walls);
  group.add(buildStartLine(track, disposables));
  group.add(buildGridSlots(track, disposables));
  const markers = buildBrakeMarkers(track, disposables);
  castAndReceive(markers);
  group.add(markers);

  const { gantry, setStartLights } = buildGantry(track, disposables);
  castAndReceive(gantry);
  group.add(gantry);
  setStartLights(0, false);

  return {
    group,
    setStartLights,
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

/** flag every mesh under an object as both a shadow caster and receiver */
function castAndReceive(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
}
