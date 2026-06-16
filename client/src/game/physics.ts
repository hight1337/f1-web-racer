import { RUNOFF, Track, type Surface } from "./track";
import { clamp } from "./utils";

export interface CarInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1
}

// --- handling tune ---------------------------------------------------------
/** reference top speed for audio/camera scaling, m/s (~330 km/h) */
export const TOP_SPEED = 92;
// engine: acceleration is power-limited (a = P/(m*v)) like a real ~1000 hp /
// ~800 kg car, and traction-limited off the line
const POWER_ACCEL = 820; // usable power per mass, W/kg
const TRACTION_BASE = 11.5; // rear-tire launch limit, m/s^2 (~1.2g)
const TRACTION_DOWNFORCE = 0.45; // share of aero grip usable for traction
// braking is grip-limited: the tires' budget (mechanical + downforce) sets
// the stopping power (~4.5g from 320 km/h). Braking costs some cornering
// grip, but only a soft arcade share — keyboard brakes are all-or-nothing,
// so a strict friction circle would make every stop an understeer festival
const BRAKE_TURN_TRADEOFF = 0.3; // full brake keeps 70% of turning grip
const REVERSE_SPEED = 14;
const REVERSE_ACCEL = 9;
// --- standing-start launch boost -------------------------------------------
// A skill reward layered on the off-the-line traction limit (see launch.ts for
// the rev-match mechanic that sets the quality). Deliberately small: it only
// touches launch traction, decays away over a couple of seconds and is gone
// well before racing speed — a slight edge off the grid, never a free pass.
const LAUNCH_WINDOW = 2.0; // s the boost decays across
const LAUNCH_BOOST = 0.15; // peak extra launch traction at a perfect rev (+15%)
const LAUNCH_SPIN_PENALTY = 0.12; // peak traction lost to wheelspin on over-rev
const LAUNCH_SPEED_CAP = 28; // m/s (~100 km/h) — above this the launch is over
const WHEELBASE = 3.1;
const MAX_STEER = 0.45; // rad, low speed
const STEER_FALLOFF = 24; // m/s; higher = livelier steering at speed
const ENGINE_BRAKE = 2.2; // m/s^2 off-throttle decel — natural corner-entry control
// grip model: mechanical grip + aero downforce that grows with speed, like a
// real F1 car — slow corners demand braking, fast sweepers go nearly flat
// (exported for the racing-line assist, which predicts corner speeds)
// calibrated against real F1 lateral performance: ~1.9g mechanical,
// ~3.5g at 150 km/h, capped near 5g at speed — F1s turn on rails
export const GRIP_BASE = 18.5; // mechanical grip, m/s^2 (~1.9g)
export const DOWNFORCE = 0.009; // aero grip gain per (m/s)^2
export const DOWNFORCE_MAX = 30; // aero grip cap, m/s^2
const SLIDE_DRAG = 0.4; // speed scrub per m/s of lateral sliding, 1/s
const GRIP = 9.0; // lateral slip damping on tarmac, 1/s
const GRIP_RUNOFF = 6.0; // paved runoff: dusty, a bit less grip
const GRIP_KERB = 7.6; // kerb: a bit less than tarmac, more than runoff
// --- feel modifiers (layered on the stable kinematic model) ----------------
// Friction circle: power also trims cornering grip (mild understeer-on-power),
// on top of the existing brake trade-off. Kept small so it never snaps.
const THROTTLE_TURN_TRADEOFF = 0.2;
// Cornering-grip surface multipliers (kerb/runoff have less grip than tarmac).
const KERB_GRIP_FACTOR = 0.9;
const RUNOFF_GRIP_FACTOR = 0.78;
// Weight-transfer feel as a small, grip-capped yaw bias: braking rotates the
// car in a touch (trail-brake), power pushes the nose wide a touch (stability).
const TRAIL_ROTATE = 0.1;
const POWER_PUSH = 0.1;
// Small lateral unsettle while straddling a kerb, m/s^2.
const KERB_KICK = 1.2;
// Floor on the friction-circle factor so cornering grip never collapses.
const LAT_GRIP_FLOOR = 0.35;
const DRAG = 0.00105; // quadratic aero drag — sets top speed ~324 km/h
const ROLL = 0.5; // rolling resistance, m/s^2
const RUNOFF_DRAG = 0.9; // extra decel on the runoff, m/s^2
const RUNOFF_POWER = 0.8; // throttle effectiveness on the runoff
// Off-track verges are NOT meant to be driven: grass is slick and draggy,
// gravel digs in and hauls the car down fast. Both bleed speed, cut cornering
// grip and starve the throttle, so running wide costs real lap time.
const GRIP_GRASS = 4.5; // slippery — the car slides on the lateral axis
const GRASS_GRIP_FACTOR = 0.5; // cornering grip on grass
const GRASS_POWER = 0.55; // wheels spin/bog — little drive, but can claw out
const GRASS_DRAG = 7.0; // extra decel on grass, m/s^2
const GRIP_GRAVEL = 6.5; // stones bite the tyre laterally...
const GRAVEL_GRIP_FACTOR = 0.45; // ...but cornering is still gone
const GRAVEL_POWER = 0.4; // little drive — you bog down, but not pinned
const GRAVEL_DRAG = 13.0; // heavy scrub: a gravel trap kills momentum
// surface scrub (gravel/grass) ramps in from zero below this speed so a car
// that has stopped off-track can still crawl back out under power. Above it the
// full constant decel applies, so a gravel trap still kills momentum on entry.
// Kept generous so a dead-stopped car builds a real escape speed (not a 4 km/h
// crawl) without touching the full-bite penalty for running wide at racing pace.
const SURFACE_DRAG_KNEE = 12.0; // m/s
const WALL_RESTITUTION = 0.05; // barriers absorb the hit — no pinball bounce
const WALL_GRIND = 6.5; // m/s^2 lost while scraping along the barrier
// gravity along the road gradient: climbing bleeds speed, descending builds
// it, and braking downhill needs more room. Real g — the slopes are graded
// modestly per track (see Track.buildElevation), so this stays a feel layer,
// never a wall the car can't climb.
const GRAVITY = 9.81;
// half-extents of the upscaled car visuals (see carMesh CAR_VISUAL_SCALE);
// the wall clearance projects these onto the wall normal so neither the
// nose nor a flank ever clips through the barrier mesh
const CAR_HALF_W = 1.25;
const CAR_HALF_L = 3.1;

/** per-surface handling: lateral slip damping, cornering-grip share, throttle
 *  effectiveness, and extra longitudinal decel (drag) */
const SURFACE: Record<
  Surface,
  { grip: number; cornerFactor: number; power: number; drag: number }
> = {
  tarmac: { grip: GRIP, cornerFactor: 1, power: 1, drag: 0 },
  kerb: { grip: GRIP_KERB, cornerFactor: KERB_GRIP_FACTOR, power: 1, drag: 0 },
  runoff: {
    grip: GRIP_RUNOFF,
    cornerFactor: RUNOFF_GRIP_FACTOR,
    power: RUNOFF_POWER,
    drag: RUNOFF_DRAG,
  },
  grass: {
    grip: GRIP_GRASS,
    cornerFactor: GRASS_GRIP_FACTOR,
    power: GRASS_POWER,
    drag: GRASS_DRAG,
  },
  gravel: {
    grip: GRIP_GRAVEL,
    cornerFactor: GRAVEL_GRIP_FACTOR,
    power: GRAVEL_POWER,
    drag: GRAVEL_DRAG,
  },
};

/**
 * Arcade car simulation. The chassis stays a 2D (x,z) model — velocity is
 * decomposed into a forward and a lateral component relative to the heading,
 * grip modelled as exponential damping of the lateral component — but the road
 * has height: the car reads its ground Y and heading-aligned slope from the
 * track each step, so gravity acts along gradients and the visual rides/pitches
 * on the surface.
 */
export class CarSim {
  x = 0;
  z = 0;
  heading = 0;
  /** forward velocity, m/s (negative = reversing) */
  vF = 0;
  /** lateral velocity, m/s, along the car's left axis */
  vL = 0;
  /** smoothed steering for visuals, -1..1 */
  steerVis = 0;

  trackIdx = 0;
  lateral = 0;
  progress = 0;
  /** road height under the car (world Y), for visuals/camera */
  groundY = 0;
  /** slope in the car's heading direction (rise/run), for the visual pitch */
  slopeAlongHeading = 0;
  onRunoff = false;
  onKerb = false;
  /** non-drivable verge (gravel or grass) — true when off the paved surface */
  offTrack = false;
  /** current surface under the car, for physics + surface-tinted effects */
  surface: Surface = "tarmac";
  /** impact speed of a wall hit this step (0 = none), for audio/fx */
  wallHit = 0;
  /** true while an over-rev launch is spinning the tyres, for smoke fx */
  launchSpin = false;
  /** seconds left in the launch-boost window (0 = inactive) */
  private launchTimer = 0;
  /** traction multiplier for the launch window (>1 boost, <1 penalty) */
  private launchMul = 1;

  constructor(private track: Track) {}

  /**
   * Arm the standing-start launch boost from a rev-match quality in [-1, 1]
   * (see launch.ts). Positive rewards a green-band launch; negative is the
   * over-rev wheelspin penalty; zero is neutral (no change vs. a plain start).
   */
  triggerLaunch(quality: number) {
    this.launchMul =
      quality >= 0
        ? 1 + quality * LAUNCH_BOOST
        : 1 + quality * LAUNCH_SPIN_PENALTY;
    this.launchTimer = LAUNCH_WINDOW;
    this.launchSpin = quality < 0;
  }

  setPose(x: number, z: number, heading: number) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.vF = 0;
    this.vL = 0;
    const near = this.track.nearest(x, z, this.trackIdx);
    this.trackIdx = near.idx;
    this.lateral = near.lateral;
    this.progress = near.progress;
    this.groundY = this.track.groundUnder(near);
    const sn = this.track.samples[near.idx];
    this.slopeAlongHeading =
      this.track.slopeUnder(near) *
      (Math.sin(heading) * sn.tx + Math.cos(heading) * sn.tz);
  }

  get speedKmh(): number {
    return Math.abs(this.vF) * 3.6;
  }

  /**
   * World-space velocity. Written into a reusable scratch object (not a fresh
   * literal) because this is called several times per physics step at 60 Hz —
   * the result must be consumed before the next velWorld() call, which every
   * caller does.
   */
  private _vw = { x: 0, z: 0 };
  velWorld(): { x: number; z: number } {
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    // left axis = forward rotated +90deg around Y
    const lx = fz;
    const lz = -fx;
    this._vw.x = fx * this.vF + lx * this.vL;
    this._vw.z = fz * this.vF + lz * this.vL;
    return this._vw;
  }

  /** positional separation only (car-to-car contact) */
  nudge(px: number, pz: number) {
    this.x += px;
    this.z += pz;
  }

  /** world-space velocity change, e.g. contact impulse */
  applyImpulse(ix: number, iz: number) {
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    this.vF += ix * fx + iz * fz;
    this.vL += ix * fz + iz * -fx;
  }

  step(dt: number, input: CarInput) {
    this.wallHit = 0;
    if (this.launchTimer > 0) {
      this.launchTimer = Math.max(0, this.launchTimer - dt);
      if (this.launchTimer === 0) this.launchSpin = false;
    }
    // surface was resolved at the end of the previous step (1/60s stale)
    const sp = SURFACE[this.surface];
    const surfThrottle = sp.power;
    const grip = sp.grip;
    const surfGrip = sp.cornerFactor;

    // aero downforce term, shared by traction, braking and cornering grip
    const aero = Math.min(DOWNFORCE * this.vF * this.vF, DOWNFORCE_MAX);
    // total tire grip available this instant
    const gripBudget = GRIP_BASE + aero;
    let brakeFrac = 0;

    // longitudinal — throttle while reversing brakes hard first, so
    // reverse -> forward feels instant instead of waiting for the car to coast
    if (input.throttle > 0) {
      if (this.vF < -0.3) {
        this.vF = Math.min(0, this.vF + gripBudget * input.throttle * dt);
      } else {
        // traction-limited off the line, power-limited once rolling
        const traction = TRACTION_BASE + aero * TRACTION_DOWNFORCE;
        let a = Math.min(POWER_ACCEL / Math.max(this.vF, 8), traction);
        // standing-start launch boost: trims with the window and only off the
        // line, so it shapes the launch and never the rest of the lap
        if (this.launchTimer > 0 && this.vF < LAUNCH_SPEED_CAP) {
          a *= 1 + (this.launchMul - 1) * (this.launchTimer / LAUNCH_WINDOW);
        }
        this.vF += a * surfThrottle * input.throttle * dt;
      }
    }
    if (input.brake > 0) {
      if (this.vF > 0.4) {
        brakeFrac = input.brake;
        this.vF = Math.max(0, this.vF - gripBudget * input.brake * dt);
      } else {
        // reverse gear
        this.vF = Math.max(-REVERSE_SPEED, this.vF - REVERSE_ACCEL * input.brake * dt);
      }
    }
    const drag = DRAG * this.vF * Math.abs(this.vF) + Math.sign(this.vF) * ROLL;
    this.vF -= drag * dt;
    // engine braking: lifting off slows the car noticeably, so casual
    // drivers can manage corner entry without always stabbing the brakes
    if (input.throttle === 0 && Math.abs(this.vF) > 1) {
      this.vF -= Math.sign(this.vF) * ENGINE_BRAKE * dt;
    }
    if (sp.drag > 0) {
      // ramp the scrub in from a standstill: at full decel it would exceed the
      // drive force the surface allows (gravel ~2.9 m/s^2, grass ~5.2), pinning
      // a stopped car off-track forever. Scaling toward zero near v=0 leaves a
      // low but non-zero crawl-out speed while keeping the full bite at pace.
      const scrub = sp.drag * Math.min(1, Math.abs(this.vF) / SURFACE_DRAG_KNEE);
      this.vF -= Math.sign(this.vF) * scrub * dt;
    }
    // gravity along the slope (stale trackIdx, like the surface — 1/60s, so
    // imperceptible). slopeAlongHeading is +ve when the nose points uphill, so
    // this bleeds speed climbing and adds it descending.
    this.vF -= GRAVITY * this.slopeAlongHeading * dt;
    if (Math.abs(this.vF) < 0.05 && input.throttle === 0) this.vF = 0;

    // steering: kinematic bicycle, limited by the tires' grip budget
    const steerAngle =
      (input.steer * MAX_STEER) / (1 + Math.abs(this.vF) / STEER_FALLOFF);
    // weight-transfer feel: trail-braking rotates the car in slightly, power
    // pushes the nose wide slightly. A small bias on the demanded yaw — still
    // clamped by grip below, so it can never spin the car.
    const rotate = 1 + TRAIL_ROTATE * brakeFrac - POWER_PUSH * input.throttle;
    const wanted = (this.vF / WHEELBASE) * Math.tan(steerAngle) * rotate;
    // friction circle: braking and power both spend grip that's then
    // unavailable to corner; kerb/runoff cut grip too. Floored so it never
    // collapses into an unrecoverable slide.
    const latFactor = Math.max(
      LAT_GRIP_FLOOR,
      1 - BRAKE_TURN_TRADEOFF * brakeFrac - THROTTLE_TURN_TRADEOFF * input.throttle,
    );
    const aLatMax = gripBudget * surfGrip * latFactor;
    const yawCap = aLatMax / Math.max(Math.abs(this.vF), 6);
    const yawRate = clamp(wanted, -yawCap, yawCap);
    this.heading += yawRate * dt;

    // past the limit the front washes out: the car turns less than asked
    // (the cap above) AND slides outward — carry too much speed into a
    // corner and you go to the wall instead of magically slowing down
    const excess = Math.abs(wanted) - yawCap;
    const slideFactor = excess > 0 ? 1 + Math.min(excess / yawCap, 1.8) * 0.85 : 1;
    this.vL += -yawRate * Math.abs(this.vF) * 0.16 * slideFactor * dt;

    // sliding tires have less grip than rolling ones -> slides are progressive;
    // with the wheel centered the car self-straightens (stability assist)
    let gripEff = grip / (1 + Math.abs(this.vL) * 0.18);
    if (Math.abs(input.steer) < 0.05) gripEff *= 1.35;
    this.vL *= Math.exp(-gripEff * dt);

    // kerbs unsettle the car: a small kick that nudges the current slide,
    // only at speed so it's a rumble, not a launch
    if (this.onKerb && Math.abs(this.vF) > 8) {
      this.vL += Math.sign(this.vL || 1) * KERB_KICK * dt;
    }

    // the only speed penalty is genuine tire scrub while actually sliding
    this.vF -= Math.sign(this.vF) * Math.abs(this.vL) * SLIDE_DRAG * dt;

    // integrate position
    const v = this.velWorld();
    this.x += v.x * dt;
    this.z += v.z * dt;

    // track interaction
    const near = this.track.nearest(this.x, this.z, this.trackIdx);
    this.trackIdx = near.idx;
    this.lateral = near.lateral;
    this.progress = near.progress;
    const s = this.track.samples[near.idx];
    const roadW = near.lateral > 0 ? s.wn : s.wp;
    const absLat = Math.abs(near.lateral);
    this.surface = this.track.surfaceAt(near.idx, near.lateral);
    this.onKerb = this.surface === "kerb";
    this.onRunoff = this.surface === "runoff";
    this.offTrack = this.surface === "gravel" || this.surface === "grass";

    // road height + heading-aligned slope under the car, for the visual ride
    // height/pitch and the camera (next step's gravity reads slopeAlongHeading).
    // slope is interpolated so the pitch varies continuously between samples.
    this.groundY = this.track.groundUnder(near);
    this.slopeAlongHeading =
      this.track.slopeUnder(near) *
      (Math.sin(this.heading) * s.tx + Math.cos(this.heading) * s.tz);

    // wall clamp: clearance depends on how the car is angled to the wall —
    // a nose-first hit needs half a car LENGTH of room, a parallel slide
    // only half a car width
    const hx = Math.sin(this.heading);
    const hz = Math.cos(this.heading);
    const alongNormal =
      Math.abs(hx * s.nx + hz * s.nz) * CAR_HALF_L +
      Math.abs(hz * s.nx - hx * s.nz) * CAR_HALF_W;
    const limit = roadW + RUNOFF - alongNormal;
    if (absLat > limit) {
      const side = Math.sign(near.lateral);
      const overshoot = absLat - limit;
      this.x -= s.nx * side * overshoot;
      this.z -= s.nz * side * overshoot;
      // remove outward velocity, keep some bounce, scrub speed
      const vw = this.velWorld();
      const vn = vw.x * s.nx * side + vw.z * s.nz * side;
      if (vn > 0) {
        this.wallHit = vn;
        const nx = s.nx * side;
        const nz = s.nz * side;
        // scrub speed in proportion to how square the impact was
        const scrub = 1 - clamp(vn * 0.022, 0.02, 0.5);
        const newVx = (vw.x - nx * vn * (1 + WALL_RESTITUTION)) * scrub;
        const newVz = (vw.z - nz * vn * (1 + WALL_RESTITUTION)) * scrub;
        const fx = Math.sin(this.heading);
        const fz = Math.cos(this.heading);
        this.vF = newVx * fx + newVz * fz;
        this.vL = newVx * fz + newVz * -fx;
      }
      // grinding along the barrier bleeds speed every contact frame, so
      // wall-riding a corner is always slower than braking for it
      this.vF -= Math.sign(this.vF) * WALL_GRIND * dt;
      this.lateral = side * limit;
    }

    // visual steering smoothing
    this.steerVis += (input.steer - this.steerVis) * Math.min(1, dt * 10);
  }
}
