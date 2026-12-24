import * as THREE from 'three';

const W = 512,
  H = 96,
  at = new THREE.Vector3();

/** a friend's name floating above the car; it fades out with distance */
export function nameTag(name: string): THREE.Sprite {
  const canvas = document.createElement('canvas'),
    x = canvas.getContext('2d')!;
  canvas.width = W;
  canvas.height = H;
  x.font = "700 58px 'Sofia Sans Condensed Variable', sans-serif";
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineWidth = 9;
  x.strokeStyle = 'rgba(0,0,0,.65)';
  x.strokeText(name, W / 2, 50);
  x.fillStyle = '#fff';
  x.fillText(name, W / 2, 50);
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
      fog: false,
      sizeAttenuation: false,
    }),
  );
  s.scale.set(0.2, 0.0375, 1);
  s.position.y = 1.75;
  s.renderOrder = 5;
  s.onBeforeRender = (_r, _s, camera) => {
    const d = s.getWorldPosition(at).distanceTo(camera.position);
    s.material.opacity = Math.max(0, Math.min(1, (150 - d) / 40));
  };
  return s;
}
export function disposeTag(s: THREE.Sprite) {
  s.material.map?.dispose();
  s.material.dispose();
}
