import { DS, Surf, Track, wrapA, type Near } from './track';

/** A single-seater with four independent contact patches.
 *  Body frame: vx forward, vy left; yaw positive to the left; wheels FL FR RL RR. */
export interface Controls {
  throttle: number;
  brake: number;
  steer: number;
  drs: boolean;
  up?: boolean;
  down?: boolean;
  /** parked on the grid: brakes only, no reverse */ hold?: boolean;
}
export interface Assists {
  abs: number;
  tc: number;
  steer: number;
  auto: boolean;
}
export const FULL_ASSIST: Assists = { abs: 1, tc: 1, steer: 1, auto: true };
/** What every player gets. This is an arcade racer: pedals can be floored at any time, the car only slides a little for the feel of speed */
export const ARCADE: Assists = { abs: 1, tc: 0.95, steer: 0.88, auto: true };
export const ARCADE_GRIP = 1.1;

// size and weight, SI units. A and B: centre of mass to the front and rear axle
export const MASS = 790,
  G = 9.81,
  R = 0.36,
  A = 1.71,
  B = 1.344;
/** the box other cars and walls run into, and how far ahead of the centre of mass its middle is */
export const HALF_L = 2.47,
  HALF_W = 0.98,
  MID = 0.29;
/** resistance to turning, of the car and of one wheel */
export const IZ = 980;
const IW = 1.15,
  /** height of the centre of mass */ H = 0.29,
  L = A + B;
const WX = [A, A, -B, -B],
  WY = [0.845, -0.845, 0.795, -0.795];
// air: density, drag and downforce areas with the rear wing closed and open, share of the front axle
const RHO = 1.2,
  CDA = 1.22,
  CDA_DRS = 0.96,
  CLA = 4.35,
  CLA_DRS = 3.75,
  AERO_F = 0.41;
const POWER = 735e3,
  IDLE = 4200,
  REDLINE = 12000;
/** speed reached at the limiter in each gear, m/s */
const GEAR_V = [23, 33, 44, 55.5, 67, 78.5, 90.5, 105];
const RATIO = GEAR_V.map((v) => (REDLINE * Math.PI) / 30 / (v / R));
// tyres: grip, how it fades with load, the slip where it peaks (sideways in rad, KAPPA lengthways), shape of the curve
const MU = 1.76,
  MU_R = 1.16,
  LOAD_SENS = 0.085,
  ALPHA_F = 0.118,
  ALPHA_R = 0.066,
  KAPPA = 0.105,
  MF_C = 1.42,
  MF_B = Math.tan(Math.PI / 2 / MF_C);
// brake torque and its front share; springs, dampers and how stiffly each end resists roll
const BRAKE_T = 15800,
  BIAS = 0.575,
  KS = 168e3,
  CS = 9.2e3,
  ROLL_F = 1.12,
  ROLL_R = 0.88,
  ANTI_ROLL = 2.6;
/** fast: extra resistance that grows with speed, so nobody flies across the grass at full speed */
const SURF = {
  [Surf.Road]: { mu: 1, drag: 0, fast: 0, bump: 0.0012 },
  [Surf.Kerb]: { mu: 0.95, drag: 0, fast: 0, bump: 0.009 },
  [Surf.Runoff]: { mu: 0.93, drag: 0.02, fast: 0, bump: 0.0025 },
  [Surf.Grass]: { mu: 0.64, drag: 0.09, fast: 0.2, bump: 0.013 },
  [Surf.Gravel]: { mu: 0.5, drag: 0.62, fast: 0, bump: 0.022 },
} as const;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** full lock of the front wheels, rad */
export const LOCK = 0.45;
/** sustained cornering limit measured from this model, in g */
export const cornerG = (v: number) => 1.62 + 4.35e-4 * v * v;
/** tyre slip (1 = peak) that gives share u of the peak force */
export const slipFor = (u: number) => Math.tan(Math.asin(clamp(u, 0, 0.995)) / MF_C) / MF_B;
/** engine torque share of (power / speed) across the rev range */
const torque = (rpm: number) => {
  const w = (Math.max(rpm, 3000) * Math.PI) / 30,
    t = POWER / ((Math.max(rpm, 9600) * Math.PI) / 30);
  return Math.min(t, POWER / w) * (rpm < 9600 ? 0.62 + 0.38 * clamp((rpm - 3000) / 6000, 0, 1) : 1);
};

export class Car {
  x = 0;
  z = 0;
  h = 0;
  vx = 0;
  vy = 0;
  r = 0;
  /** vertical state of the body: heave, pitch (nose up +), roll (left side up +) and rates */
  hv = 0;
  pt = 0;
  rl = 0;
  dhv = 0;
  dpt = 0;
  drl = 0;
  readonly w = new Float64Array(4);
  readonly ang = new Float64Array(4);
  readonly fz = new Float64Array(4).fill((MASS * G) / 4);
  /** combined slip of each wheel, 1 = peak grip */ readonly slip = new Float64Array(4);
  readonly kap = new Float64Array(4);
  readonly surf = new Uint8Array(4);
  readonly gy = new Float64Array(4);
  private gyRaw = new Float64Array(4);
  private lat4 = new Float64Array(4);
  steer = 0;
  gear = 1;
  rpm = IDLE;
  shift = 0;
  thr = 0;
  brk = 0;
  drs = 0;
  /** cornering rate the driver asks for, and how much the car helps to hold it */ want = 0;
  private help = 0;
  /** how fast the hands follow the request, 1/s */ quick = 40;
  ax = 0;
  ay = 0;
  near: Near = { i: 0, t: 0, lat: 0, s: 0 };
  y = 0;
  dirt = 0;
  /** 0..1 loss of drag (and some downforce) behind another car */ tow = 0;
  grip = 1;
  power = 1;
  hitV = 0;
  hitX = 0;
  hitZ = 0;
  private phase = 0;
  assist: Assists = { ...FULL_ASSIST };
  constructor(readonly track: Track) {}

  place(p: { x: number; z: number; h: number }, v = 0) {
    this.x = p.x;
    this.z = p.z;
    this.h = p.h;
    this.vx = v;
    this.want = this.vy = this.r = this.steer = this.thr = this.brk = this.ax = this.ay = this.drs = this.dirt = 0;
    this.gear = 1;
    this.shift = 0;
    while (this.gear < 8 && v > GEAR_V[this.gear - 1] * 0.9) this.gear++;
    this.hv = (-MASS * G) / (4 * KS);
    this.pt = this.rl = this.dhv = this.dpt = this.drl = 0;
    this.w.fill(v / R);
    this.slip.fill(0);
    this.track.near(p.x, p.z, -1, this.near);
    this.ground();
    this.gy.set(this.gyRaw);
    this.y = (this.gy[0] + this.gy[1] + this.gy[2] + this.gy[3]) / 4;
    const g = this.lean();
    this.pt = g.fwd;
    this.rl = g.left;
    this.dhv = g.fwd * v;
  }
  /** put the springs back on the road after the car was moved from outside */
  settle() {
    this.ground();
    this.gy.set(this.gyRaw);
    this.y = (this.gy[0] + this.gy[1] + this.gy[2] + this.gy[3]) / 4;
    const g = this.lean();
    this.pt = g.fwd;
    this.rl = g.left;
    this.dhv = g.fwd * this.vx + g.left * this.vy;
    this.hv = (-MASS * G) / (4 * KS);
    this.dpt = this.drl = 0;
  }
  /** how the road rises towards the nose and towards the left side of the car */
  private lean() {
    const t = this.track,
      i = this.near.i,
      rel = this.h - Math.atan2(t.tx[i], t.tz[i]),
      c = Math.cos(rel),
      s = Math.sin(rel),
      sl = t.slope[i] / clamp(1 - t.k[i] * this.near.lat, 0.5, 2),
      bk = t.bank[i];
    return { fwd: sl * c - bk * s, left: -sl * s - bk * c };
  }
  get speed() {
    return Math.hypot(this.vx, this.vy);
  }
  get kmh() {
    return this.speed * 3.6;
  }
  /** share of wheels beyond the white line (0..4) */
  get wheelsOff() {
    let n = 0;
    for (let i = 0; i < 4; i++) if (this.surf[i] !== Surf.Road && this.surf[i] !== Surf.Kerb) n++;
    return n;
  }

  private ground() {
    const t = this.track;
    t.near(this.x, this.z, this.near.i, this.near);
    const { i, t: f, lat } = this.near,
      hh = Math.atan2(t.mix(t.tx, i, f), t.mix(t.tz, i, f)),
      d = this.h - hh,
      c = Math.cos(d),
      s = Math.sin(d),
      k = t.k[i];
    for (let q = 0; q < 4; q++) {
      const along = WX[q] * c - WY[q] * s;
      let l = lat + WX[q] * s + WY[q] * c;
      l -= 0.5 * k * along * along;
      const g = i + f + along / DS,
        gi = Math.floor(g),
        ii = t.at(gi);
      this.lat4[q] = l;
      this.surf[q] = t.surface(ii, g - gi, l);
      this.gyRaw[q] = t.height(ii, g - gi, l);
    }
  }

  /** one 1/60 s tick, split into fine steps */
  tick(inp: Controls, dt = 1 / 60, sub = 4) {
    this.hitV = 0;
    const sp = this.speed;
    this.thr += clamp(inp.throttle - this.thr, -dt * 14, dt * 9);
    this.brk += clamp(inp.brake - this.brk, -dt * 14, dt * 11);
    this.drs += clamp((inp.drs && this.brk < 0.05 ? 1 : 0) - this.drs, -dt * 9, dt * 5);
    this.steerWheels(inp.steer, sp, dt);
    this.changeGear(inp, dt);
    const reverse = !inp.hold && inp.brake > 0.1 && inp.throttle < 0.05 && this.vx < 0.6 && sp < 9;
    this.ground();
    const h = dt / sub;
    for (let k = 0; k < sub; k++) this.step(h, reverse);
    if (this.wheelsOff > 1) this.dirt = Math.min(1, this.dirt + dt * 1.2);
    else this.dirt = Math.max(0, this.dirt - dt * (0.05 + sp * 0.006));
    this.walls();
  }

  /** Steering input asks for a cornering rate. The wheel angle is what the front tyres need for it,
   *  so the nose and the path turn together instead of the nose swinging first. */
  private steerWheels(input: number, sp: number, dt: number) {
    const free = (input * LOCK) / (1 + (sp / 17) ** 1.45),
      v = Math.max(this.vx, 1);
    let target = free,
      mu = 0;
    for (let i = 0; i < 4; i++) mu += SURF[this.surf[i] as Surf].mu / 4;
    const lim = 9.81 * cornerG(v) * mu * this.grip * 0.96,
      raw = input * Math.min(lim / v, (v * Math.tan(LOCK)) / L);
    this.want += (raw - this.want) * Math.min(1, (dt * this.quick) / (1 + (sp / 45) ** 2));
    this.help = this.assist.steer * clamp((this.vx - 6) / 9, 0, 1);
    if (this.help > 0) {
      const beta = Math.atan2(this.vy + A * this.r, v),
        u = clamp((this.want * v) / lim, -1, 1),
        slip =
          Math.sign(u) * slipFor(Math.abs(u) * 0.985) * ALPHA_F * 0.92 +
          clamp((this.want - this.r) * (0.16 / (1 + sp / 40)), -0.05, 0.05);
      target = free + (clamp(beta + clamp(slip, -ALPHA_F, ALPHA_F), -LOCK, LOCK) - free) * this.help;
    }
    const rate = 8 / (1 + sp / 70);
    this.steer += clamp(target - this.steer, -rate * dt, rate * dt);
  }
  private changeGear(inp: Controls, dt: number) {
    const auto = this.assist.auto;
    if (this.shift > 0) this.shift = Math.max(0, this.shift - dt);
    else if (this.vx > -0.5) {
      const over = this.rpm > REDLINE * 0.978 && this.gear < 8,
        low = this.gear > 1 && Math.abs(this.vx) < GEAR_V[this.gear - 2] * 0.8;
      if (auto ? over && this.thr > 0.1 && this.vx > GEAR_V[this.gear - 1] * 0.88 : inp.up && this.gear < 8) {
        this.gear++;
        this.shift = 0.045;
      } else if (auto ? low : inp.down && this.gear > 1 && Math.abs(this.vx) < GEAR_V[this.gear - 2] * 1.02) {
        this.gear--;
        this.shift = 0.03;
      }
    }
  }

  private step(dt: number, reverse: boolean) {
    const { w, fz, assist: as } = this,
      vx = this.vx,
      vy = this.vy,
      v2 = vx * vx,
      sign = Math.sign(vx) || 1;
    const q = 0.5 * RHO * v2,
      tow = this.tow,
      cda = (CDA + (CDA_DRS - CDA) * this.drs) * (1 - 0.34 * tow),
      cla = (CLA + (CLA_DRS - CLA) * this.drs) * (1 - 0.1 * tow),
      down = q * cla,
      drag = q * cda * sign;
    const tilt = this.lean(),
      climb = vx * tilt.fwd + vy * tilt.left;
    this.suspension(dt, down, climb);
    const te = this.engine(dt, reverse);
    // --- tyres
    const cs = Math.cos(this.steer),
      sn = Math.sin(this.steer),
      low = Math.min(1, Math.hypot(vx, vy) / 3);
    let Fx = 0,
      Fy = 0,
      Mz = 0;
    const grip = MU * this.grip * (1 - 0.13 * this.dirt),
      lock = clamp((w[2] - w[3]) * 60, -380, 380);
    for (let i = 0; i < 4; i++) {
      const front = i < 2,
        s = SURF[this.surf[i] as Surf],
        ux = vx - this.r * WY[i],
        uy = vy + this.r * WX[i];
      const lx = front ? ux * cs + uy * sn : ux,
        ly = front ? -ux * sn + uy * cs : uy,
        den = Math.max(Math.abs(lx), 2.6),
        load = fz[i];
      const mu = grip * (front ? 1 : MU_R) * s.mu * (1 - LOAD_SENS * (load / 3400 - 1)),
        kr = (w[i] * R - lx) / den,
        ar = -ly / den,
        kn = kr / KAPPA,
        an = ar / (front ? ALPHA_F : ALPHA_R),
        rho = Math.hypot(kn, an);
      const curve = rho < 1e-4 ? MF_C * MF_B : Math.sin(MF_C * Math.atan(MF_B * rho)) / rho,
        f = mu * load * curve;
      let fx = f * kn,
        fy = f * an;
      // rolling and sinking resistance
      const res =
        load * (0.012 + s.drag * clamp(Math.abs(lx) / 14, 0.3, 1) + s.fast * (lx / 60) ** 2) * clamp(lx / 1.5, -1, 1); // deep gravel stops a fast car, a slow one can still crawl out
      let brakeT = ((reverse ? 0 : this.brk) * BRAKE_T * (front ? BIAS : 1 - BIAS)) / 2; // brake and traction help: ask only for the grip that cornering leaves over
      const la = Math.abs(an),
        room = mu * load * R * Math.sqrt(1 - (la > 1 ? 0.95 : Math.sin(MF_C * Math.atan(MF_B * la)) * 0.95) ** 2);
      if (as.abs > 0) {
        const m = Math.min(brakeT, room * 0.96) * clamp(1.9 + kr * 8, 0, 1);
        brakeT += (m - brakeT) * as.abs;
      }
      let drive = front ? 0 : te / 2 + (i === 2 ? -lock : lock);
      if (!front && drive > 0 && as.tc > 0) {
        const m = Math.min(drive, room * 0.94) * clamp(1.9 - kr * 8, 0, 1);
        drive += (m - drive) * as.tc;
      }
      // implicit wheel spin: the tyre reacts to the speed it is about to have
      const slope = (((mu * load * curve) / KAPPA) * R) / den;
      let nw = w[i] + (dt * (drive - fx * R)) / (IW + dt * R * slope);
      const b = (dt * brakeT) / (IW + dt * R * slope);
      nw = Math.abs(nw) <= b ? 0 : nw - Math.sign(nw) * b;
      const kr2 = (nw * R - lx) / den;
      fx = clamp(fx + ((mu * load * curve) / KAPPA) * (kr2 - kr), -mu * load, mu * load);
      w[i] = nw;
      this.ang[i] += nw * dt;
      this.slip[i] = rho * low;
      this.kap[i] = kr;
      fx -= res;
      fy *= 0.25 + 0.75 * low;
      const bx = front ? fx * cs - fy * sn : fx,
        by = front ? fx * sn + fy * cs : fy;
      Fx += bx;
      Fy += by;
      Mz += WX[i] * by - WY[i] * bx;
    }
    // stability control: takes out rotation nobody asked for, never adds any
    if (this.help > 0) {
      const lo = Math.min(0, this.want) - 0.04,
        hi = Math.max(0, this.want) + 0.04,
        beta = Math.atan2(vy, Math.max(vx, 1)),
        off = beta - clamp(beta, -0.03, 0.03);
      Mz += this.help * IZ * (clamp((clamp(this.r, lo, hi) - this.r) * 9, -9, 9) + clamp(off * 60, -6, 6));
    }
    Mz -= IZ * this.r * (0.35 + Math.abs(vx) * 0.022); // floor and wings resist yaw at speed
    // --- plane motion, gravity along the slope and the crossfall
    const t = this.track,
      i = this.near.i,
      rel = this.h - Math.atan2(t.tx[i], t.tz[i]),
      sl = t.slope[i],
      bk = t.bank[i];
    const gx = -G * (sl * Math.cos(rel) - bk * Math.sin(rel)),
      gy = -G * (-sl * Math.sin(rel) - bk * Math.cos(rel));
    const ax = (Fx - drag) / MASS + gx,
      ay = (Fy - 0.6 * vy * Math.abs(vy) * 2.4) / MASS + gy;
    this.ax += ((Fx - drag) / MASS - this.ax) * Math.min(1, dt * 40);
    this.ay += (Fy / MASS - this.ay) * Math.min(1, dt * 40);
    this.vx += (ax + this.r * vy) * dt;
    this.vy += (ay - this.r * vx) * dt;
    this.r += (Mz / IZ) * dt;
    if (this.thr < 0.02 && this.brk > 0.3 && !reverse && Math.abs(this.vx) < 0.25) {
      this.vx *= 0.8;
      this.vy *= 0.8;
      this.r *= 0.8;
    }
    if (this.thr < 0.02 && this.brk < 0.02 && Math.hypot(this.vx, this.vy) < 0.4) {
      this.vx *= 0.97;
      this.vy *= 0.9;
      this.r *= 0.9;
    }
    this.h = wrapA(this.h + this.r * dt);
    const s = Math.sin(this.h),
      c = Math.cos(this.h);
    this.x += (s * this.vx + c * this.vy) * dt;
    this.z += (c * this.vx - s * this.vy) * dt;
    const g = (this.gy[0] + this.gy[1] + this.gy[2] + this.gy[3]) / 4,
      y1 = this.y + climb * dt,
      ny = y1 + (g - y1) * Math.min(1, dt * 25),
      d = ny - this.y;
    this.hv -= d;
    this.y = ny; // the reference plane follows the road, the body lags on its springs
  }
  /** The body on its springs: the load on each wheel comes out of the same motion you see.
   *  The hill itself (`climb`, m/s) is followed exactly, only bumps and kerbs are softened. */
  private suspension(dt: number, down: number, climb: number) {
    const { fz, vx } = this;
    let F = 0,
      Mp = 0,
      Mr = 0;
    this.phase += Math.abs(vx) * dt;
    const rough = Math.min(1, Math.abs(vx) / 18);
    for (let i = 0; i < 4; i++) {
      const s = SURF[this.surf[i] as Surf],
        p = this.phase + (i > 1 ? -L : 0) + i * 7.3,
        amp = s.bump,
        noise =
          amp *
          rough *
          (Math.sin(p * 1.9 + (i & 1) * 2.1) * 0.6 +
            Math.sin(p * 4.7 + i) * 0.4 +
            (this.surf[i] === Surf.Kerb ? Math.sin(p * 5.5) * 0.9 : 0));
      const g = (this.gyRaw[i] += climb * dt),
        gap = g - this.gy[i],
        soft = 1.6 + Math.abs(gap) * 10,
        dg = climb + clamp(gap / dt - climb, -soft, soft);
      this.gy[i] += dg * dt;
      const by = this.y + this.hv + WX[i] * this.pt + WY[i] * this.rl,
        vb = this.dhv + WX[i] * this.dpt + WY[i] * this.drl,
        k = KS * (i < 2 ? ROLL_F : ROLL_R);
      const f = clamp(k * (this.gy[i] + noise - by - WY[i] * this.rl * (ANTI_ROLL - 1)) + CS * (dg - vb), 0, 26000);
      fz[i] = f;
      F += f;
      Mp += f * WX[i];
      Mr += f * WY[i];
    }
    this.dhv += ((F - down) / MASS - G) * dt;
    this.dpt += ((Mp - down * (AERO_F * A - (1 - AERO_F) * B) + MASS * this.ax * H) / 950) * dt;
    this.drl += ((Mr + MASS * this.ay * H) / 210) * dt;
    this.hv += this.dhv * dt;
    this.pt += this.dpt * dt;
    this.rl += this.drl * dt;
  }
  /** torque that reaches the rear axle */
  private engine(dt: number, reverse: boolean): number {
    const { w, vx } = this;
    const wr = (w[2] + w[3]) / 2,
      ratio = RATIO[this.gear - 1];
    this.rpm += (clamp((Math.abs(wr) * ratio * 30) / Math.PI, IDLE, REDLINE * 1.02) - this.rpm) * Math.min(1, dt * 60);
    let te = 0;
    const cut = this.shift > 0 ? 0 : 1;
    if (reverse) te = -1500 * clamp(1 + vx / 7, 0, 1);
    else if (this.rpm < REDLINE * 1.005) te = torque(this.rpm) * ratio * this.thr * cut * this.power;
    if (!reverse && this.thr < 0.05 && vx > 4) te -= 330 + vx * 7; // engine and energy recovery braking
    return te;
  }
  worldV() {
    const s = Math.sin(this.h),
      c = Math.cos(this.h);
    return { x: s * this.vx + c * this.vy, z: c * this.vx - s * this.vy };
  }
  /** push at a world point: velocity change follows from mass and leverage */
  impulse(px: number, pz: number, jx: number, jz: number) {
    const s = Math.sin(this.h),
      c = Math.cos(this.h),
      rx = px - this.x,
      rz = pz - this.z;
    this.vx += (jx * s + jz * c) / MASS;
    this.vy += (jx * c - jz * s) / MASS;
    this.r += (rz * jx - rx * jz) / IZ;
  }
  private walls() {
    const t = this.track,
      n = this.near;
    if (Math.abs(n.lat) < Math.min(t.bl[n.i], t.br[n.i]) - 3.2) return;
    const s = Math.sin(this.h),
      c = Math.cos(this.h);
    for (let k = 0; k < 4; k++) {
      const f = MID + (k < 2 ? HALF_L : -HALF_L),
        l = k & 1 ? -HALF_W : HALF_W,
        px = this.x + s * f + c * l,
        pz = this.z + c * f - s * l,
        q = t.near(px, pz, n.i, NB),
        left = q.lat > 0,
        lim = t.mix(left ? t.bl : t.br, q.i, q.t) - 0.25,
        over = Math.abs(q.lat) - lim;
      if (over <= 0) continue;
      const j = t.at(q.i + 1),
        b = left ? t.bl : t.br,
        m = (b[j] - b[q.i]) / DS,
        tx = t.tx[q.i],
        tz = t.tz[q.i],
        sg = left ? 1 : -1;
      let nx = -(tz * sg) + tx * m,
        nz = tx * sg + tz * m;
      const ln = Math.hypot(nx, nz);
      nx /= ln;
      nz /= ln;
      this.x += nx * over;
      this.z += nz * over;
      const v = this.worldV(),
        rx = px - this.x,
        rz = pz - this.z,
        cx = v.x + this.r * rz,
        cz = v.z - this.r * rx,
        vn = cx * nx + cz * nz;
      if (vn >= 0) continue;
      const rn = rz * nx - rx * nz,
        jn = -(1.12 * vn) / (1 / MASS + (rn * rn) / IZ),
        ux = -nz,
        uz = nx,
        vt = cx * ux + cz * uz,
        rt = rz * ux - rx * uz,
        jt = clamp(-vt / (1 / MASS + (rt * rt) / IZ), -0.22 * jn, 0.22 * jn);
      this.impulse(px, pz, nx * jn + ux * jt, nz * jn + uz * jt);
      // rubbing along the wall costs speed, and the bodywork swallows most of the twist
      const u = this.worldV(),
        along = u.x * ux + u.z * uz,
        rub = clamp(-along, vn * 0.2, -vn * 0.2),
        sh = Math.sin(this.h),
        ch = Math.cos(this.h),
        wx = u.x + ux * rub,
        wz = u.z + uz * rub;
      this.vx = wx * sh + wz * ch;
      this.vy = wx * ch - wz * sh;
      this.r = clamp(this.r, -3.5, 3.5);
      if (-vn > this.hitV) {
        this.hitV = -vn;
        this.hitX = px;
        this.hitZ = pz;
      }
    }
  }
}
const NB: Near = { i: 0, t: 0, lat: 0, s: 0 };
