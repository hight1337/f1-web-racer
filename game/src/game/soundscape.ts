import type { Vector3 } from 'three';
import type { Entry } from '../sim/race';
import { Surf } from '../sim/track';
import type { Sound } from './audio';

const HEARD = 4,
  SOUND_SPEED = 340;

/** turns the state of the cars into what the player hears from the camera */
export function mixSound(sound: Sound, me: Entry, entries: Entry[], ear: Vector3, yaw: number, onboard: boolean) {
  const c = me.car;
  let slide = 0,
    kerb = 0,
    dirt = 0;
  for (let i = 0; i < 4; i++) {
    const s = c.surf[i];
    if (s <= Surf.Runoff) slide = Math.max(slide, (c.slip[i] - 1.15) * Math.min(1, c.speed / 12));
    if (s === Surf.Kerb) kerb += 0.4;
    if (s >= Surf.Grass) dirt += 0.25;
  }
  sound.player({
    rpm: c.rpm,
    thr: c.thr,
    gear: c.gear,
    speed: c.speed,
    slip: Math.min(1, slide),
    kerb: Math.min(1, kerb) * Math.min(1, c.speed / 20),
    dirt: dirt * Math.min(1, c.speed / 25),
    cockpit: onboard,
  });
  const mine = c.worldV();
  sound.rivals(
    entries
      .filter((e) => e !== me)
      .map((e) => {
        const x = e.car.x - ear.x,
          z = e.car.z - ear.z,
          d = Math.hypot(x, z) || 1,
          v = e.car.worldV(),
          leaving = ((v.x - mine.x) * x + (v.z - mine.z) * z) / d;
        return {
          rpm: e.car.rpm,
          gear: e.car.gear,
          thr: e.car.thr,
          d,
          pan: (x * -Math.cos(yaw) + z * Math.sin(yaw)) / d,
          dop: SOUND_SPEED / (SOUND_SPEED + leaving),
        };
      })
      .sort((a, b) => a.d - b.d)
      .slice(0, HEARD),
  );
}
