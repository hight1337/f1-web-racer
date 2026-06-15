import * as THREE from "three";

/**
 * Tire surface: dark rubber with circumferential grooves across the tread band
 * + a faint shoulder sheen, so the tire reads as a real tire instead of a flat
 * black ring. u wraps around the circumference, v runs across the profile.
 */
export function makeTireTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 64;
  cv.height = 128;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#15151a";
  ctx.fillRect(0, 0, 64, 128);
  // rubber speckle
  let seed = 321;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let k = 0; k < 500; k++) {
    const v = 18 + rand() * 18;
    ctx.fillStyle = `rgba(${v},${v},${v + 2},0.5)`;
    ctx.fillRect(rand() * 64, rand() * 128, 1, 1);
  }
  // faint sheen just inboard of each shoulder (v ≈ 0.31 / 0.69)
  ctx.fillStyle = "rgba(120,120,132,0.10)";
  ctx.fillRect(0, 40, 64, 3);
  ctx.fillRect(0, 85, 64, 3);
  // circumferential grooves across the tread crown (constant in u → run around)
  ctx.fillStyle = "#070709";
  for (const gy of [52, 64, 76]) ctx.fillRect(0, gy, 64, 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** machined-turbine face for the aero wheel cover (radial vanes + hub), sRGB */
export function makeTurbineTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 128;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#2c2f35";
  ctx.fillRect(0, 0, 128, 128);
  ctx.translate(64, 64);
  ctx.fillStyle = "#4a4e57";
  for (let i = 0; i < 14; i++) {
    ctx.rotate((Math.PI * 2) / 14);
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(58, -7);
    ctx.lineTo(58, 7);
    ctx.closePath();
    ctx.fill();
  }
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#23262b";
  ctx.beginPath();
  ctx.arc(0, 0, 59, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#191b1f";
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
