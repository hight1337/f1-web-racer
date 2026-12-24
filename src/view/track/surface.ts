import * as THREE from 'three';
import { HAZE, SUN_COLOR, SUN_POWER } from '../sky';
import { FOG } from '../stage';

/** light on flat cards: same sun and sky as the lit materials get */
export const CARD_LIGHT = /* glsl */ `vec3 lit(vec3 a, float sunny){ return a * (vec3(${((SUN_COLOR.r * SUN_POWER) / Math.PI).toFixed(3)}, ${((SUN_COLOR.g * SUN_POWER) / Math.PI).toFixed(3)}, ${((SUN_COLOR.b * SUN_POWER) / Math.PI).toFixed(3)}) * sunny + vec3(0.42, 0.52, 0.66)); }
  vec3 haze(vec3 c, float d){ float f = 1.0 - exp(-d * d * ${(FOG * FOG).toExponential(4)}); return mix(c, vec3(${HAZE.r.toFixed(3)}, ${HAZE.g.toFixed(3)}, ${HAZE.b.toFixed(3)}), f); }`;
/** textures laid over the world, not over the mesh: several patterns mixed so no tile repeats visibly */
const GROUND_FN = /* glsl */ `
  uniform sampler2D tAsp, tAspN, tGra, tGraN, tGrv, tGrvN, tMac; varying vec3 vW; varying vec3 vNw;
  vec3 mac(vec2 p){ return texture2D(tMac, p).rgb; }
  vec3 two(sampler2D t, vec2 p, float s, float m){ vec3 a = texture2D(t, p / s).rgb, b = texture2D(t, vec2(p.y, -p.x) / (s * 3.7) + 0.31).rgb; return mix(a, b, m); }
  vec2 nrm(sampler2D t, vec2 p, float s){ return texture2D(t, p / s).xy * 2.0 - 1.0; }
  void grassAt(vec2 p, out vec3 c, out vec2 n){
    vec3 m1 = mac(p / 23.0), m2 = mac(p / 137.0 + 0.4), m3 = mac(p / 611.0); c = two(tGra, p, 2.0, 0.35 + 0.3 * m1.r);
    c *= mix(0.62, 1.45, m1.g) * mix(0.72, 1.3, m2.r); c = mix(c, c * vec3(1.55, 1.22, 0.62), smoothstep(0.45, 0.8, m2.g * 0.6 + m1.b * 0.4) * 0.75); c = mix(c, vec3(0.10, 0.075, 0.045), smoothstep(0.66, 0.85, m1.b * 0.7 + m2.b * 0.4) * 0.55); c *= mix(0.8, 1.18, m3.r); n = nrm(tGraN, p, 2.0) * 1.3; }
  void gravelAt(vec2 p, out vec3 c, out vec2 n){ vec3 m1 = mac(p / 11.0), m2 = mac(p / 71.0); c = two(tGrv, p, 1.6, 0.3) * mix(0.72, 1.28, m1.r) * mix(0.85, 1.12, m2.g); c = mix(c, c * vec3(0.72, 0.68, 0.62), smoothstep(0.55, 0.75, m2.r) * 0.6);
    float w = sin(dot(p, vec2(0.8, 0.6)) * 3.1 + m1.g * 9.0); n = nrm(tGrvN, p, 1.6) * 1.5 + vec2(0.8, 0.6) * w * 0.10; c *= 1.0 + w * 0.05; }
  void tarmacAt(vec2 p, float old, out vec3 c, out vec2 n){ vec3 m1 = mac(p / 17.0), m2 = mac(p / 93.0 + 0.2); c = two(tAsp, p, 1.2, 0.3) * mix(vec3(1.18), vec3(1.65, 1.62, 1.55), old); c *= mix(0.74, 1.22, m1.r) * mix(0.8, 1.16, m2.g); n = nrm(tAspN, p, 1.2) * 0.9; }
`;
export type GroundTextures = Record<
  'tAsp' | 'tAspN' | 'tGra' | 'tGraN' | 'tGrv' | 'tGrvN' | 'tMac',
  { value: THREE.Texture }
>;
/** `body` paints one kind of ground: it sets the colour gc, the bumps gN and may lower the roughness gR.
 *  Every attribute aName reaches it as vName. Numbers that differ between circuits go into `uniforms`: shaders are shared. */
export function groundMaterial(
  t: GroundTextures,
  body: string,
  vary = '',
  attr = '',
  rough = 0.92,
  uniforms: Record<string, THREE.IUniform> = {},
) {
  const m = new THREE.MeshStandardMaterial({ roughness: rough, metalness: 0, envMapIntensity: 0.8 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, t, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec3 vNw; ${attr} ${vary}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n vW = position; vNw = normal; ${
          attr
            .match(/attribute \w+ (\w+)/g)
            ?.map((a) => {
              const n = a.split(' ')[2];
              return `${n.replace('a', 'v')} = ${n};`;
            })
            .join(' ') ?? ''
        }`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${GROUND_FN} ${vary} vec2 gN; float gR;`)
      .replace(
        '#include <map_fragment>',
        `vec3 gc = vec3(0.2); gN = vec2(0.0); gR = 1.0; vec2 P = vW.xz; { ${body} } diffuseColor.rgb = gc;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(roughness * gR, 0.05, 1.0);')
      .replace(
        '#include <normal_fragment_maps>',
        'normal = normalize((viewMatrix * vec4(normalize(vNw + vec3(gN.x, 0.0, -gN.y) * 0.75), 0.0)).xyz);',
      );
  };
  m.customProgramCacheKey = () => 'ground' + body + vary;
  return m;
}
