import * as THREE from 'three';
import type { TrackDef } from '../../data/tracks';
import type { Line } from '../../sim/line';
import type { Track } from '../../sim/track';
import type { Quality } from '../stage';
import { Copies, rng } from './kit';
import { buildLand, type Land } from './land';
import type { GroundTextures } from './surface';

/** one side of the road: arrays by point of the track */
export interface Side {
  /** half width */ w: Float64Array;
  /** kerb width */ k: Float64Array;
  /** distance to the barrier */ b: Float64Array;
  /** what the verge is made of */ g: Uint8Array;
  /** 1 on the left, -1 on the right */ s: 1 | -1;
}
export interface Spot {
  x: number;
  y: number;
  z: number;
  /** turned to face the road */ ry: number;
  /** point of the track */ q: number;
}
interface Picture {
  m: THREE.Matrix4;
  picture: number;
}
const ADVERTS = 8;

/** The building site: the finished circuit, the space already taken, and the models waiting to be put up. */
export class Site {
  readonly group = new THREE.Group();
  readonly n: number;
  readonly random: () => number;
  readonly land: Land;
  /** circles nothing else may stand in: x, z, radius */ readonly used: [number, number, number][] = [];
  readonly ads: Picture[] = [];
  readonly boards: Picture[] = [];
  readonly pitLeft: boolean;
  private readonly left: Side;
  private readonly right: Side;
  private readonly models = new Map<string, Copies>();
  private readonly nearest = { i: 0, t: 0, lat: 0, s: 0 };

  constructor(
    readonly track: Track,
    readonly line: Line,
    readonly def: TrackDef,
    readonly quality: Quality,
    readonly ground: GroundTextures,
  ) {
    const t = track;
    this.n = t.n;
    this.random = rng(t.n * 7 + 3);
    this.pitLeft = (def.pit ?? -1) > 0;
    this.left = { w: t.wl, k: t.kl, b: t.bl, g: t.gl, s: 1 };
    this.right = { w: t.wr, k: t.kr, b: t.br, g: t.gr, s: -1 };
    this.land = buildLand(t, ground);
  }

  readonly at = (i: number) => this.track.at(i);
  readonly side = (left: boolean) => (left ? this.left : this.right);
  /** a point of the road surface, `lat` metres to the left of the centre */
  readonly pt = (i: number, lat: number) => {
    const t = this.track,
      q = t.at(i);
    return { x: t.x[q] + t.tz[q] * lat, y: t.height(q, 0, lat), z: t.z[q] - t.tx[q] * lat };
  };
  /** a place `off` metres behind the barrier */
  readonly spot = (i: number, left: boolean, off: number, turn = 0): Spot => {
    const t = this.track,
      o = this.side(left),
      q = t.at(i),
      p = this.pt(q, o.s * (o.b[q] + off)),
      ry = Math.atan2(-t.tz[q] * o.s, t.tx[q] * o.s) + turn;
    return { x: p.x, z: p.z, y: off > 7 ? this.land.height(p.x, p.z) : p.y, ry, q };
  };
  /** is there room for a circle of radius r, clear of the track and of everything already built */
  readonly free = (x: number, z: number, r: number) => {
    const t = this.track,
      near = this.nearest;
    t.near(x, z, -1, near);
    if (Math.abs(near.lat) < (near.lat > 0 ? t.bl : t.br)[near.i] + r) return false;
    return this.used.every(([a, c, q]) => (a - x) ** 2 + (c - z) ** 2 > (q + r) ** 2);
  };
  readonly inPit = (i: number) => this.at(i + 160) < 330;

  /** cell: models are drawn in groups of this size, metres */
  readonly put = (model: string, m: THREE.Matrix4, cell?: number) => {
    let c = this.models.get(model);
    if (!c) this.models.set(model, (c = new Copies()));
    c.add(m, cell);
  };
  advert(m: THREE.Matrix4, picture: number) {
    this.ads.push({ m, picture: Math.floor(picture) % ADVERTS });
  }
  /** a picture on the front of a sign post */
  board(post: THREE.Matrix4, picture: number) {
    this.boards.push({ m: post.clone().multiply(new THREE.Matrix4().makeTranslation(0, 2.35, 0.1)), picture });
  }
  putUpModels(find: (name: string) => { geometry: THREE.BufferGeometry; material: THREE.Material }) {
    for (const [name, copies] of this.models) {
      const { geometry, material } = find(name);
      copies.build(geometry, material, this.group, name !== 'fence_post');
    }
  }
}
