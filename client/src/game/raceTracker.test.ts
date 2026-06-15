import { describe, expect, it } from "vitest";
import { TRACK_MAP } from "@f1web/shared";
import { RaceTracker } from "./raceTracker";
import { Track } from "./track";

const track = new Track(TRACK_MAP.monza);
const m = track.samples.length;

/** drive one full lap forward, one sample per tick (so every gate is hit) */
function driveLoop(rt: RaceTracker, startNow: number): number {
  let now = startNow;
  for (let i = 1; i <= m; i++) {
    const idx = i % m;
    now += 16;
    rt.update(now, 0.016, idx, 50, track.samples[idx].dist);
  }
  return now;
}

function started(totalLaps: number): RaceTracker {
  const rt = new RaceTracker(track, totalLaps);
  rt.go(0, 0, track.samples[0].dist);
  return rt;
}

describe("RaceTracker", () => {
  it("does nothing before the start", () => {
    const rt = new RaceTracker(track, 3);
    expect(rt.lap).toBe(0);
    rt.update(100, 0.016, 5, 50, track.samples[5].dist);
    expect(rt.lap).toBe(0);
  });

  it("arms lap 1 at lights-out", () => {
    const rt = started(3);
    expect(rt.lap).toBe(1);
    expect(rt.finished).toBe(false);
  });

  it("counts a completed lap once all gates + the line are crossed", () => {
    const rt = started(3);
    driveLoop(rt, 0);
    expect(rt.lap).toBe(2);
    expect(rt.lastLapMs).toBeGreaterThan(0);
    expect(rt.bestLapMs).toBeGreaterThan(0);
  });

  it("does not count a partial lap", () => {
    const rt = started(3);
    let now = 0;
    for (let i = 1; i <= Math.floor(m / 2); i++) {
      now += 16;
      rt.update(now, 0.016, i % m, 50, track.samples[i % m].dist);
    }
    expect(rt.lap).toBe(1); // line not yet crossed
  });

  it("finishes after the final lap and records a total time", () => {
    const rt = started(1);
    driveLoop(rt, 0);
    expect(rt.finished).toBe(true);
    expect(rt.totalMs).toBeGreaterThan(0);
  });

  it("flags wrong-way when travelling against the track for long enough", () => {
    const rt = started(3);
    let now = 0;
    for (let i = 0; i < 120; i++) {
      now += 16;
      rt.update(now, 0.016, 10, -10, track.samples[10].dist); // negative = backwards
    }
    expect(rt.wrongWay).toBe(true);
  });
});
