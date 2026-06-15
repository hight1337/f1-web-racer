import { describe, expect, it } from "vitest";
import {
  GEAR_COUNT,
  IDLE_RPM,
  LIMITER_RPM,
  engineState,
  firingHz,
} from "./engineModel";
import { TOP_SPEED } from "./physics";

describe("engineState", () => {
  it("idles in 1st at a standstill", () => {
    const s = engineState(0);
    expect(s.rpm).toBe(IDLE_RPM);
    expect(s.gear).toBe(0);
    expect(s.rev01).toBe(0);
    expect(s.atLimiter).toBe(false);
  });

  it("keeps rpm/gear/rev01 within their ranges across the speed range", () => {
    for (let v = 0; v <= TOP_SPEED + 10; v += 0.5) {
      const s = engineState(v);
      expect(s.rpm).toBeGreaterThanOrEqual(IDLE_RPM);
      expect(s.rpm).toBeLessThanOrEqual(LIMITER_RPM);
      expect(s.gear).toBeGreaterThanOrEqual(0);
      expect(s.gear).toBeLessThan(GEAR_COUNT);
      expect(s.rev01).toBeGreaterThanOrEqual(0);
      expect(s.rev01).toBeLessThanOrEqual(1);
    }
  });

  it("reaches the limiter around top speed", () => {
    expect(engineState(TOP_SPEED).atLimiter).toBe(true);
  });

  it("is symmetric in speed sign (reverse revs like forward)", () => {
    expect(engineState(-40).rpm).toBe(engineState(40).rpm);
  });

  it("upshifts as speed rises (gear never decreases)", () => {
    let prevGear = 0;
    for (let v = 0; v <= TOP_SPEED; v += 0.5) {
      const g = engineState(v).gear;
      expect(g).toBeGreaterThanOrEqual(prevGear);
      prevGear = g;
    }
  });
});

describe("firingHz", () => {
  it("is rpm/60 * 3 firing pulses", () => {
    expect(firingHz(6000)).toBeCloseTo(300, 6);
    expect(firingHz(0)).toBe(0);
  });
});
