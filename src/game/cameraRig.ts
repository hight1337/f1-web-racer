import { Vector3, type PerspectiveCamera } from 'three';
import { B, type Car } from '../sim/car';
import { DS, Surf, type Track } from '../sim/track';
import { lerp, wrapAngle, type Pose } from './session';

/** what the driver does with the view */
export interface Glance {
  yaw: number;
  pitch: number;
  back: boolean;
}
const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
const half = (fov: number) => Math.tan((fov * Math.PI) / 360);

/** The chase view. The car is the thing the player holds on to: it is always whole on screen and keeps almost
 *  the same size at any speed. Speed is felt through a slightly wider view, never through the car moving away. */
const CHASE = {
  /** metres behind the middle of the car, when parked */ distance: 4.75,
  height: 1.95,
  /** the point it looks at: metres ahead and above the ground */ ahead: 7.5,
  up: 0.05,
  fov: 60,
  /** degrees added at 330 km/h */ widen: 6,
  /** how much of the widening is made up for by coming closer, 1 = all of it */ hold: 0.6,
};

/** Moves the camera: around the car in the menu and after the finish, behind or above it in the race. */
export class CameraRig {
  /** second view: over the airbox, as on television */
  onboard = false;
  /** direction the chase view faces */
  yaw = 0;
  private readonly target = new Vector3();
  private orbit = 0;
  private shaking = 0;
  private pull = 0;
  private turnIn = 0;
  private yawLook = 0;
  private pitchLook = 0;
  /** height of the view in degrees, before a narrow window widens it */
  private fov = CHASE.fov;

  constructor(private readonly camera: PerspectiveCamera) {}

  /** a new race: look straight ahead at once */
  reset(heading: number) {
    this.yaw = heading;
    this.shaking = this.pull = this.turnIn = 0;
  }
  restartOrbit() {
    this.orbit = 0;
  }
  shake(v: number) {
    this.shaking = Math.min(1, this.shaking + v);
  }

  showroom(dt: number, o: Pose) {
    this.orbit += dt;
    this.around(o, o.heading + 0.62 + Math.sin(this.orbit * 0.12) * 0.55, 5.6, 1.25, 0.45, 44);
    // the menu covers the left side
    if (innerWidth > 900)
      this.camera.setViewOffset(innerWidth, innerHeight, -innerWidth * 0.17, 0, innerWidth, innerHeight);
  }
  finish(dt: number, o: Pose) {
    this.orbit += dt;
    this.around(o, o.heading + 2.6 + this.orbit * 0.1, 7, 2, 0.5, 46);
  }
  private around(o: Pose, angle: number, distance: number, up: number, targetUp: number, fov: number) {
    this.camera.clearViewOffset();
    this.camera.position.set(o.x + Math.sin(angle) * distance, o.y + up, o.z + Math.cos(angle) * distance);
    this.target.set(o.x, o.y + targetUp, o.z);
    this.aim(fov, 1);
  }

  follow(dt: number, o: Pose, car: Car, track: Track, glance: Glance) {
    this.camera.clearViewOffset();
    const speed = car.speed,
      drift = speed > 6 ? Math.atan2(car.vy, car.vx) : 0,
      ease = Math.min(1, dt * 9);
    this.yaw += wrapAngle(o.heading + drift * 0.85 - this.yaw) * Math.min(1, dt * 17);
    this.pull += (clamp(car.ax / 22, 1) - this.pull) * Math.min(1, dt * 4);
    this.shaking *= Math.exp(-dt * 5);
    this.yawLook += (glance.yaw - this.yawLook) * ease;
    this.pitchLook += (glance.pitch - this.pitchLook) * ease;
    const rough = car.surf.some((s) => s !== Surf.Road) ? Math.min(1, speed / 40) : 0,
      jitter = this.shaking * 0.12 + rough * 0.012 + (speed / 100) ** 2 * 0.006,
      jx = (Math.random() - 0.5) * jitter,
      jy = (Math.random() - 0.5) * jitter;
    if (this.onboard) this.ride(o, glance.back, jy);
    else this.chase(dt, o, car, track, glance, jx, jy);
    this.aim(this.onboard ? 66 + speed * 0.1 : CHASE.fov + CHASE.widen * Math.min(1, speed / 92), Math.min(1, dt * 5));
  }
  private ride(o: Pose, back: boolean, jy: number) {
    const behind = -0.1,
      a = o.heading - this.yawLook * 1.4,
      reach = back ? -10 : 10,
      p = this.camera.position;
    p.set(o.x + Math.sin(o.heading) * behind, o.y + o.heave + 1.16 + jy * 0.5, o.z + Math.cos(o.heading) * behind);
    this.target.set(
      p.x + Math.sin(a) * reach,
      p.y - 1.15 - this.pitchLook * 3 + o.pitch * 10,
      p.z + Math.cos(a) * reach,
    );
  }
  private chase(dt: number, o: Pose, car: Car, track: Track, glance: Glance, jx: number, jy: number) {
    const speed = car.speed,
      closer = lerp(1, half(CHASE.fov) / half(this.fov), CHASE.hold),
      distance = B + (CHASE.distance - B) * closer + this.pull * 0.1,
      a = this.yaw - this.yawLook * 2.6 + (glance.back ? Math.PI : 0),
      s = Math.sin(a),
      k = Math.cos(a),
      slope = glance.back ? o.pitch : -o.pitch;
    this.camera.position.set(
      o.x - s * distance + jx,
      o.y + CHASE.height + this.pitchLook * 1.3 + slope * distance * 0.7 + jy,
      o.z - k * distance,
    );
    this.target.set(o.x + s * CHASE.ahead, o.y + CHASE.up - slope * CHASE.ahead * 0.8, o.z + k * CHASE.ahead);
    // look a little into the coming bend, so its exit is on screen
    const ahead = track.at(car.near.i + 5 + Math.round((speed * 0.62) / DS)),
      bend = clamp(wrapAngle(Math.atan2(track.tx[ahead], track.tz[ahead]) - this.yaw), 0.7),
      want = !glance.back && Math.abs(glance.yaw) < 0.1 ? bend * 0.26 * Math.min(1, speed / 15) : 0;
    this.turnIn += (want - this.turnIn) * Math.min(1, dt * 3.5);
    const aside = CHASE.ahead * Math.tan(this.turnIn);
    this.target.x += k * aside;
    this.target.z -= s * aside;
  }
  private aim(fov: number, ease: number) {
    const c = this.camera;
    this.fov = lerp(this.fov, fov, ease);
    // in a narrow window see more up and down, or the sides of the car would be cut off
    const fit = Math.max(1, 1.35 / c.aspect),
      real = (Math.atan(half(this.fov) * fit) * 360) / Math.PI;
    if (Math.abs(c.fov - real) > 0.01) {
      c.fov = real;
      c.updateProjectionMatrix();
    }
    c.lookAt(this.target);
    c.updateMatrixWorld();
  }
}
