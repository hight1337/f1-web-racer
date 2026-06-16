import { GEAR_COUNT, engineState } from "../game/engineModel";
import { GREEN_HI, GREEN_LO, PERFECT_HI, PERFECT_LO } from "../game/launch";
import type { SectionSplit } from "../game/raceTracker";
import type { TowerRow } from "../game/standings";
import { Track } from "../game/track";
import { formatTime } from "../game/utils";

/** pooled DOM nodes for one timing-tower row, reused every frame */
interface TowerRowEls {
  root: HTMLDivElement;
  pos: HTMLSpanElement;
  chip: HTMLSpanElement;
  name: HTMLSpanElement;
  gap: HTMLSpanElement;
}

// tachometer dial scaled to the F1 1.6 V6 turbo hybrid: 0-16 (x1000 rpm),
// redline 14.5, the 15k regulation cap sitting at the top of the red
const DIAL_MAX = 16;
const REDLINE = 14.5;
const DIAL_START = (135 * Math.PI) / 180; // lower-left, sweeping clockwise
const DIAL_SWEEP = (270 * Math.PI) / 180;

export interface HudCar {
  x: number;
  z: number;
  color: string;
  self: boolean;
}

export interface HudState {
  speedKmh: number;
  lap: number;
  totalLaps: number;
  pos: number;
  posTotal: number;
  curMs: number;
  lastMs: number | null;
  bestMs: number | null;
  /** 1-based sector currently being driven */
  sector: number;
  /** live time in the current sector, ms */
  sectorMs: number;
  wrongWay: boolean;
}

export class Hud {
  private root = document.getElementById("hud")!;
  private elTopleft = document.getElementById("hud-topleft")!;
  private elPosN = document.getElementById("hud-pos-n")!;
  private elLap = document.getElementById("hud-lap")!;
  private elTower = document.getElementById("hud-tower")!;
  private elTowerLap = document.getElementById("hud-tower-lap")!;
  private elTowerRows = document.getElementById("hud-tower-rows")!;
  private towerPool: TowerRowEls[] = [];
  private elHelp = document.getElementById("hud-help")!;
  private elSpeed = document.getElementById("speed-val")!;
  private speedo = document.getElementById("speedo") as HTMLCanvasElement;
  private spCtx = this.speedo.getContext("2d")!;
  private dialFace: HTMLCanvasElement | null = null;

  constructor() {
    // the dial face caches text; re-render it once webfonts arrive
    document.fonts?.ready.then(() => {
      this.dialFace = null;
    });
  }
  private elCur = document.getElementById("time-cur")!;
  private elLast = document.getElementById("time-last")!;
  private elBest = document.getElementById("time-best")!;
  private elSector = document.getElementById("time-sector")!;
  private elSplit = document.getElementById("hud-split")!;
  private splitTimer: ReturnType<typeof setTimeout> | null = null;
  private elCenter = document.getElementById("hud-center")!;
  private elWrong = document.getElementById("hud-wrongway")!;
  /** standing-start rev for the launch dial; null = normal speed gauge */
  private launchRpm: number | null = null;
  private elFinishCount = document.getElementById("hud-finish-count")!;
  private map = document.getElementById("minimap") as HTMLCanvasElement;
  private mapCtx = this.map.getContext("2d")!;
  private mapBg: HTMLCanvasElement | null = null;
  private mapScale = 1;
  private mapOx = 0;
  private mapOy = 0;

  setVisible(v: boolean) {
    this.root.classList.toggle("hidden", !v);
    if (v) this.elHelp.classList.remove("faded");
    else this.clearSplit();
  }

  /** fade the controls hint out (called shortly after lights-out) */
  fadeHelp() {
    this.elHelp.classList.add("faded");
  }

  /** pre-render the track outline for the minimap */
  setTrack(track: Track) {
    const W = this.map.width;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const s of track.samples) {
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
      minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
    }
    const pad = 14;
    this.mapScale = Math.min(
      (W - pad * 2) / (maxX - minX),
      (W - pad * 2) / (maxZ - minZ),
    );
    this.mapOx = (W - (maxX - minX) * this.mapScale) / 2 - minX * this.mapScale;
    this.mapOy = (W - (maxZ - minZ) * this.mapScale) / 2 - minZ * this.mapScale;

    this.mapBg = document.createElement("canvas");
    this.mapBg.width = W;
    this.mapBg.height = W;
    const c = this.mapBg.getContext("2d")!;
    c.strokeStyle = "rgba(255,255,255,0.85)";
    c.lineWidth = 3;
    c.lineJoin = "round";
    c.beginPath();
    track.samples.forEach((s, i) => {
      const px = s.x * this.mapScale + this.mapOx;
      const py = s.z * this.mapScale + this.mapOy;
      if (i === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    });
    c.closePath();
    c.stroke();
    // start line tick
    const s0 = track.samples[0];
    c.strokeStyle = "#e10600";
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(
      (s0.x - s0.nx * 6) * this.mapScale + this.mapOx,
      (s0.z - s0.nz * 6) * this.mapScale + this.mapOy,
    );
    c.lineTo(
      (s0.x + s0.nx * 6) * this.mapScale + this.mapOx,
      (s0.z + s0.nz * 6) * this.mapScale + this.mapOy,
    );
    c.stroke();
  }

  update(s: HudState, cars: HudCar[]) {
    this.elSpeed.textContent = String(Math.round(Math.abs(s.speedKmh)));
    this.drawSpeedo(s.speedKmh);
    this.elLap.textContent =
      s.lap > 0 ? `LAP ${Math.min(s.lap, s.totalLaps)}/${s.totalLaps}` : "READY";
    // solo (or pre-grid) has no field position — let the lap line carry the
    // card instead of stranding tiny text in a box sized for a big "P1"
    const solo = s.posTotal <= 1;
    this.elTopleft.classList.toggle("solo", solo);
    if (!solo) this.elPosN.textContent = String(s.pos);
    this.elCur.textContent = formatTime(s.curMs);
    this.elLast.textContent = formatTime(s.lastMs);
    this.elBest.textContent = formatTime(s.bestMs);
    this.elSector.textContent = `S${s.sector}  ${formatTime(s.sectorMs)}`;
    this.elWrong.classList.toggle("hidden", !s.wrongWay);
    this.drawMap(cars);
  }

  /**
   * Drive the multiplayer timing tower. `rows` is the full field already
   * sorted by position, each row carrying its interval to the car ahead; pass
   * null (or a one-car field) in solo, which keeps the classic P-card instead.
   * Row nodes are pooled and only their text/colour change, so this is cheap
   * to call every frame.
   */
  setStandings(rows: TowerRow[] | null, lap: number, totalLaps: number) {
    const show = rows !== null && rows.length > 1;
    this.elTower.classList.toggle("hidden", !show);
    // in multiplayer the tower carries the position; hide the big P-card so the
    // two never stack. In solo the tower is hidden and the P-card stays.
    this.elTopleft.classList.toggle("hidden", show);
    if (!show) return;

    this.elTowerLap.textContent =
      lap > 0 ? `LAP ${Math.min(lap, totalLaps)}/${totalLaps}` : "GRID";

    for (let i = this.towerPool.length; i < rows!.length; i++) {
      this.towerPool.push(this.makeTowerRow());
    }
    for (let i = 0; i < this.towerPool.length; i++) {
      const el = this.towerPool[i];
      const r = rows![i];
      if (!r) {
        el.root.classList.add("hidden");
        continue;
      }
      el.root.classList.remove("hidden");
      el.root.className =
        "tw-row" + (r.self ? " self" : "") + (r.finished ? " fin" : "");
      el.pos.textContent = String(r.pos);
      el.chip.style.background = r.color;
      el.name.textContent = r.name;
      el.gap.textContent = r.label;
      el.gap.className = "tw-gap " + r.kind;
    }
  }

  private makeTowerRow(): TowerRowEls {
    const root = document.createElement("div");
    root.className = "tw-row";
    const pos = document.createElement("span");
    pos.className = "tw-pos";
    const chip = document.createElement("span");
    chip.className = "tw-chip";
    const name = document.createElement("span");
    name.className = "tw-name";
    const gap = document.createElement("span");
    gap.className = "tw-gap";
    root.append(pos, chip, name, gap);
    this.elTowerRows.appendChild(root);
    return { root, pos, chip, name, gap };
  }

  /**
   * Flash a section split as you cross a sector line: the delta against your
   * personal best for that sector (green = gained time, red = lost), or the
   * raw time the first time a sector is set. Auto-clears after a few seconds.
   */
  showSectorSplit(s: SectionSplit) {
    let cls = "hud-split";
    let value: string;
    if (s.delta === null) {
      value = formatTime(s.timeMs); // first run for this sector — set the bar
      cls += " neutral";
    } else {
      // F1 split format: signed MM:SS.mmm, minutes always shown (e.g. −00:00.243)
      const sign = s.delta <= 0 ? "−" : "+";
      value = `${sign}${formatTime(Math.abs(s.delta))}`;
      cls += s.delta <= 0 ? " gain" : " loss";
    }
    if (s.best) cls += " best";
    this.elSplit.className = cls;
    this.elSplit.innerHTML =
      `<span class="split-sec">S${s.sector + 1}</span>` +
      `<span class="split-delta">${value}</span>`;
    if (this.splitTimer) clearTimeout(this.splitTimer);
    this.splitTimer = setTimeout(
      () => this.elSplit.classList.add("hidden"),
      3200,
    );
  }

  private clearSplit() {
    if (this.splitTimer) {
      clearTimeout(this.splitTimer);
      this.splitTimer = null;
    }
    this.elSplit.classList.add("hidden");
  }

  /** banner after the first finisher: race ends in N seconds; null hides */
  setFinishCountdown(secondsLeft: number | null) {
    if (secondsLeft === null) {
      this.elFinishCount.classList.add("hidden");
      return;
    }
    const s = Math.max(0, secondsLeft);
    this.elFinishCount.textContent = `RACE ENDS IN 0:${String(s).padStart(2, "0")}`;
    this.elFinishCount.classList.remove("hidden");
    this.elFinishCount.classList.toggle("urgent", s <= 10);
  }

  centerText(text: string, color = "#ffffff") {
    this.elCenter.classList.remove("prep");
    this.elCenter.textContent = text;
    this.elCenter.style.color = color;
    this.elCenter.classList.toggle("hidden", text === "");
  }

  /**
   * Pre-lights grid prep: a labelled "GET READY" with seconds, visually
   * distinct from the lights/GO so nobody mistakes it for the actual start.
   */
  prepBanner(secs: number) {
    this.elCenter.classList.add("prep");
    this.elCenter.style.color = "#ffffff";
    this.elCenter.classList.remove("hidden");
    this.elCenter.innerHTML =
      `<span class="prep-label">GET READY</span>` +
      `<span class="prep-secs">${secs}</span>` +
      `<span class="prep-hint">watch the lights</span>`;
  }

  /** drive the tach as a standing-start launch dial; null = normal gauge */
  setLaunchRev(rpm: number | null) {
    this.launchRpm = rpm;
  }

  // ---- speedometer gauge ---------------------------------------------------

  private drawSpeedo(kmhSigned: number) {
    const W = this.speedo.width;
    const H = this.speedo.height;
    const cx = W / 2;
    const cy = 78;
    const R = 54;
    if (!this.dialFace) this.dialFace = renderDialFace(W, H, cx, cy, R);

    const ctx = this.spCtx;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.dialFace, 0, 0);

    const ms = Math.abs(kmhSigned) / 3.6;
    const es = engineState(ms);
    let rpm: number;
    let needleColor = "#ff2a20";
    if (this.launchRpm !== null) {
      // launch mode: needle is the live rev, with the target band overlaid
      rpm = Math.min(DIAL_MAX, this.launchRpm);
      this.drawLaunchBand(ctx, cx, cy, R);
      needleColor =
        rpm > GREEN_HI ? "#ff2a20" : rpm >= GREEN_LO ? "#21d448" : "#ffffff";
    } else {
      // real revs from the shared engine model (same source the audio screams to)
      rpm = es.rpm / 1000;
    }
    const ang = DIAL_START + (rpm / DIAL_MAX) * DIAL_SWEEP;

    // needle with a soft glow
    ctx.shadowColor = "rgba(225,6,0,0.8)";
    ctx.shadowBlur = 7;
    ctx.strokeStyle = needleColor;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(ang) * 8, cy - Math.sin(ang) * 8);
    ctx.lineTo(cx + Math.cos(ang) * (R - 8), cy + Math.sin(ang) * (R - 8));
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#34343f";
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fill();

    // gear in the dial's free lower wedge
    const gear =
      kmhSigned < -1
        ? "R"
        : ms < 0.6
          ? "N"
          : String(Math.min(GEAR_COUNT, es.gear + 1));
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 21px 'Chakra Petch','Segoe UI',sans-serif";
    ctx.fillText(gear, cx, cy + 38);

    // digital speed in a small pill below the dial
    ctx.fillStyle = "rgba(12,12,18,0.68)";
    ctx.beginPath();
    ctx.roundRect(cx - 46, H - 42, 92, 40, 11);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "italic 900 25px 'Titillium Web','Segoe UI',sans-serif";
    ctx.fillText(String(Math.round(Math.abs(kmhSigned))), cx, H - 16);
    ctx.fillStyle = "#9b9ba6";
    ctx.font = "700 9px 'Chakra Petch','Segoe UI',sans-serif";
    ctx.fillText("KM/H", cx, H - 5);
  }

  /** the launch target arc on the tach: green window, brighter perfect core */
  private drawLaunchBand(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    R: number,
  ) {
    const arc = (lo: number, hi: number, color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        R,
        DIAL_START + (lo / DIAL_MAX) * DIAL_SWEEP,
        DIAL_START + (hi / DIAL_MAX) * DIAL_SWEEP,
      );
      ctx.stroke();
    };
    arc(GREEN_LO, GREEN_HI, "rgba(33,212,72,0.45)", 5);
    arc(PERFECT_LO, PERFECT_HI, "#21d448", 5);
  }

  private drawMap(cars: HudCar[]) {
    if (!this.mapBg) return;
    const ctx = this.mapCtx;
    ctx.clearRect(0, 0, this.map.width, this.map.height);
    ctx.drawImage(this.mapBg, 0, 0);
    for (const car of cars) {
      ctx.beginPath();
      ctx.arc(
        car.x * this.mapScale + this.mapOx,
        car.z * this.mapScale + this.mapOy,
        car.self ? 6 : 4.5,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = car.color;
      if (car.self) {
        ctx.shadowColor = "rgba(255,255,255,0.9)";
        ctx.shadowBlur = 8;
      }
      ctx.fill();
      ctx.shadowBlur = 0;
      if (car.self) {
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }
}

/** static tach face: background, tick marks, labels outside the arc, redline */
function renderDialFace(
  W: number,
  H: number,
  cx: number,
  cy: number,
  R: number,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  // circular dial plate (the glass card behind comes from CSS)
  const plate = ctx.createRadialGradient(cx, cy, 6, cx, cy, R + 20);
  plate.addColorStop(0, "rgba(40,40,56,0.9)");
  plate.addColorStop(0.85, "rgba(16,16,24,0.75)");
  plate.addColorStop(1, "rgba(16,16,24,0)");
  ctx.fillStyle = plate;
  ctx.beginPath();
  ctx.arc(cx, cy, R + 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R + 7, 0, Math.PI * 2);
  ctx.stroke();

  // arc track + redline zone
  ctx.lineWidth = 4;
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.arc(cx, cy, R, DIAL_START, DIAL_START + DIAL_SWEEP);
  ctx.stroke();
  ctx.strokeStyle = "#e10600";
  ctx.beginPath();
  ctx.arc(
    cx,
    cy,
    R,
    DIAL_START + (REDLINE / DIAL_MAX) * DIAL_SWEEP,
    DIAL_START + DIAL_SWEEP,
  );
  ctx.stroke();

  // ticks inside the arc, number labels OUTSIDE it
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let v = 0; v <= DIAL_MAX; v += 1) {
    const ang = DIAL_START + (v / DIAL_MAX) * DIAL_SWEEP;
    const major = v % 2 === 0;
    const r1 = R - (major ? 10 : 6);
    ctx.strokeStyle = major ? "#fff" : "rgba(255,255,255,0.5)";
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
    ctx.lineTo(cx + Math.cos(ang) * (R - 3), cy + Math.sin(ang) * (R - 3));
    ctx.stroke();
    if (major) {
      ctx.fillStyle = v >= REDLINE ? "#ff6b66" : "#cfcfd6";
      ctx.font = "700 10px 'Chakra Petch','Segoe UI',sans-serif";
      ctx.fillText(
        String(v),
        cx + Math.cos(ang) * (R + 13),
        cy + Math.sin(ang) * (R + 13),
      );
    }
  }

  ctx.fillStyle = "#9b9ba6";
  ctx.font = "700 8px 'Chakra Petch','Segoe UI',sans-serif";
  ctx.fillText("RPM x1000", cx, cy - 22);
  return canvas;
}
