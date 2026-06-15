import * as THREE from "three";

export const clamp8 = (n: number) => (n < 0 ? 0 : n > 255 ? 255 : n);

/** world-space planar UV scale for the verge/apron ground-detail map */
export const DETAIL_UV = 0.11;

/**
 * Shared greyscale ground detail (mottled clumps + speckle) for grass and
 * gravel. Kept near-neutral so the per-vertex colour sets the hue (green vs
 * tan) and this only adds the broken-up surface texture. Used by the verge
 * (road.ts) and the apron + infield (scene.ts) so all the off-track ground
 * matches.
 */
export function makeGroundDetailTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  ctx.fillStyle = "#b4b4b4";
  ctx.fillRect(0, 0, 256, 256);
  // soft patches of lighter/darker ground
  for (let k = 0; k < 150; k++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 7 + rand() * 28;
    const v = rand() < 0.5 ? 135 + rand() * 45 : 195 + rand() * 50;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${v},${v},${v},0.45)`);
    g.addColorStop(1, `rgba(${v},${v},${v},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // fine speckle / blades
  const img = ctx.getImageData(0, 0, 256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rand() - 0.5) * 50;
    img.data[i] = clamp8(img.data[i] + n);
    img.data[i + 1] = clamp8(img.data[i + 1] + n);
    img.data[i + 2] = clamp8(img.data[i + 2] + n);
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
