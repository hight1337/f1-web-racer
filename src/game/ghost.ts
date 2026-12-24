import type { Entry } from '../sim/race';
import type { Near, Track } from '../sim/track';

export interface GhostLap {
  time: number;
  /** lap time ms, x cm, z cm, heading mrad, distance dm; ten times a second */ d: number[];
}
const W = 5,
  GAP = 0.1;
/** Records my laps and plays the best one back as a see-through car. */
export class Ghost {
  lap: GhostLap | null;
  private rec: number[] = [];
  private n = -1;
  private next = 0;
  private near: Near = { i: 0, t: 0, lat: 0, s: 0 };
  private hint = -1;
  readonly pose = { x: 0, y: 0, z: 0, h: 0 };
  constructor(
    private track: Track,
    saved: Partial<GhostLap> | null,
    private keep: (g: GhostLap) => void,
  ) {
    this.lap = saved?.time && saved.d?.length && saved.d.length % W === 0 ? (saved as GhostLap) : null;
  }
  /** call after every tick; `time` is the race clock */
  record(e: Entry, time: number) {
    if (e.lap !== this.n) {
      if (this.n >= 0 && e.last === e.best && e.last < (this.lap?.time ?? Infinity) && this.rec.length > W * 100) {
        this.lap = { time: e.last, d: this.rec };
        this.keep(this.lap);
      }
      this.n = e.lap;
      this.rec = [];
      this.next = 0;
      this.hint = -1;
    }
    if (e.lap < 0 || e.done) return;
    const t = time - e.lapStart;
    if (t < this.next) return;
    this.next = (Math.floor(t / GAP) + 1) * GAP;
    const c = e.car;
    this.rec.push(
      Math.round(t * 1000),
      Math.round(c.x * 100),
      Math.round(c.z * 100),
      Math.round(c.h * 1000),
      Math.round(c.near.s * 10),
    );
  }
  /** where the ghost is at this lap time, or null when it is not on track */
  at(t: number) {
    const d = this.lap?.d;
    if (!d || t < 0) return null;
    const n = d.length / W;
    let k = Math.min(n - 2, Math.max(0, Math.floor(t / GAP)));
    while (k > 0 && d[k * W] > t * 1000) k--;
    while (k < n - 2 && d[(k + 1) * W] <= t * 1000) k++;
    const a = k * W,
      b = a + W,
      f = (t * 1000 - d[a]) / Math.max(1, d[b] - d[a]);
    if (f > 1.5) return null;
    const p = this.pose;
    p.x = (d[a + 1] + (d[b + 1] - d[a + 1]) * f) / 100;
    p.z = (d[a + 2] + (d[b + 2] - d[a + 2]) * f) / 100;
    const dh = (d[b + 3] - d[a + 3]) / 1000;
    p.h = d[a + 3] / 1000 + (dh - 2 * Math.PI * Math.round(dh / (2 * Math.PI))) * f;
    this.track.near(p.x, p.z, this.hint, this.near);
    this.hint = this.near.i;
    p.y = this.track.height(this.near.i, this.near.t, this.near.lat);
    return p;
  }
  /** seconds behind (+) or ahead of (-) the ghost at this place on the lap */
  delta(s: number, t: number): number | null {
    const d = this.lap?.d;
    if (!d || t < 1) return null;
    let lo = 0,
      hi = d.length / W - 1;
    const v = s * 10;
    if (v < d[4] || v > d[hi * W + 4]) return null;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (d[m * W + 4] <= v) lo = m;
      else hi = m;
    }
    const a = lo * W,
      b = hi * W,
      f = (v - d[a + 4]) / Math.max(1, d[b + 4] - d[a + 4]);
    return t - (d[a] + (d[b] - d[a]) * f) / 1000;
  }
}
