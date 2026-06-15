/**
 * Standing-start "rev match" mini-mechanic. While the 5 red lights are on, the
 * player builds engine revs with the throttle (the car is held on the grid).
 * At lights-out the revs are sampled: land them in the green band for a small
 * launch boost, over-rev into the red and the tyres spin (a small penalty).
 *
 * RPM here is in the same x1000 units as the HUD tachometer (0..16, redline at
 * 14.5), so the band drawn on the dial lines up with these thresholds. This is
 * the single source of truth shared by the launch logic (game) and the dial
 * overlay (hud).
 */

/** resting idle revs on the grid, x1000 (matches the engine model's ~4k idle) */
export const REV_IDLE = 4;
/** asymptote the revs climb toward at full throttle — sits in the over-rev
 *  zone, so simply pinning the throttle bogs you down; you must feather */
export const REV_CEIL = 14;

// the green launch window and its bright "perfect" core, x1000 — scaled to the
// V6 turbo tach (0..16, redline 14.5) so the band sits high on the dial
export const GREEN_LO = 10.5;
export const PERFECT_LO = 11.4;
export const PERFECT_HI = 12.6;
export const GREEN_HI = 13.5;

// how fast the revs chase their target (1/s). The fall is deliberately gentle
// — slower than the rise near the launch band — so releasing the throttle lets
// the needle drift down rather than drop, making the green easy to hover by
// tapping on a keyboard or touch screen (which only give on/off throttle).
const RISE_K = 2.3;
const FALL_K = 1.2;

/** advance the rev needle one frame toward the throttle-driven target */
export function stepRev(rpm: number, throttle: number, dt: number): number {
  const target = REV_IDLE + throttle * (REV_CEIL - REV_IDLE);
  const k = throttle > 0 ? RISE_K : FALL_K;
  return rpm + (target - rpm) * (1 - Math.exp(-k * dt));
}

/**
 * Launch quality from the revs at lights-out, in [-1, 1].
 *  - inside the perfect core -> 1 (full boost)
 *  - elsewhere in the green band -> ramps 0..1
 *  - below the band (incl. idle / never revved) -> 0 (neutral, no penalty)
 *  - past the band into the red -> negative (wheelspin penalty), down to -1
 */
export function launchQuality(rpm: number): number {
  if (rpm <= GREEN_LO) return 0;
  if (rpm < PERFECT_LO) return (rpm - GREEN_LO) / (PERFECT_LO - GREEN_LO);
  if (rpm <= PERFECT_HI) return 1;
  if (rpm <= GREEN_HI) return (GREEN_HI - rpm) / (GREEN_HI - PERFECT_HI);
  return -Math.min(1, (rpm - GREEN_HI) / (REV_CEIL - GREEN_HI));
}
