import { TOP_SPEED } from "./physics";

/**
 * Shared engine / drivetrain model — the single source of truth for revs and
 * gear, consumed by both the HUD tachometer and the procedural V10 audio.
 *
 * Before this existed the rev needle and the engine note each faked their own
 * gear maths from speed, with different numbers, so the scream never matched
 * the dial. Now both read engineState(speed).
 *
 * The numbers are tuned to the modern F1 power unit — a 1.6 L turbocharged V6
 * with MGU-K / MGU-H hybrid assist — whose engine speed is capped at 15,000 rpm
 * by regulation. RPM is in real units (not x1000); the HUD divides by 1000 for
 * the dial.
 */

/** resting idle, rpm (an F1 PU idles high, ~4k) */
export const IDLE_RPM = 4000;
/** start of the red zone, rpm */
export const REDLINE_RPM = 14500;
/** hard cut — the 15,000 rpm regulation limit; revs cannot climb past this */
export const LIMITER_RPM = 15000;
/** the engine upshifts when a gear would rev past this, rpm */
const UPSHIFT_RPM = 14800;
/** a 4-stroke V6 fires three times per crank revolution — this sets the
 *  firing-frequency the audio synth growls at (f0 = rpm/60 * 3). Fewer pulses
 *  than a V10/V12 means a lower, less piercing note. */
export const FIRING_PULSES_PER_REV = 3;

/**
 * Gear ratios as rpm-per-(m/s). Geometric spacing: each upshift is ~1.27x
 * taller, so the rev needle drops a big chunk in the short low gears and only a
 * sliver between the long top gears — the realistic detail the old equal-width
 * fake gearbox lacked. Top gear is set so the engine reaches the limiter right
 * around TOP_SPEED.
 */
const RATIOS = (() => {
  const top = LIMITER_RPM / TOP_SPEED; // ~163 rpm per m/s in 7th
  const step = 1.27;
  const r: number[] = [];
  for (let g = 6; g >= 0; g--) r[g] = top * Math.pow(step, 6 - g);
  return r; // ~[685, 539, 424, 334, 263, 207, 163]
})();
export const GEAR_COUNT = RATIOS.length;

export interface EngineState {
  /** real engine speed, rpm (clamped to [idle, limiter]) */
  rpm: number;
  /** 0-based gear index, 0..GEAR_COUNT-1 */
  gear: number;
  /** revs normalised idle..limiter -> 0..1, for visuals and synth brightness */
  rev01: number;
  /** sitting on the rev limiter (drives the limiter stutter in the audio) */
  atLimiter: boolean;
}

/**
 * Resolve revs + gear from forward speed. Walks up from 1st, upshifting each
 * time the current gear would spin past UPSHIFT_RPM, so the chosen gear is the
 * tallest that keeps the engine below the cut — exactly how a sequential box
 * behaves under power, which gives the natural sawtooth of revs against speed.
 */
export function engineState(speed: number): EngineState {
  const v = Math.abs(speed);
  let gear = 0;
  while (gear < GEAR_COUNT - 1 && v * RATIOS[gear] > UPSHIFT_RPM) gear++;
  const raw = v * RATIOS[gear];
  const rpm = Math.max(IDLE_RPM, Math.min(LIMITER_RPM, raw));
  const rev01 = (rpm - IDLE_RPM) / (LIMITER_RPM - IDLE_RPM);
  return { rpm, gear, rev01, atLimiter: raw >= LIMITER_RPM };
}

/** firing frequency (Hz) the engine note is built on, for a given rpm */
export function firingHz(rpm: number): number {
  return (rpm / 60) * FIRING_PULSES_PER_REV;
}
