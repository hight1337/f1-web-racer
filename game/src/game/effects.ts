import type { Car } from '../sim/car';
import { Surf } from '../sim/track';
import type { Fx } from '../view/fx';

/** wheel contact points in car space, forward and left: FL FR RL RR */
const WHEELS = [
  [1.71, 0.845],
  [1.71, -0.845],
  [-1.344, 0.795],
  [-1.344, -0.795],
] as const;
const VISIBLE = 130;

/** rubber, smoke, dust and sparks one car leaves behind during a tick */
export function carEffects(fx: Fx, car: Car, id: number, distance: number) {
  if (distance > VISIBLE) return;
  const v = car.worldV(),
    s = Math.sin(car.h),
    k = Math.cos(car.h),
    speed = car.speed;
  for (let i = 0; i < 4; i++) {
    const [f, l] = WHEELS[i],
      x = car.x + s * f + k * l,
      z = car.z + k * f - s * l,
      y = car.gy[i],
      paved = car.surf[i] <= Surf.Runoff,
      sliding = Math.max(0, Math.min(0.62, (car.slip[i] - 1.15) * 0.5)) * Math.min(1, car.fz[i] / 2500),
      rubber = paved && speed > 4 ? sliding : 0;
    fx.mark(id * 4 + i, x, y + 0.012, z, car.h, i < 2 ? 0.14 : 0.18, rubber);
    if (rubber > 0.12 && Math.random() < rubber * 1.1) fx.smoke(x, y, z, v.x, v.z, Math.min(1.2, rubber * 2));
    if (!paved && speed > 5 && Math.random() < Math.min(0.8, speed / 45))
      fx.dust(x, y, z, v.x, v.z, Math.min(1, speed / 28), car.surf[i] === Surf.Grass);
  }
  // the floor scrapes the road at high speed
  if (speed > 66 && car.hv < -0.028 && Math.random() < 0.025 + (car.surf[0] === Surf.Kerb ? 0.3 : 0))
    fx.sparks(car.x - s * 0.6, car.y + 0.02, car.z - k * 0.6, v.x, v.z, 3, 1.6);
}
