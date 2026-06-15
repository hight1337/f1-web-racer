import { describe, expect, it } from "vitest";
import {
  GREEN_HI,
  GREEN_LO,
  PERFECT_HI,
  PERFECT_LO,
  REV_CEIL,
  REV_IDLE,
  launchQuality,
  stepRev,
} from "./launch";

describe("launchQuality", () => {
  it("is neutral (0) below the green band", () => {
    expect(launchQuality(REV_IDLE)).toBe(0);
    expect(launchQuality(GREEN_LO)).toBe(0);
    expect(launchQuality(GREEN_LO - 2)).toBe(0);
  });

  it("is full (1) across the perfect core", () => {
    expect(launchQuality(PERFECT_LO)).toBe(1);
    expect(launchQuality((PERFECT_LO + PERFECT_HI) / 2)).toBe(1);
    expect(launchQuality(PERFECT_HI)).toBe(1);
  });

  it("ramps up through the lower green band", () => {
    const mid = (GREEN_LO + PERFECT_LO) / 2;
    expect(launchQuality(mid)).toBeCloseTo(0.5, 6);
  });

  it("ramps down through the upper green band", () => {
    const mid = (PERFECT_HI + GREEN_HI) / 2;
    expect(launchQuality(mid)).toBeCloseTo(0.5, 6);
    expect(launchQuality(GREEN_HI)).toBeCloseTo(0, 6);
  });

  it("goes negative (wheelspin penalty) past the band, floored at -1", () => {
    expect(launchQuality(REV_CEIL)).toBeCloseTo(-1, 6);
    expect(launchQuality(REV_CEIL + 5)).toBe(-1);
    expect(launchQuality(GREEN_HI + 0.01)).toBeLessThan(0);
  });
});

describe("stepRev", () => {
  it("holds at idle with no throttle", () => {
    expect(stepRev(REV_IDLE, 0, 0.016)).toBeCloseTo(REV_IDLE, 6);
  });

  it("climbs toward the ceiling under throttle but never overshoots", () => {
    const next = stepRev(REV_IDLE, 1, 0.1);
    expect(next).toBeGreaterThan(REV_IDLE);
    expect(next).toBeLessThanOrEqual(REV_CEIL);
  });

  it("falls back toward idle when the throttle is released", () => {
    const high = 12;
    expect(stepRev(high, 0, 0.1)).toBeLessThan(high);
  });

  it("converges to the throttle-driven target over time", () => {
    let rpm = REV_IDLE;
    for (let i = 0; i < 600; i++) rpm = stepRev(rpm, 1, 0.016);
    expect(rpm).toBeCloseTo(REV_CEIL, 1);
  });
});
