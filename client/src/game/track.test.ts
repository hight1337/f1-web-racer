import { describe, expect, it } from "vitest";
import { TRACK_MAP, TRACKS } from "@f1web/shared";
import { Track, type Surface } from "./track";

const track = new Track(TRACK_MAP.monza);
const m = track.samples.length;

describe("Track construction", () => {
  it("builds a non-empty resampled centerline", () => {
    expect(m).toBeGreaterThan(100);
    expect(track.length).toBeGreaterThan(0);
  });

  it("exposes 10 checkpoint gates and 3 timing sectors", () => {
    expect(track.gates.length).toBe(10);
    expect(track.sectorStart.length).toBe(3);
  });

  it("has finite, sane per-sample fields with unit tangent/normal", () => {
    for (const s of track.samples) {
      for (const n of [s.x, s.z, s.tx, s.tz, s.nx, s.nz, s.wn, s.wp, s.dist, s.curv, s.y, s.slope]) {
        expect(Number.isFinite(n)).toBe(true);
      }
      // every section was widened to at least the minimum half-width
      expect(s.wn).toBeGreaterThan(5.9);
      expect(s.wp).toBeGreaterThan(5.9);
      expect(Math.hypot(s.tx, s.tz)).toBeCloseTo(1, 4);
      expect(Math.hypot(s.nx, s.nz)).toBeCloseTo(1, 4);
    }
  });

  it("keeps minY at or below every sample height", () => {
    for (const s of track.samples) {
      expect(s.y).toBeGreaterThanOrEqual(track.minY - 1e-6);
    }
  });

  it("keeps bridgeIdx exactly in sync with the bridge flags", () => {
    for (let i = 0; i < m; i++) {
      expect(track.bridgeIdx.includes(i)).toBe(track.bridge[i]);
    }
  });
});

describe("nearest", () => {
  const i = Math.floor(m / 2); // far side of the loop, clear of the start line
  const s = track.samples[i];

  it("matches a sample to itself with ~zero lateral offset", () => {
    const n = track.nearest(s.x, s.z, i);
    expect(n.idx).toBe(i);
    expect(Math.abs(n.lateral)).toBeLessThan(0.5);
    expect(Number.isFinite(n.progress)).toBe(true);
  });

  it("recovers via full scan when the hint is wrong (teleport)", () => {
    const n = track.nearest(s.x, s.z, 0); // deliberately stale hint
    expect(n.idx).toBe(i);
  });
});

describe("surfaceAt", () => {
  it("is tarmac on the centerline and always a valid surface off it", () => {
    const valid = new Set<Surface>(["tarmac", "kerb", "runoff", "gravel", "grass"]);
    expect(track.surfaceAt(100, 0)).toBe("tarmac");
    for (const lat of [-30, -10, -1, 0, 1, 10, 30]) {
      expect(valid.has(track.surfaceAt(100, lat))).toBe(true);
    }
  });
});

describe("gridSlot", () => {
  it("produces finite, in-range poses for a full grid", () => {
    for (let slot = 0; slot < 12; slot++) {
      const g = track.gridSlot(slot);
      for (const n of [g.x, g.z, g.heading]) expect(Number.isFinite(n)).toBe(true);
      expect(g.idx).toBeGreaterThanOrEqual(0);
      expect(g.idx).toBeLessThan(m);
    }
  });
});

describe("all bundled tracks", () => {
  it("construct without throwing and produce samples", () => {
    for (const data of TRACKS) {
      const t = new Track(data);
      expect(t.samples.length).toBeGreaterThan(50);
      expect(t.length).toBeGreaterThan(0);
    }
  });
});
