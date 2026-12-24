import * as THREE from 'three';
import { initAssets } from './assets';
import { Post } from './post';
import { buildSky, HAZE, Sun } from './sky';

export const FOG = 0.00075;
export type Quality = 0 | 1 | 2;
interface Preset {
  /** largest texture side */ texture: number;
  /** antialiasing samples */ samples: number;
  /** shadow map side, and half the width of the area it covers in metres */ shadow: number;
  shadowReach: number;
  /** highest screen pixel ratio */ ratio: number;
  /** cars closer than this are drawn in full detail */ carDetail: number;
  speedBlur: boolean;
}
const PRESETS: readonly [Preset, Preset, Preset] = [
  { texture: 1024, samples: 2, shadow: 1024, shadowReach: 40, ratio: 0.8, carDetail: 18, speedBlur: false },
  { texture: 2048, samples: 4, shadow: 2048, shadowReach: 50, ratio: 1, carDetail: 28, speedBlur: true },
  { texture: 4096, samples: 4, shadow: 4096, shadowReach: 62, ratio: 1.5, carDetail: 45, speedBlur: true },
];

/** The renderer and everything that does not change from track to track: camera, sky, sun, picture effects. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.12, 9000);
  readonly sun: Sun;
  readonly preset: Preset;
  /** resolves when the sky is in place */
  readonly ready: Promise<void>;
  readonly post: Post;
  /** share of the full resolution, lowered on slow computers */
  private scale = 1;

  constructor(
    canvas: HTMLCanvasElement,
    readonly quality: Quality,
  ) {
    const p = (this.preset = PRESETS[quality]);
    const r = (this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NoToneMapping;
    r.outputColorSpace = THREE.LinearSRGBColorSpace;
    initAssets(r, p.texture);
    this.post = new Post(r, p.samples);
    this.sun = new Sun(this.scene, p.shadow, p.shadowReach);
    this.scene.fog = new THREE.FogExp2(HAZE, FOG);
    this.ready = buildSky(this.scene, r);
    this.ready.catch(() => {}); // reported by whoever waits for it
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  private resize() {
    const k = Math.min(devicePixelRatio, this.preset.ratio) * this.scale,
      w = Math.max(1, innerWidth),
      h = Math.max(1, innerHeight);
    this.renderer.setPixelRatio(k);
    this.renderer.setSize(w, h);
    this.post.setSize(Math.round(w * k), Math.round(h * k));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** draw fewer pixels to win back frames; there is a limit to how blurry it may get */
  easeOff() {
    if (this.scale <= 0.6) return;
    this.scale *= 0.86;
    this.resize();
  }

  /** speed: 0..1, strength of the blur at the edges */
  render(speed: number) {
    this.post.out.uniforms.speed.value = this.preset.speedBlur ? speed : 0;
    this.post.render(this.scene, this.camera);
  }
}
