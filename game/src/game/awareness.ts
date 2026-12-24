import type { Entry, Race } from '../sim/race';

/** facing against the direction of the lap while moving */
export function wrongWay(me: Entry, race: Race) {
  const c = me.car,
    t = race.track,
    road = Math.atan2(t.tx[c.near.i], t.tz[c.near.i]);
  return c.speed > 5 && c.vx > 0 && Math.cos(c.h - road) < -0.2;
}
/** cars next to me that the camera does not show */
export function alongside(me: Entry, race: Race) {
  const length = race.track.length,
    r = { left: false, right: false };
  for (const e of race.entries) {
    if (e === me || e.ghost > 0) continue;
    let ahead = e.prog - me.prog;
    ahead -= length * Math.round(ahead / length);
    const across = e.car.near.lat - me.car.near.lat;
    if (ahead < -7.5 || ahead > 2.5 || Math.abs(across) < 1.2 || Math.abs(across) > 4.6) continue;
    if (across > 0) r.left = true;
    else r.right = true;
  }
  return r;
}
