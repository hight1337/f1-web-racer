import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const BASE = import.meta.env.BASE_URL;
let renderer: THREE.WebGLRenderer | null = null;
/** textures larger than this are shrunk while loading (graphics setting) */
let maxTex = 4096;
export function initAssets(r: THREE.WebGLRenderer, limit: number) {
  renderer = r;
  maxTex = Math.min(limit, r.capabilities.maxTextureSize);
}

/** pauses before asking again for a file that did not arrive, ms */
const RETRY = [400, 1500, 4000];
/** one lost file must not end the game: ask a few times before giving up */
export async function download(file: string): Promise<Response> {
  for (let i = 0; ; i++) {
    try {
      const reply = await fetch(BASE + file, i ? { cache: 'reload' } : undefined);
      if (reply.ok) return reply;
      throw new Error(`${file}: ${reply.status}`);
    } catch (e) {
      if (i >= RETRY.length) throw e;
      await new Promise((next) => setTimeout(next, RETRY[i]));
    }
  }
}

const texCache = new Map<string, Promise<THREE.Texture>>();
export function tex(
  file: string,
  opt: { srgb?: boolean; repeat?: boolean; flipY?: boolean; aniso?: number } = {},
): Promise<THREE.Texture> {
  const key = file + JSON.stringify(opt);
  let p = texCache.get(key);
  if (!p) {
    p = (async () => {
      const blob = await (await download(file)).blob();
      const o: ImageBitmapOptions = {
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
        imageOrientation: opt.flipY ? 'flipY' : 'none',
      };
      let bmp = await createImageBitmap(blob, o);
      if (Math.max(bmp.width, bmp.height) > maxTex) {
        const k = maxTex / Math.max(bmp.width, bmp.height);
        const small = await createImageBitmap(blob, {
          ...o,
          resizeWidth: bmp.width * k,
          resizeHeight: bmp.height * k,
          resizeQuality: 'high',
        });
        bmp.close();
        bmp = small;
      }
      const t = new THREE.Texture(bmp);
      t.flipY = false;
      t.colorSpace = opt.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = opt.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      t.anisotropy = opt.aniso ?? 8;
      t.needsUpdate = true;
      renderer?.initTexture(t);
      return t;
    })();
    texCache.set(key, p);
  }
  return p;
}

const glbCache = new Map<string, Promise<Map<string, THREE.Mesh>>>();
/** every mesh of a model file by its node name */
export function glb(file: string): Promise<Map<string, THREE.Mesh>> {
  let p = glbCache.get(file);
  if (!p) {
    p = (async () => {
      const g = await new GLTFLoader().parseAsync(await (await download(file)).arrayBuffer(), BASE);
      const m = new Map<string, THREE.Mesh>();
      g.scene.updateMatrixWorld(true);
      g.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) m.set(o.name, o as THREE.Mesh);
      });
      return m;
    })();
    glbCache.set(file, p);
  }
  return p;
}
