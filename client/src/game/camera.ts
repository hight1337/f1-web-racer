import * as THREE from "three";
import { damp, wrapAngle } from "./utils";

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
    this.smoothedY = groundY;
    this.smoothedLookY = groundY;
    this.update(0.001, x, z, heading, 0, groundY, groundY);
  }

  /**
   * `groundY` is the road height under the car, `aheadY` the road height a bit
   * up the road — the camera sits above the former and aims at the latter so it
   * stays glued to the car over crests and dips instead of pointing at the sky.
   */
  update(
    dt: number,
    x: number,
    z: number,
    heading: number,
    speed: number,
    groundY = 0,
    aheadY = 0,
  ) {
    if (this.smoothedHeading === null) this.smoothedHeading = heading;
    if (this.smoothedY === null) this.smoothedY = groundY;
    if (this.smoothedLookY === null) this.smoothedLookY = aheadY;
    this.smoothedHeading +=
      wrapAngle(heading - this.smoothedHeading) * damp(7, dt);
    // ride + look heights track the terrain a touch slower than the car, so a
    // crest reads as the car cresting rather than the world lurching. The look
    // target especially must be low-passed: the ahead sample steps each time
    // the car crosses a sample, which would otherwise jitter the pitch uphill.
    this.smoothedY += (groundY - this.smoothedY) * damp(9, dt);
    this.smoothedLookY += (aheadY - this.smoothedLookY) * damp(9, dt);

    const fx = Math.sin(this.smoothedHeading);
    const fz = Math.cos(this.smoothedHeading);
    // fixed follow distance; at pace the camera rises a little and looks
    // further up the road, keeping the car low in the frame and close
    const dist = 6.9;
    const height = 3.2 + speed * 0.01;
    const ahead = 7 + speed * 0.04;

    this.camera.position.set(
      x - fx * dist,
      this.smoothedY + height,
      z - fz * dist,
    );
    this.camera.lookAt(x + fx * ahead, this.smoothedLookY + 0.8, z + fz * ahead);
  }
}
