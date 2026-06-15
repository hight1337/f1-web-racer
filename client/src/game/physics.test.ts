import { describe, expect, it } from "vitest";
import { TRACK_MAP } from "@f1web/shared";
import { CarSim, TOP_SPEED, type CarInput } from "./physics";
import { Track } from "./track";

const track = new Track(TRACK_MAP.monza);
const STEP = 1 / 60;

function freshSim(): CarSim {
  const sim = new CarSim(track);
  const slot = track.gridSlot(0);
  sim.setPose(slot.x, slot.z, slot.heading);
  return sim;
}

const input = (throttle = 0, brake = 0, steer = 0): CarInput => ({
  throttle,
  brake,
  steer,
});

describe("CarSim", () => {
  it("starts at rest on the grid", () => {
    const sim = freshSim();
    expect(sim.vF).toBe(0);
    expect(sim.vL).toBe(0);
  });

  it("accelerates forward under throttle", () => {
    const sim = freshSim();
    for (let i = 0; i < 60; i++) sim.step(STEP, input(1));
    expect(sim.vF).toBeGreaterThan(5);
  });

  it("never exceeds a sane top speed under sustained full throttle", () => {
    const sim = freshSim();
    for (let i = 0; i < 60 * 40; i++) sim.step(STEP, input(1));
    // drag caps it (corners/offs only ever slow it further) — the point is the
    // model never runs away to an absurd speed
    expect(sim.vF).toBeLessThan(TOP_SPEED + 5);
    expect(Number.isFinite(sim.vF)).toBe(true);
  });

  it("slows under braking", () => {
    const sim = freshSim();
    for (let i = 0; i < 90; i++) sim.step(STEP, input(1));
    const before = sim.vF;
    for (let i = 0; i < 30; i++) sim.step(STEP, input(0, 1));
    expect(sim.vF).toBeLessThan(before);
  });

  it("engages reverse when braking from a standstill", () => {
    const sim = freshSim();
    for (let i = 0; i < 60; i++) sim.step(STEP, input(0, 1));
    expect(sim.vF).toBeLessThan(0);
    expect(sim.vF).toBeGreaterThan(-15); // reverse is speed-limited
  });

  it("stays finite under sustained random input", () => {
    const sim = freshSim();
    let seed = 12345;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 60 * 30; i++) {
      sim.step(STEP, input(rnd(), rnd() < 0.2 ? 1 : 0, rnd() * 2 - 1));
    }
    for (const n of [sim.x, sim.z, sim.heading, sim.vF, sim.vL, sim.groundY]) {
      expect(Number.isFinite(n)).toBe(true);
    }
  });

  it("is deterministic for identical input sequences", () => {
    const run = () => {
      const sim = freshSim();
      for (let i = 0; i < 300; i++) sim.step(STEP, input(1, 0, Math.sin(i * 0.1)));
      return [sim.x, sim.z, sim.vF, sim.heading];
    };
    expect(run()).toEqual(run());
  });
});
