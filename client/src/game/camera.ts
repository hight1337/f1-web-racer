import * as THREE from "three";
import { damp, wrapAngle } from "./utils";

/** max orbit yaw (rad) at full right-stick / mouse deflection — nearly to the front */
const LOOK_YAW = 2.6;

/**
 * Chase camera rigidly attached to the car along its axis — a positional
 * lerp would lag behind a 300 km/h car and make it drift up the frame, so
 * only the heading is smoothed (for a nice swing through corners).
 */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  private smoothedHeading: number | null = null;
  /** ground height under the car, low-passed so bumps don't shake the camera */
  private smoothedY: number | null = null;
  /** look-target height, low-passed — the ahead sample steps per sample cross */
  private smoothedLookY: number | null = null;
  /** smoothed free-look orbit offsets (right stick / RMB drag) */
  private sLookYaw = 0;
  private sLookPitch = 0;

  constructor() {
    this.camera = new THREE.PerspectiveCamera(
      62,
      window.innerWidth / window.innerHeight,
      0.5,
      3500,
    );
  }

  resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  snapTo(x: number, z: number, heading: number, groundY = 0) {
    this.smoothedHeading = heading;
    this.smoothedY = null; // let update() seed these to the right targets
    this.smoothedLookY = null;
    this.update(0.001, x, z, heading, 0, groundY, groundY);
  }

  /**
   * `groundY` is the road height under the car, `aheadY` the road height a bit
   * up the road — the camera sits above the former and aims at the latter so it
   * stays glued to the car over crests and dips instead of pointing at the sky.
   * `ceilingY` is the height of any bridge deck overhead; the camera ducks
   * below it so it never enters the deck and blocks the view.
   */
  update(
    dt: number,
    x: number,
    z: number,
    heading: number,
    speed: number,
    groundY = 0,
    aheadY = 0,
    ceilingY = Infinity,
    lookYaw = 0,
    lookPitch = 0,
  ) {
    if (this.smoothedHeading === null) this.smoothedHeading = heading;
    this.smoothedHeading +=
      wrapAngle(heading - this.smoothedHeading) * damp(7, dt);

    // fixed follow distance; at pace the camera rises a little and looks
    // further up the road, keeping the car low in the frame and close
    const dist = 6.9;
    const height = 3.2 + speed * 0.01;
    const ahead = 7 + speed * 0.04;

    // desired camera + look heights, each clamped to stay under a bridge soffit
    // so the camera ducks through an underpass instead of clipping into it
    let targetY = groundY + height;
    let lookY = aheadY + 0.8;
    if (Number.isFinite(ceilingY)) {
      targetY = Math.min(targetY, ceilingY - 0.4);
      lookY = Math.min(lookY, ceilingY - 0.4);
    }
    // low-pass both: terrain bumps don't shake the camera, and the duck under a
    // bridge (and the rise back out) reads as a smooth move rather than a snap
    if (this.smoothedY === null) this.smoothedY = targetY;
    if (this.smoothedLookY === null) this.smoothedLookY = lookY;
    this.smoothedY += (targetY - this.smoothedY) * damp(9, dt);
    this.smoothedLookY += (lookY - this.smoothedLookY) * damp(9, dt);

    const fx = Math.sin(this.smoothedHeading);
    const fz = Math.cos(this.smoothedHeading);
    // default chase pose
    let camX = x - fx * dist;
    let camY = this.smoothedY;
    let camZ = z - fz * dist;
    let tgtX = x + fx * ahead;
    let tgtY = this.smoothedLookY;
    let tgtZ = z + fz * ahead;

    // free-look: orbit the camera around the car, blended in by how far the
    // stick/mouse is pushed so it eases back to the chase view on release
    this.sLookYaw += (lookYaw - this.sLookYaw) * damp(10, dt);
    this.sLookPitch += (lookPitch - this.sLookPitch) * damp(10, dt);
    const mag = Math.min(1, Math.hypot(this.sLookYaw, this.sLookPitch) * 1.3);
    if (mag > 0.002) {
      const az = this.smoothedHeading + Math.PI + this.sLookYaw * LOOK_YAW;
      const el = Math.max(-0.1, Math.min(1.2, 0.32 + this.sLookPitch * 0.9));
      const od = 7.6;
      const horiz = Math.cos(el) * od;
      const carY = groundY + 1.1;
      camX += (x + Math.sin(az) * horiz - camX) * mag;
      camY += (carY + Math.sin(el) * od - camY) * mag;
      camZ += (z + Math.cos(az) * horiz - camZ) * mag;
      tgtX += (x - tgtX) * mag;
      tgtY += (carY - tgtY) * mag;
      tgtZ += (z - tgtZ) * mag;
    }
    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(tgtX, tgtY, tgtZ);
  }
}
