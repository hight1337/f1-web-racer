import { describe, expect, it } from "vitest";
import { angleLerp, clamp, damp, formatTime, lerp, wrapAngle } from "./utils";

const TAU = Math.PI * 2;

describe("clamp", () => {
  it("bounds to [lo, hi]", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
  });
});

describe("lerp", () => {
  it("interpolates linearly", () => {
    expect(lerp(0, 10, 0)).toBe(0);
    expect(lerp(0, 10, 1)).toBe(10);
    expect(lerp(0, 10, 0.25)).toBe(2.5);
  });
});

describe("wrapAngle", () => {
  it("wraps into (-PI, PI]", () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI)).toBeCloseTo(Math.PI, 10);
    expect(wrapAngle(TAU)).toBeCloseTo(0, 10);
    expect(wrapAngle(1.5 * Math.PI)).toBeCloseTo(-0.5 * Math.PI, 10);
    expect(wrapAngle(-1.5 * Math.PI)).toBeCloseTo(0.5 * Math.PI, 10);
  });

  it("always returns a value in range", () => {
    for (let a = -20; a <= 20; a += 0.37) {
      const w = wrapAngle(a);
      expect(w).toBeGreaterThan(-Math.PI - 1e-9);
      expect(w).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
  });
});

describe("angleLerp", () => {
  it("takes the short way around the seam", () => {
    // from 170deg to -170deg should go +20deg (through 180), not -340
    const a = (170 * Math.PI) / 180;
    const b = (-170 * Math.PI) / 180;
    expect(wrapAngle(angleLerp(a, b, 0.5) - Math.PI)).toBeCloseTo(0, 6);
  });
});

describe("damp", () => {
  it("is 0 at dt=0 and approaches 1 for large rate*dt", () => {
    expect(damp(10, 0)).toBe(0);
    expect(damp(50, 1)).toBeGreaterThan(0.99);
    expect(damp(5, 0.1)).toBeGreaterThan(0);
    expect(damp(5, 0.1)).toBeLessThan(1);
  });
});

describe("formatTime", () => {
  it("formats MM:SS.mmm", () => {
    expect(formatTime(0)).toBe("00:00.000");
    expect(formatTime(65432)).toBe("01:05.432");
    expect(formatTime(3599999)).toBe("59:59.999");
  });

  it("renders a placeholder for missing/invalid input", () => {
    expect(formatTime(null)).toBe("--:--.---");
    expect(formatTime(undefined)).toBe("--:--.---");
    expect(formatTime(Infinity)).toBe("--:--.---");
  });
});
