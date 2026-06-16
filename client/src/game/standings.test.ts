import { describe, expect, it } from "vitest";
import { CarProgress, Standings } from "./standings";

const TRACK_LEN = 1000;

function car(over: Partial<CarProgress>): CarProgress {
  return {
    id: "x",
    name: "X",
    color: "#fff",
    raceDist: 0,
    lap: 1,
    finished: false,
    self: false,
    active: true,
    ...over,
  };
}

describe("Standings", () => {
  it("orders by race distance and numbers positions", () => {
    const s = new Standings(TRACK_LEN);
    const rows = s.update(1000, 1 / 60, [
      car({ id: "a", raceDist: 100 }),
      car({ id: "b", raceDist: 300 }),
      car({ id: "c", raceDist: 200 }),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(rows.map((r) => r.pos)).toEqual([1, 2, 3]);
    expect(rows[0].kind).toBe("leader");
    expect(rows[0].label).toBe("");
  });

  it("computes a true time interval to the car directly ahead", () => {
    const s = new Standings(TRACK_LEN);
    const v = 50; // m/s
    const gapS = 2; // follower runs 2s behind the leader
    const dt = 1 / 60;
    let rows: ReturnType<Standings["update"]> = [];
    // run ~4s so the trace fills and the smoothing settles
    for (let k = 0; k <= 240; k++) {
      const now = k * dt * 1000;
      const lead = v * (k * dt);
      rows = s.update(now, dt, [
        car({ id: "lead", raceDist: lead }),
        car({ id: "follow", raceDist: lead - v * gapS }),
      ]);
    }
    const follow = rows.find((r) => r.id === "follow")!;
    expect(follow.kind).toBe("interval");
    const seconds = parseFloat(follow.label.replace("+", ""));
    expect(seconds).toBeGreaterThan(1.8);
    expect(seconds).toBeLessThan(2.2);
  });

  it("chains intervals so each row is relative to the car ahead", () => {
    const s = new Standings(TRACK_LEN);
    const v = 50;
    const dt = 1 / 60;
    let rows: ReturnType<Standings["update"]> = [];
    // P1 leads, P2 is 1s back, P3 is a further 1.5s back
    for (let k = 0; k <= 240; k++) {
      const now = k * dt * 1000;
      const lead = v * (k * dt);
      rows = s.update(now, dt, [
        car({ id: "p1", raceDist: lead }),
        car({ id: "p2", raceDist: lead - v * 1.0 }),
        car({ id: "p3", raceDist: lead - v * 2.5 }),
      ]);
    }
    const p2 = parseFloat(rows.find((r) => r.id === "p2")!.label.replace("+", ""));
    const p3 = parseFloat(rows.find((r) => r.id === "p3")!.label.replace("+", ""));
    expect(p2).toBeCloseTo(1.0, 1); // gap P1 -> P2
    expect(p3).toBeCloseTo(1.5, 1); // gap P2 -> P3, not to the leader
  });

  it("shows lapped cars as +N LAP, not a time", () => {
    const s = new Standings(TRACK_LEN);
    const rows = s.update(1000, 1 / 60, [
      car({ id: "lead", raceDist: 2500 }),
      car({ id: "back", raceDist: 1200 }),
    ]);
    const back = rows.find((r) => r.id === "back")!;
    expect(back.kind).toBe("laps");
    expect(back.label).toBe("+1 LAP");
  });

  it("keeps the grid quiet before lights-out", () => {
    const s = new Standings(TRACK_LEN);
    const rows = s.update(1000, 1 / 60, [
      car({ id: "a", lap: 0, raceDist: -5 }),
      car({ id: "b", lap: 0, raceDist: -8 }),
    ]);
    expect(rows.every((r) => r.kind === "pre")).toBe(true);
    expect(rows.every((r) => r.label === "—")).toBe(true);
  });

  it("pins finishers to the top in finish order, even if a ghost drives on", () => {
    const s = new Standings(TRACK_LEN);
    // 'b' crosses the line first
    s.update(100, 1 / 60, [
      car({ id: "a", raceDist: 2900 }),
      car({ id: "b", raceDist: 3000, finished: true }),
    ]);
    // 'a' finishes second; its ghost then has the larger race distance, but the
    // frozen finish order must keep 'b' on top
    const rows = s.update(200, 1 / 60, [
      car({ id: "a", raceDist: 3100, finished: true }),
      car({ id: "b", raceDist: 3000, finished: true }),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["b", "a"]);
    expect(rows.every((r) => r.label === "FIN")).toBe(true);
  });

  it("ignores cars that haven't sent a snapshot yet", () => {
    const s = new Standings(TRACK_LEN);
    const rows = s.update(1000, 1 / 60, [
      car({ id: "a", raceDist: 100 }),
      car({ id: "ghost", raceDist: 500, active: false }),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["a"]);
  });

  it("shows — instead of a bogus ceiling when the gap can't be timed", () => {
    const s = new Standings(TRACK_LEN);
    const dt = 1 / 60;
    let rows: ReturnType<Standings["update"]> = [];
    // both parked at distinct distances: no closing speed, no trace crossing —
    // must read "—", never the old "+9:59.000" sentinel and never NaN
    for (let k = 0; k <= 120; k++) {
      rows = s.update(k * dt * 1000, dt, [
        car({ id: "lead", raceDist: 500 }),
        car({ id: "follow", raceDist: 480 }),
      ]);
    }
    const follow = rows.find((r) => r.id === "follow")!;
    expect(follow.label).toBe("—");
  });

  it("holds — at a standing start, then resolves once cars roll", () => {
    const s = new Standings(TRACK_LEN);
    const dt = 1 / 60;
    // ~1.5s sitting on the grid just behind the line, barely creeping
    let rows: ReturnType<Standings["update"]> = [];
    for (let k = 0; k <= 90; k++) {
      rows = s.update(k * dt * 1000, dt, [
        car({ id: "p1", raceDist: -3 }),
        car({ id: "p2", raceDist: -8 }),
      ]);
    }
    expect(rows.find((r) => r.id === "p2")!.label).toBe("—");

    // now they launch at racing speed for ~3s — the gap must become a real time
    const v = 60;
    for (let k = 91; k <= 270; k++) {
      const now = k * dt * 1000;
      const t = (k - 90) * dt;
      rows = s.update(now, dt, [
        car({ id: "p1", raceDist: -3 + v * t }),
        car({ id: "p2", raceDist: -8 + v * t }),
      ]);
    }
    const p2 = rows.find((r) => r.id === "p2")!;
    expect(p2.label).not.toBe("—");
    expect(p2.label.startsWith("+")).toBe(true);
    expect(parseFloat(p2.label.replace("+", ""))).toBeLessThan(1); // ~5m / 60 ≈ 0.08s
  });

  it("drops the trace on a reset so the gap doesn't spike to the ceiling", () => {
    const s = new Standings(TRACK_LEN);
    const dt = 1 / 60;
    const v = 50;
    let rows: ReturnType<Standings["update"]> = [];
    // race normally for ~3s
    let k = 0;
    for (; k <= 180; k++) {
      const t = k * dt;
      rows = s.update(k * dt * 1000, dt, [
        car({ id: "lead", raceDist: v * t }),
        car({ id: "follow", raceDist: v * t - 80 }),
      ]);
    }
    // follower presses reset: race distance jumps backward, then sits still
    for (; k <= 210; k++) {
      const t = k * dt;
      rows = s.update(k * dt * 1000, dt, [
        car({ id: "lead", raceDist: v * t }),
        car({ id: "follow", raceDist: 20 }), // teleported back, stationary
      ]);
    }
    const follow = rows.find((r) => r.id === "follow")!;
    // must never be the old "+9:59.000" ceiling, and never NaN
    expect(follow.label).not.toBe("+9:59.000");
    if (follow.label.startsWith("+") && !follow.label.includes("LAP")) {
      expect(Number.isFinite(parseFloat(follow.label.replace("+", "")))).toBe(true);
    }
  });
});
