import { RUNOFF, Track } from "./track";

/** a completed timing section, handed to the UI as you cross each sector line */
export interface SectionSplit {
  /** 0-based sector that was just completed */
  sector: number;
  /** time spent in that sector this lap, ms */
  timeMs: number;
  /** signed delta vs your previous best for this sector (ms); null if first */
  delta: number | null;
  /** true if this is a new personal best for the sector */
  best: boolean;
}

export interface RaceTrackerOpts {
  /** fires each time a sector is completed */
  onSection?: (s: SectionSplit) => void;
}

/**
 * Lap/checkpoint logic for one car. Checkpoint gates (sample indices spread
 * around the track) must all be collected before a start-line crossing counts
 * as a completed lap — cutting the track or reversing over the line gains
 * nothing.
 */
export class RaceTracker {
  lap = 0; // 0 before GO, then 1-based
  lastLapMs: number | null = null;
  bestLapMs: number | null = null;
  totalMs: number | null = null;
  finished = false;
  /**
   * Signed race distance from the start line, meters. Starts slightly
   * negative on the grid and grows continuously across laps — this is what
   * live position ordering compares, so a car still on the grid never reads
   * as "almost a lap ahead".
   */
  raceDist = 0;

  /**
   * Best section time per sector (ms) for THIS race only — accumulates across
   * laps so you can chase your own splits, but is never persisted: a fresh game
   * starts with a clean slate (a new tracker, all null).
   */
  readonly bestSectors: (number | null)[];
  /** sector currently being driven (0-based) */
  currentSector = 0;

  private gateHit: boolean[];
  private prevIdx = 0;
  private prevProgress = 0;
  private lapStart = 0;
  private raceStart = 0;
  private wrongWayFor = 0;
  private sectorStartMs = 0;
  /** sectors only time once the start line is first crossed (standing start) */
  private sectorActive = false;
  /** a reset/teleport mid-sector: don't score the section it lands in */
  private sectorDirty = false;

  constructor(
    private track: Track,
    readonly totalLaps: number,
    private opts: RaceTrackerOpts = {},
  ) {
    this.gateHit = new Array(track.gates.length).fill(false);
    this.bestSectors = new Array(track.sectorStart.length).fill(null);
  }

  /** call at lights-out; lap 1 timing starts here (standing start) */
  go(now: number, startIdx: number, startProgress: number) {
    this.lap = 1;
    this.raceStart = now;
    this.lapStart = now;
    this.prevIdx = startIdx;
    this.prevProgress = startProgress;
    // the grid sits just behind the line, i.e. near the end of the loop
    this.raceDist = startProgress - this.track.length;
    // sector timing arms at the first start-line crossing, not on the grid
    this.sectorActive = false;
    this.sectorDirty = false;
    this.currentSector = 0;
  }

  currentLapMs(now: number): number {
    return this.lap > 0 && !this.finished ? now - this.lapStart : 0;
  }

  /** live time in the sector currently being driven, ms */
  currentSectorMs(now: number): number {
    return this.sectorActive && !this.finished ? now - this.sectorStartMs : 0;
  }

  raceMs(now: number): number {
    return this.lap > 0 ? (this.totalMs ?? now - this.raceStart) : 0;
  }

  wrongWay = false;

  update(
    now: number,
    dt: number,
    idx: number,
    velAlongTrack: number,
    progress: number,
  ) {
    if (this.lap === 0 || this.finished) return;

    // accumulate signed distance along the track (wrap-aware)
    const len = this.track.length;
    let d = progress - this.prevProgress;
    if (d > len / 2) d -= len;
    else if (d < -len / 2) d += len;
    this.raceDist += d;
    this.prevProgress = progress;

    const m = this.track.samples.length;
    const dIdx = (idx - this.prevIdx + m) % m;

    // only advance gates while moving forward through the samples
    if (dIdx > 0 && dIdx < m / 2) {
      for (let k = 1; k <= dIdx; k++) {
        const at = (this.prevIdx + k) % m;
        const g = this.track.gates.indexOf(at);
        if (g > 0) this.gateHit[g] = true;
        const sIdx = this.track.sectorStart.indexOf(at);
        if (sIdx >= 0) this.onSectorBoundary(now, sIdx);
        if (at === 0) this.onLineCrossed(now);
      }
      this.prevIdx = idx;
    } else if (dIdx >= m / 2) {
      // moving backwards: just track the index, gates stay as they were
      this.prevIdx = idx;
    }

    this.wrongWayFor = velAlongTrack < -3 ? this.wrongWayFor + dt : 0;
    this.wrongWay = this.wrongWayFor > 1.2;
  }

  /** after a reset teleport, re-anchor without granting gates */
  reanchor(idx: number, now: number) {
    this.prevIdx = idx;
    // the jump breaks the current sector's clock — don't score where it lands,
    // and restart its live timer from the reset point so the readout stays sane
    this.sectorDirty = true;
    this.currentSector = this.track.sectorIndexOf(idx);
    this.sectorStartMs = now;
  }

  /**
   * Cross a sector boundary. Timing arms on the first start-line crossing of
   * the race (so the standing-start roll to the line isn't scored). After that,
   * each boundary closes the current sector, compares it to the personal best
   * and starts the next — unless a mid-sector reset marked it dirty.
   */
  private onSectorBoundary(now: number, sIdx: number) {
    if (!this.sectorActive) {
      if (sIdx === 0) {
        this.sectorActive = true;
        this.currentSector = 0;
        this.sectorStartMs = now;
        this.sectorDirty = false;
      }
      return;
    }

    const completed = this.currentSector;
    const t = now - this.sectorStartMs;
    if (!this.sectorDirty) {
      const prev = this.bestSectors[completed];
      const isBest = prev === null || t < prev;
      if (isBest) this.bestSectors[completed] = t;
      this.opts.onSection?.({
        sector: completed,
        timeMs: t,
        delta: prev === null ? null : t - prev,
        best: isBest,
      });
    }

    this.currentSector = sIdx;
    this.sectorStartMs = now;
    this.sectorDirty = false;
  }

  private onLineCrossed(now: number) {
    const need = this.gateHit.length - 1; // gate 0 is the line itself
    const got = this.gateHit.filter(Boolean).length;
    if (got < need) return; // cut lap / partial lap: doesn't count

    const lapMs = now - this.lapStart;
    this.lastLapMs = lapMs;
    if (this.bestLapMs === null || lapMs < this.bestLapMs) this.bestLapMs = lapMs;
    this.gateHit.fill(false);

    if (this.lap >= this.totalLaps) {
      this.finished = true;
      this.totalMs = now - this.raceStart;
    } else {
      this.lap++;
      this.lapStart = now;
    }
  }
}
