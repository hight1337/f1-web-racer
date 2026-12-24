import * as THREE from 'three';

/** one sheet holds the bumps in red and green and the roughness in blue */
export function propMaterial(c: THREE.Texture, nm: THREE.Texture) {
  const m = new THREE.MeshStandardMaterial({
    map: c,
    normalMap: nm,
    roughnessMap: nm,
    roughness: 1,
    metalness: 0.04,
    envMapIntensity: 0.9,
    side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader
      .replace('texelRoughness.g', 'texelRoughness.b')
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor = roughness * texture2D(roughnessMap, vRoughnessMapUv).b;',
      )
      .replace(
        '#include <normal_fragment_maps>',
        'vec2 nxy = (texture2D(normalMap, vNormalMapUv).xy * 2.0 - 1.0) * 1.3; normal = normalize(tbn * vec3(nxy, sqrt(max(0.05, 1.0 - dot(nxy, nxy)))));',
      );
  };
  m.customProgramCacheKey = () => 'prop';
  return m;
}
