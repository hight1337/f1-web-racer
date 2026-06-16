import { clamp, damp, lerp } from "./utils";

/**
 * One car's race progress this frame, fed in raw from the game loop. Distances
 * are the same signed "race distance from the start line" the position order
 * already uses, so the tower and the P-number can never disagree.
 */
export interface CarProgress {
  id: string;
  name: string;
  color: string;
  /** signed race distance from the start line, meters (grows across laps) */
  raceDist: number;
  /** 1-based lap; 0 before lights-out */
  lap: number;
  finished: boolean;
  self: boolean;
  /** false while a remote hasn't sent its first snapshot yet */
  active: boolean;
}

export type TowerKind = "leader" | "interval" | "laps" | "fin" | "pre";

/** one row of the timing tower, ready for the HUD to render verbatim */
export interface TowerRow {
  id: string;
  pos: number;
  name: string;
  color: string;
  self: boolean;
  finished: boolean;
  kind: TowerKind;
  /** right-column text: "", "+1.234", "+1:02.345", "+1 LAP", "FIN", "—" */
  label: string;
}

interface Trace {
  /** ring of capture times, ms, ascending */
  t: number[];
  /** race distance at each capture time, meters */
  d: number[];
  /** smoothed interval to the car ahead, ms — keyed by THIS car as follower */
  emaMs: number;
  emaInit: boolean;
  /** last frame counter this id was seen, for pruning departed players */
  seen: number;
}

/** how far back each car's distance trace is kept (covers gaps up to this big) */
const HISTORY_MS = 8000;
/** throttle trace samples to ~30 Hz so memory stays bounded at 60 fps render */
const SAMPLE_MS = 33;
/** interval smoothing rate — high enough to track real changes, kills jitter */
const EMA_RATE = 6;
/** clamp ceiling for a genuine large interval (a lapping is caught earlier) */
const MAX_GAP_MS = 599_000;
/** window for the closing-speed fallback estimate, ms */
const RECENT_MS = 500;
/** below this the gap is ill-defined (grid, spin, recovery) — show "—" instead */
const MIN_SPEED = 2; // m/s
/** a backward race-distance step bigger than this is a reset/teleport, not driving */
const RESET_JUMP = 20; // m

/**
 * Broadcast-style timing tower model. Every client runs its own copy over the
 * same per-car race-distance stream it already receives at 20 Hz, so the
 * "relative to me" view falls out for free: the rows are simply sorted by race
 * distance and each one carries the time interval to the car directly ahead.
 *
 * The interval is a true time gap (method B): we keep a short distance/time
 * trace per car and look up WHEN the car ahead passed the follower's current
 * distance — `now - that time`. That stays correct through corners and braking
 * zones where a naive distance/speed estimate lies, and never divides by zero
 * when a car is stopped. The estimate is the fallback only for gaps older than
 * the trace window.
 */
export class Standings {
  private traces = new Map<string, Trace>();
  /** finish order is frozen as cars cross the line (race distance ties at 3 */
  /** laps, and a finished ghost keeps driving — neither can reorder the top) */
  private finishOrder = new Map<string, number>();
  private finishCount = 0;
  private frame = 0;

  constructor(private trackLength: number) {}

  /** drop all state — call on a fresh race so old traces never leak in */
  reset() {
    this.traces.clear();
    this.finishOrder.clear();
    this.finishCount = 0;
  }

  update(now: number, dt: number, cars: CarProgress[]): TowerRow[] {
    this.frame++;

    // 1. record each car's distance trace (and freeze finish order)
    for (const c of cars) {
      if (c.finished && !this.finishOrder.has(c.id)) {
        this.finishOrder.set(c.id, ++this.finishCount);
      }
      let tr = this.traces.get(c.id);
      if (!tr) {
        tr = { t: [], d: [], emaMs: 0, emaInit: false, seen: 0 };
        this.traces.set(c.id, tr);
      }
      tr.seen = this.frame;
      // only sample a moving, un-finished car: the standing-start grid would
      // otherwise stamp a long flat spot at d≈0, and a finished ghost driving
      // on would corrupt the gap to the winner
      if (c.lap >= 1 && c.active && !c.finished) {
        const n = tr.t.length;
        // a big backward jump is a reset/teleport (race distance only ever
        // climbs while driving) — drop the stale trace so it can't poison gaps
        if (n > 0 && c.raceDist < tr.d[n - 1] - RESET_JUMP) {
          tr.t.length = 0;
          tr.d.length = 0;
          tr.emaInit = false;
        }
        if (tr.t.length === 0 || now - tr.t[tr.t.length - 1] >= SAMPLE_MS) {
          tr.t.push(now);
          tr.d.push(c.raceDist);
          let cut = 0;
          while (cut < tr.t.length && tr.t[cut] < now - HISTORY_MS) cut++;
          if (cut > 0) {
            tr.t.splice(0, cut);
            tr.d.splice(0, cut);
          }
        }
      }
    }
    // prune ids that vanished this frame (player left)
    for (const [id, tr] of this.traces) {
      if (tr.seen !== this.frame) this.traces.delete(id);
    }

    // 2. order: finished first (by finish order), then racers by race distance
    const ordered = cars.filter((c) => c.active).slice();
    ordered.sort((a, b) => {
      if (a.finished && b.finished) {
        return this.finishOrder.get(a.id)! - this.finishOrder.get(b.id)!;
      }
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.raceDist - a.raceDist || (a.id < b.id ? -1 : 1);
    });

    // 3. build rows, each with its interval to the car directly ahead
    const rows: TowerRow[] = [];
    for (let i = 0; i < ordered.length; i++) {
      const c = ordered[i];
      let kind: TowerKind;
      let label: string;

      if (c.finished) {
        kind = "fin";
        label = "FIN";
      } else if (c.lap === 0) {
        kind = "pre";
        label = "—";
      } else if (i === 0) {
        kind = "leader";
        label = "";
      } else {
        const ahead = ordered[i - 1];
        const dGap = Math.max(0, ahead.raceDist - c.raceDist);
        const laps = Math.floor(dGap / this.trackLength + 1e-6);
        const tr = this.traces.get(c.id)!;
        if (laps >= 1) {
          kind = "laps";
          label = `+${laps} LAP${laps > 1 ? "S" : ""}`;
          tr.emaInit = false; // re-arm the EMA for when they unlap
        } else {
          const raw = this.intervalMs(ahead.id, c.id, c.raceDist, dGap, now);
          kind = "interval";
          if (raw === null) {
            // gap not measurable yet (standing start, spin, just reset) — say so
            // honestly rather than smoothing toward a made-up ceiling number
            tr.emaInit = false;
            label = "—";
          } else {
            if (!tr.emaInit) {
              tr.emaMs = raw;
              tr.emaInit = true;
            } else {
              tr.emaMs = lerp(tr.emaMs, raw, damp(EMA_RATE, dt));
            }
            label = formatGap(tr.emaMs);
          }
        }
      }

      rows.push({
        id: c.id,
        pos: i + 1,
        name: c.name,
        color: c.color,
        self: c.self,
        finished: c.finished,
        kind,
        label,
      });
    }
    return rows;
  }

  /**
   * Time gap, ms, between the car ahead and a follower now at `targetD`, or
   * null when it can't be timed reliably (no trace crossing yet AND the
   * follower is too slow for a meaningful closing estimate — i.e. the grid, a
   * spin, or a fresh reset). The caller renders null as "—" rather than a
   * made-up number.
   */
  private intervalMs(
    aheadId: string,
    behindId: string,
    targetD: number,
    dGap: number,
    now: number,
  ): number | null {
    const tr = this.traces.get(aheadId);
    if (tr && tr.d.length >= 2) {
      const ms = timeBack(tr, targetD, now);
      if (ms !== null) return clamp(ms, 0, MAX_GAP_MS);
    }
    // gap is older than the trace window — estimate from the follower's recent
    // closing speed, but only while it's actually moving
    const sp = this.recentSpeed(behindId); // m/s
    if (sp > MIN_SPEED) return clamp((dGap / sp) * 1000, 0, MAX_GAP_MS);
    return null;
  }

  /** closing speed over the most recent ~RECENT_MS of a car's trace, m/s */
  private recentSpeed(id: string): number {
    const tr = this.traces.get(id);
    if (!tr || tr.t.length < 2) return 0;
    const n = tr.t.length;
    const tEnd = tr.t[n - 1];
    let i = n - 1;
    while (i > 0 && tEnd - tr.t[i - 1] <= RECENT_MS) i--;
    const dtS = (tEnd - tr.t[i]) / 1000;
    return dtS > 0 ? (tr.d[n - 1] - tr.d[i]) / dtS : 0;
  }
}

/** find when the trace's distance reached `targetD`; returns now - that time */
function timeBack(tr: Trace, targetD: number, now: number): number | null {
  const { t, d } = tr;
  const n = d.length;
  if (targetD >= d[n - 1]) return 0; // ahead is right here — gap ≈ 0
  // walk back to the most recent forward crossing of targetD
  for (let i = n - 1; i > 0; i--) {
    if (d[i] >= targetD && d[i - 1] <= targetD) {
      const span = d[i] - d[i - 1];
      const f = span > 1e-6 ? (targetD - d[i - 1]) / span : 0;
      const tCross = t[i - 1] + (t[i] - t[i - 1]) * f;
      return now - tCross;
    }
  }
  return null; // older than the window we keep
}

/** compact F1-style gap: "+1.234" under a minute, "+1:02.345" beyond */
function formatGap(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return `+${s.toFixed(3)}`;
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  return `+${m}:${rem.toFixed(3).padStart(6, "0")}`;
}
