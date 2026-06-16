import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import {
  GO_HOLD_MAX_MS,
  GO_HOLD_MIN_MS,
  NET_SEND_HZ,
  TRACK_MAP,
  type NetCarState,
  type PlayerInfo,
} from "@f1web/shared";
import { EngineAudio } from "../audio/engine";
import { Hud, HudCar } from "../ui/hud";
import { IS_TOUCH, TouchControls } from "../ui/touch";
import { buildCarVisual, CarVisual, CAR_VISUAL_SCALE } from "./carMesh";
import { TireSmoke } from "./effects";
import { ChaseCamera } from "./camera";
import { Input } from "./input";
import { REV_CEIL, REV_IDLE, launchQuality, stepRev } from "./launch";
import { CarSim } from "./physics";
import { RaceTracker } from "./raceTracker";
import { RacingLine } from "./racingLine";
import { RemoteCar } from "./remoteCar";
import { CarProgress, Standings } from "./standings";
import { buildWorld, SUN_DIR, World } from "./scene";
import { Track } from "./track";
import { buildTrackVisual, TrackVisual } from "./trackMesh";

const STEP = 1 / 60;
const WHEEL_R = 0.34;

// one PMREM environment for the whole session — an OUTDOOR sky (matched to the
// real sun direction) so every PBR surface picks up soft blue fill from above
// and warmer light near the horizon. Replaces the old indoor RoomEnvironment,
// whose flat studio grey read wrong on an open-air circuit and only ever
// touched the car (the track/scenery were unlit Lambert).
let envTexture: THREE.Texture | null = null;
function getEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  if (!envTexture) {
    const sky = new Sky();
    sky.scale.setScalar(10000);
    const u = sky.material.uniforms;
    u.turbidity.value = 6;
    u.rayleigh.value = 1.5;
    u.mieCoefficient.value = 0.005;
    u.mieDirectionalG.value = 0.8;
    u.sunPosition.value.copy(SUN_DIR); // same direction as the DirectionalLight
    const skyScene = new THREE.Scene();
    skyScene.add(sky);
    const pmrem = new THREE.PMREMGenerator(renderer);
    envTexture = pmrem.fromScene(skyScene, 0.04).texture;
    pmrem.dispose();
    sky.geometry.dispose();
    (sky.material as THREE.Material).dispose();
  }
  return envTexture;
}
// car-vs-car contact envelope (ellipse in the car's frame): cars are long
// and narrow, so nose-to-tail contact happens much sooner than side-to-side —
// you can race genuinely side by side without phantom collisions
const CONTACT_HALF_LEN = 3.0;
const CONTACT_HALF_WID = 1.9;
// a small skin inflates the envelope so numerical near-misses still latch into
// a contact instead of slipping past (conservative-advancement style)
const CONTACT_SKIN = 0.15;
// car-to-car contact is SWEPT across the tick to defeat tunnelling: at racing
// speed the pair closes several metres per 1/60 s, so a single end-of-tick
// point test can straddle the envelope and miss entirely. We sample the
// relative path at ~half the envelope's narrow axis, capped for cost.
const CONTACT_SUBSTEP_LEN = 0.9; // m of relative travel per swept sample
const CONTACT_MAX_SUBSTEPS = 8;

/** one pooled slot for the per-frame standings feed (fields overwritten) */
function blankProgress(): CarProgress {
  return {
    id: "",
    name: "",
    color: "",
    raceDist: 0,
    lap: 0,
    finished: false,
    self: false,
    active: false,
  };
}

export interface GameConfig {
  renderer: THREE.WebGLRenderer;
  hud: Hud;
  /** on-screen controls for touch devices (shared across sessions) */
  touch?: TouchControls;
  trackId: string;
  laps: number;
  self: PlayerInfo;
  gridIndex: number;
  /** fires once when the local car completes the final lap */
  onSelfFinished?: (totalMs: number, bestLapMs: number) => void;
  /**
   * online: called at an exact NET_SEND_HZ cadence from the fixed physics
   * step (a wall-clock interval would drift and alias against the server's
   * relay tick, which renders as stutter on other screens)
   */
  onSelfState?: (s: NetCarState) => void;
  /** Esc pressed */
  onExit: () => void;
}

/**
 * One running race session (practice or online). Owns the scene, the local
 * car simulation, remote cars, HUD updates and the render loop.
 */
export class Game {
  readonly track: Track;
  private world: World;
  private trackVis: TrackVisual;
  private selfVis: CarVisual;
  private sim: CarSim;
  private tracker: RaceTracker;
  private line: RacingLine;
  private smoke = new TireSmoke();
  private input = new Input();
  private cam = new ChaseCamera();
  private audio = new EngineAudio();
  private remotes = new Map<string, RemoteCar>();
  /** multiplayer timing-tower model (computes live time gaps between cars) */
  private standings: Standings;
  /** reused per-car progress list fed to the standings model each frame */
  private standCars: CarProgress[] = [];

  private raf = 0;
  private lastT = 0;
  private acc = 0;
  private netAccum = 0;
  private started = false;
  private finishedNotified = false;
  /** remotes we're currently touching — full impulse only on contact entry */
  private contacts = new Set<string>();
  /** wall-clock deadline after the first finisher (online races) */
  private finishDeadline: number | null = null;
  private disposed = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private wheelSpin = 0;
  /** reused HUD car list — entries are pooled so render() allocates nothing */
  private hudCars: HudCar[] = [];

  private onResize = () => {
    this.cfg.renderer.setSize(window.innerWidth, window.innerHeight);
    this.cam.resize();
  };
  private audioKickstart = () => this.audio.start();

  constructor(private cfg: GameConfig) {
    this.track = new Track(TRACK_MAP[cfg.trackId]);
    this.world = buildWorld(this.track);
    this.world.scene.environment = getEnvironment(cfg.renderer);
    // The Sky environment is far brighter than the old indoor RoomEnvironment,
    // so a much lower intensity gives the same soft fill without flooding the
    // (deliberately dark) asphalt into pale concrete.
    this.world.scene.environmentIntensity = 0.2;
    this.trackVis = buildTrackVisual(this.track);
    this.world.scene.add(this.trackVis.group);

    this.selfVis = buildCarVisual(cfg.self.color);
    this.world.scene.add(this.selfVis.group);

    this.line = new RacingLine(this.track);
    this.world.scene.add(this.line.base, this.line.ahead);
    this.line.setVisible(localStorage.getItem("f1web.line") !== "0");
    this.world.scene.add(this.smoke.group);

    this.sim = new CarSim(this.track);
    const slot = this.track.gridSlot(cfg.gridIndex);
    this.sim.setPose(slot.x, slot.z, slot.heading);
    this.tracker = new RaceTracker(this.track, cfg.laps, {
      // section bests live only for this race — not persisted across games
      onSection: (split) => cfg.hud.showSectorSplit(split),
    });
    this.standings = new Standings(this.track.length);

    this.input.attach();
    this.input.enabled = false;
    this.input.on("Escape", () => cfg.onExit());
    this.input.on("KeyR", () => this.resetCar());
    this.input.on("KeyM", () => this.audio.toggleMute());
    this.input.on("KeyL", () => this.toggleLine());

    // touch devices: the same controls, driven by on-screen buttons
    if (cfg.touch) {
      this.input.setTouch(cfg.touch.state);
      cfg.touch.setActions({
        reset: () => this.resetCar(),
        line: () => this.toggleLine(),
        mute: () => this.audio.toggleMute(),
        leave: () => cfg.onExit(),
      });
      cfg.touch.setVisible(true);
      document.body.classList.add("racing");
    }

    cfg.hud.setTrack(this.track);
    cfg.hud.setVisible(true);
    cfg.hud.centerText("");

    window.addEventListener("resize", this.onResize);
    // AudioContext needs a user gesture; the first key or touch provides one
    window.addEventListener("keydown", this.audioKickstart, { once: true });
    window.addEventListener("pointerdown", this.audioKickstart, { once: true });
    this.onResize();

    this.cam.snapTo(this.sim.x, this.sim.z, this.sim.heading, this.sim.groundY);
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.tick);

    // debug handle for devtools poking
    (window as unknown as Record<string, unknown>).__game = {
      sim: this.sim,
      track: this.track,
      tracker: this.tracker,
      remotes: this.remotes,
    };
  }

  // ---- remote cars ---------------------------------------------------------

  addRemote(info: PlayerInfo) {
    if (this.remotes.has(info.id) || info.id === this.cfg.self.id) return;
    const rc = new RemoteCar(info, this.track);
    this.remotes.set(info.id, rc);
    this.world.scene.add(rc.visual.group);
  }

  removeRemote(id: string) {
    this.contacts.delete(id);
    const rc = this.remotes.get(id);
    if (!rc) return;
    this.world.scene.remove(rc.visual.group);
    rc.dispose();
    this.remotes.delete(id);
  }

  pushRemoteState(id: string, t: number, s: NetCarState) {
    this.remotes.get(id)?.push(t, s);
  }

  // ---- race control --------------------------------------------------------

  private countdownT0: number | null = null;
  private prepMs = 0;
  private lightsMs = 0;
  /** practice schedules its own randomized lights-out; online waits for "go" */
  private localGoAt: number | null = null;
  /** standing-start rev-match: live revs while the lights are on, x1000 */
  private revRpm = REV_IDLE;
  /** true once the lights are on and revving is live */
  private revActive = false;
  /** throttle held this frame for the rev (also drives the standstill audio) */
  private revThrottle = 0;
  /** solo only: a start sequence deferred until the phone is held landscape */
  private pendingStart: { prepMs: number; lightsMs: number } | null = null;
  private orientationMql: MediaQueryList | null = null;

  /** a touch device held in phone-portrait (where the rotate nudge shows) */
  private needsLandscape(): boolean {
    return (
      IS_TOUCH &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(orientation: portrait) and (max-width: 600px)").matches
    );
  }

  // fires when orientation/size changes while a start is parked — once the
  // phone is landscape, run the full countdown from the top
  private onOrientation = () => {
    if (!this.pendingStart || this.needsLandscape()) return;
    const p = this.pendingStart;
    this.pendingStart = null;
    this.teardownOrientationWatch();
    this.startCountdown(p.prepMs, p.lightsMs, true);
  };

  private teardownOrientationWatch() {
    this.orientationMql?.removeEventListener("change", this.onOrientation);
    this.orientationMql = null;
    window.removeEventListener("resize", this.onOrientation);
  }

  /**
   * Start sequence: a prep window (big on-screen count so everyone settles
   * on the grid), then the 5 red lights, then — after a random hold nobody
   * can anticipate — lights out.
   *
   * Solo races (localGo) parked in phone-portrait wait for landscape before
   * the lights ever start — racing one-handed in portrait isn't playable, so
   * the grid holds until the player rotates. Online can't wait (the rest of
   * the grid is already launching), so it always runs immediately.
   */
  startCountdown(prepMs: number, lightsMs: number, localGo: boolean) {
    if (localGo && this.needsLandscape()) {
      this.pendingStart = { prepMs, lightsMs };
      this.cfg.hud.centerText("");
      this.cfg.hud.setLaunchRev(null);
      if (!this.orientationMql && typeof window.matchMedia === "function") {
        this.orientationMql = window.matchMedia(
          "(orientation: portrait) and (max-width: 600px)",
        );
        this.orientationMql.addEventListener("change", this.onOrientation);
        // some mobile browsers don't fire matchMedia change on rotate — back
        // it up with the resize that always accompanies an orientation flip
        window.addEventListener("resize", this.onOrientation);
      }
      return;
    }
    this.countdownT0 = performance.now();
    this.prepMs = prepMs;
    this.lightsMs = lightsMs;
    // clear any launch dial/flash left over from a previous session's race
    this.revRpm = REV_IDLE;
    this.revActive = false;
    this.cfg.hud.setLaunchRev(null);
    // bring the engine up on the grid so it idles and can be revved on the
    // lights — reaching a race is always a click (menu/lobby), so the audio
    // context is allowed to resume here; the keydown kickstart is the fallback
    this.audio.start();
    if (localGo) {
      const hold =
        GO_HOLD_MIN_MS + Math.random() * (GO_HOLD_MAX_MS - GO_HOLD_MIN_MS);
      this.localGoAt = this.countdownT0 + prepMs + lightsMs + hold;
    }
  }

  private updateCountdown(t: number, dt: number) {
    if (this.countdownT0 === null || this.started) return;
    const elapsed = t - this.countdownT0;
    if (elapsed < this.prepMs) {
      const secs = Math.ceil((this.prepMs - elapsed) / 1000);
      this.cfg.hud.prepBanner(secs);
      this.trackVis.setStartLights(0, false);
      this.revActive = false;
      this.revRpm = REV_IDLE;
      this.revThrottle = 0;
    } else {
      this.cfg.hud.centerText("");
      const lit = Math.min(
        5,
        Math.ceil(((elapsed - this.prepMs) / this.lightsMs) * 5),
      );
      this.trackVis.setStartLights(lit, false);
      // lights are on: build revs and show the launch band on the tach
      this.revActive = true;
      this.revThrottle = this.input.rawThrottle();
      this.revRpm = stepRev(this.revRpm, this.revThrottle, dt);
      this.cfg.hud.setLaunchRev(this.revRpm);
    }
    if (this.localGoAt !== null && t >= this.localGoAt) this.go();
  }

  go() {
    if (this.started || this.disposed) return;
    this.countdownT0 = null;
    this.localGoAt = null;
    this.started = true;
    this.input.enabled = true;

    // lights-out: grade the rev-match and arm the launch boost
    const quality = this.revActive ? launchQuality(this.revRpm) : 0;
    this.sim.triggerLaunch(quality);
    this.revActive = false;
    this.cfg.hud.setLaunchRev(null);

    this.trackVis.setStartLights(5, true);
    this.tracker.go(performance.now(), this.sim.trackIdx, this.sim.progress);
    this.cfg.hud.centerText("GO!", "#21d448");
    this.audio.start();
    this.timers.push(setTimeout(() => this.cfg.hud.centerText(""), 900));
    // the controls hint has done its job on the grid — fade it once underway
    this.timers.push(setTimeout(() => this.cfg.hud.fadeHelp(), 2200));
  }

  getNetState(): NetCarState {
    return {
      ts: Math.round(performance.now()),
      x: round2(this.sim.x),
      z: round2(this.sim.z),
      h: round3(this.sim.heading),
      v: round2(this.sim.vF),
      st: round2(this.sim.steerVis),
      lap: this.tracker.lap,
      prog: Math.round(this.tracker.raceDist),
      fin: this.tracker.finished,
    };
  }

  centerText(text: string, color?: string) {
    this.cfg.hud.centerText(text, color);
  }

  /** someone crossed the line first — show the time left for everyone else */
  startFinishCountdown(ms: number) {
    this.finishDeadline = performance.now() + ms;
  }

  private resetCar() {
    if (!this.started || this.tracker.finished) return;
    const pose = this.track.resetPose(this.sim.x, this.sim.z, this.sim.trackIdx);
    this.sim.setPose(pose.x, pose.z, pose.heading);
    this.tracker.reanchor(pose.idx, performance.now());
  }

  private toggleLine() {
    const v = !this.line.base.visible;
    this.line.setVisible(v);
    localStorage.setItem("f1web.line", v ? "1" : "0");
  }

  // ---- main loop -----------------------------------------------------------

  private tick = (t: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min((t - this.lastT) / 1000, 0.1);
    this.lastT = t;
    this.acc += dt;
    while (this.acc >= STEP) {
      this.fixedStep(performance.now());
      this.acc -= STEP;
    }
    this.render(dt, t);
  };

  private fixedStep(now: number) {
    const input = this.input.read(STEP);
    // pose BEFORE integration — car-to-car contact sweeps the path travelled
    // this tick (see below) rather than only testing the endpoints
    const prevX = this.sim.x;
    const prevZ = this.sim.z;
    this.sim.step(STEP, input);

    // own-state uplink, locked to the simulation clock
    if (this.cfg.onSelfState) {
      this.netAccum += STEP;
      if (this.netAccum >= 1 / NET_SEND_HZ) {
        this.netAccum -= 1 / NET_SEND_HZ;
        this.cfg.onSelfState(this.getNetState());
      }
    }

    // car-to-car contact: an elliptical envelope in our frame (cars are long
    // and narrow, so nose-to-tail contact happens sooner than side-to-side).
    // Two failures made a naive once-per-tick point test let cars pass through
    // each other and collide only sometimes:
    //   1. tunnelling — at racing speed the pair closes several metres per
    //      1/60 s, so both the start- and end-of-tick samples can land OUTSIDE
    //      the envelope while the path between them passed clean through it.
    //      We fix this by SWEEPING the relative path and clamping ourselves to
    //      the first point of contact (continuous collision detection).
    //   2. wrong response — the old code used our absolute world speed, so two
    //      cars pacing each other invented a phantom impulse, and a degenerate
    //      dead-centre overlap was SKIPPED entirely (cars stacked inside one
    //      another). We now resolve with the CLOSING speed between the cars and
    //      always separate, falling back to our heading when the normal is
    //      undefined.
    // Finished cars are ghosts.
    if (!this.tracker.finished) {
      const fx = Math.sin(this.sim.heading);
      const fz = Math.cos(this.sim.heading);
      const lx = fz;
      const lz = -fx;
      const halfLen = CONTACT_HALF_LEN + CONTACT_SKIN;
      const halfWid = CONTACT_HALF_WID + CONTACT_SKIN;
      // normalised ellipse distance² of a centre-to-centre offset, in our frame
      const q2at = (dx: number, dz: number) =>
        ((dx * fx + dz * fz) / halfLen) ** 2 +
        ((dx * lx + dz * lz) / halfWid) ** 2;

      for (const [rcId, rc] of this.remotes) {
        if (!rc.visual.group.visible || rc.fin) continue;

        // both cars' poses at the START of this tick: ours captured pre-step,
        // the remote's reconstructed from its interpolated playback velocity
        const rPrevX = rc.x - rc.vx * STEP;
        const rPrevZ = rc.z - rc.vz * STEP;

        // already overlapping at tick start => SUSTAINED contact (resolve at
        // the end pose, gentle hold). Otherwise sweep the relative path.
        const startInside = q2at(prevX - rPrevX, prevZ - rPrevZ) < 1;
        let cdx = this.sim.x - rc.x;
        let cdz = this.sim.z - rc.z;
        let clampF = 1; // fraction of our tick travel kept before contact
        let hit = startInside;

        if (!startInside) {
          const relDist = Math.hypot(
            this.sim.x - prevX - (rc.x - rPrevX),
            this.sim.z - prevZ - (rc.z - rPrevZ),
          );
          const sub = Math.min(
            CONTACT_MAX_SUBSTEPS,
            Math.max(1, Math.ceil(relDist / CONTACT_SUBSTEP_LEN)),
          );
          for (let s = 1; s <= sub; s++) {
            const f = s / sub;
            const dx =
              prevX + (this.sim.x - prevX) * f - (rPrevX + (rc.x - rPrevX) * f);
            const dz =
              prevZ + (this.sim.z - prevZ) * f - (rPrevZ + (rc.z - rPrevZ) * f);
            if (q2at(dx, dz) < 1) {
              hit = true;
              clampF = f;
              cdx = dx;
              cdz = dz;
              break;
            }
          }
        }

        if (!hit) {
          this.contacts.delete(rcId);
          continue;
        }

        // caught a fast crossing mid-tick: pull back to the contact point so we
        // can't already be sitting on the far side of the other car
        if (!startInside && clampF < 1) {
          this.sim.x = prevX + (this.sim.x - prevX) * clampF;
          this.sim.z = prevZ + (this.sim.z - prevZ) * clampF;
        }

        const isNewContact = !this.contacts.has(rcId);
        this.contacts.add(rcId);

        // contact normal = ellipse gradient at the contact offset. When the
        // centres are ~coincident the gradient is undefined — shove along our
        // nose so a dead-centre overlap still separates (the old code skipped
        // it, leaving cars stacked inside each other).
        let nF = (cdx * fx + cdz * fz) / (halfLen * halfLen);
        let nL = (cdx * lx + cdz * lz) / (halfWid * halfWid);
        let nLen = Math.hypot(nF, nL);
        if (nLen < 1e-4) {
          nF = 1;
          nL = 0;
          nLen = 1;
        }
        nF /= nLen;
        nL /= nLen;
        const nx = fx * nF + lx * nL;
        const nz = fz * nF + lz * nL;

        // positional separation along the contact normal (recompute overlap at
        // the now-clamped pose)
        const q = Math.sqrt(q2at(this.sim.x - rc.x, this.sim.z - rc.z));
        if (q < 1) {
          const pen = (1 - q) * 1.1;
          this.sim.nudge(nx * pen * 0.45, nz * pen * 0.45);
        }

        // momentum exchange uses the CLOSING speed BETWEEN the cars, not our
        // absolute speed, so cars travelling together don't fake an impulse
        const vw = this.sim.velWorld();
        const closing = -((vw.x - rc.vx) * nx + (vw.z - rc.vz) * nz);
        if (closing > 0) {
          // entry: equal masses split the closing speed (we take ~half on a
          // square hit; the other car's client shoves them off with the rest).
          // sustained: a light hold — re-cancelling every step would slam to a
          // stop in ~100 ms.
          const frontal = Math.abs(nF);
          const k = isNewContact ? 0.35 + 0.3 * frontal : 0.03;
          this.sim.applyImpulse(nx * closing * k, nz * closing * k);
          // only a truly violent square impact crumples a little speed
          if (isNewContact && frontal > 0.7 && closing > 12) {
            this.sim.vF *= 0.93;
          }
        }
      }
    }

    const s = this.track.samples[this.sim.trackIdx];
    const vw = this.sim.velWorld();
    this.tracker.update(
      now,
      STEP,
      this.sim.trackIdx,
      vw.x * s.tx + vw.z * s.tz,
      this.sim.progress,
    );

    // tire smoke: wheelspin off the line, lockups, slides, wall grinds
    const speed = Math.abs(this.sim.vF);
    let intensity = 0;
    if (input.throttle > 0.6 && speed > 0.5 && speed < 18 && !this.sim.onRunoff) {
      intensity = Math.max(intensity, 0.9 * (1 - speed / 18)); // launch wheelspin
    }
    // an over-rev launch spins the rears: thick smoke across the whole launch
    const wheelspin = this.sim.launchSpin && speed < 28 && !this.sim.onRunoff;
    if (wheelspin) {
      intensity = Math.max(intensity, 1 - speed / 30);
    }
    if (input.brake > 0.6 && speed > 22) {
      intensity = Math.max(intensity, 0.55); // braking lockup
    }
    intensity = Math.max(intensity, Math.min(1, Math.abs(this.sim.vL) * 0.28)); // slides
    if (this.sim.wallHit > 1) intensity = 1; // impacts
    // off-track verges throw up dust whenever the car is moving over them,
    // tinted to the surface — tan for gravel, dry-green for grass
    let dust = 0xcfcfd2;
    if (this.sim.offTrack && speed > 4) {
      intensity = Math.max(intensity, Math.min(1, speed / 22));
      dust = this.sim.surface === "gravel" ? 0xb39b6e : 0x7c9450;
    }
    if (intensity > 0.12) {
      // emit at both rear wheel contact patches; wheelspin pours smoke at the
      // full spawn rate (other sources stay at the lighter half rate)
      const emitStrength = wheelspin ? intensity : intensity * 0.5;
      const fx = Math.sin(this.sim.heading);
      const fz = Math.cos(this.sim.heading);
      const back = 1.45 * CAR_VISUAL_SCALE;
      const half = 0.8 * CAR_VISUAL_SCALE;
      for (const side of [-1, 1]) {
        this.smoke.emit(
          this.sim.x - fx * back + fz * side * half,
          this.sim.groundY,
          this.sim.z - fz * back - fx * side * half,
          emitStrength,
          STEP,
          dust,
        );
      }
    }

    if (this.tracker.finished && !this.finishedNotified) {
      this.finishedNotified = true;
      this.input.enabled = false;
      this.cfg.hud.centerText("FINISH", "#ffffff");
      this.cfg.onSelfFinished?.(this.tracker.totalMs!, this.tracker.bestLapMs!);
    }
  }

  private render(dt: number, t: number) {
    this.updateCountdown(t, dt);

    // keep the sun's shadow frustum centred on the car so trackside shadows
    // stay crisp around the action (the light direction itself never changes)
    this.world.updateShadow(this.sim.x, this.sim.groundY, this.sim.z);

    // local car visuals: ride the road height and pitch to the slope
    this.selfVis.group.position.set(this.sim.x, this.sim.groundY, this.sim.z);
    this.selfVis.group.rotation.y = this.sim.heading;
    this.selfVis.group.rotation.x = -Math.atan(this.sim.slopeAlongHeading);
    for (const p of this.selfVis.frontPivots) p.rotation.y = this.sim.steerVis * 0.45;
    this.wheelSpin += (this.sim.vF / WHEEL_R) * dt;
    for (const w of this.selfVis.wheels) w.rotation.x = this.wheelSpin;

    this.line.update(this.sim.trackIdx, Math.abs(this.sim.vF));

    this.smoke.update(dt);

    // remote cars (each manages its own clock offset + jitter buffer)
    for (const rc of this.remotes.values()) rc.update(t, dt);

    // look at the road a little up ahead so the camera holds the car over
    // crests and dips instead of pointing at the sky/ground
    const sm = this.track.samples;
    const aheadY = sm[(this.sim.trackIdx + 6) % sm.length].y;
    // lowest bridge deck over the car OR over where the camera sits behind it,
    // so the chase cam ducks through an underpass instead of entering the deck
    const fxh = Math.sin(this.sim.heading);
    const fzh = Math.cos(this.sim.heading);
    const ceiling = Math.min(
      this.track.ceilingAt(this.sim.x, this.sim.z, this.sim.groundY),
      this.track.ceilingAt(
        this.sim.x - fxh * 6.9,
        this.sim.z - fzh * 6.9,
        this.sim.groundY,
      ),
    );
    const look = this.input.readLook();
    this.cam.update(
      dt,
      this.sim.x,
      this.sim.z,
      this.sim.heading,
      Math.abs(this.sim.vF),
      this.sim.groundY,
      aheadY,
      ceiling,
      look.yaw,
      look.pitch,
    );
    if (this.revActive && !this.started) {
      // standstill blip: pitch/brightness track the revs as the needle climbs
      // toward the launch band, volume tracks the throttle
      const rev01 = (this.revRpm - REV_IDLE) / (REV_CEIL - REV_IDLE);
      this.audio.rev(rev01, this.revThrottle);
    } else {
      this.audio.update(this.sim.vF, this.input.enabled ? this.input.read(0).throttle : 0);
    }

    // live position among all cars (race distance from the start line)
    const myProg = this.tracker.raceDist;
    let pos = 1;
    for (const rc of this.remotes.values()) {
      if (rc.prog > myProg) pos++;
    }

    const now = performance.now();
    this.cfg.hud.setFinishCountdown(
      this.finishDeadline !== null
        ? Math.ceil((this.finishDeadline - now) / 1000)
        : null,
    );
    // fill the pooled car list (self first); slots are only allocated until the
    // pool has grown to the field size, then reused every frame
    const cars = this.hudCars;
    let nCars = 0;
    let c = cars[nCars] ?? (cars[nCars] = { x: 0, z: 0, color: "", self: false });
    c.x = this.sim.x;
    c.z = this.sim.z;
    c.color = this.cfg.self.color;
    c.self = true;
    nCars++;
    for (const rc of this.remotes.values()) {
      if (!rc.visual.group.visible) continue;
      c = cars[nCars] ?? (cars[nCars] = { x: 0, z: 0, color: "", self: false });
      c.x = rc.x;
      c.z = rc.z;
      c.color = rc.info.color;
      c.self = false;
      nCars++;
    }
    cars.length = nCars;
    this.cfg.hud.update(
      {
        speedKmh: this.sim.vF * 3.6, // signed: the gauge shows "R" in reverse
        lap: this.tracker.lap,
        totalLaps: this.tracker.totalLaps,
        pos,
        posTotal: this.remotes.size + 1,
        curMs: this.tracker.currentLapMs(now),
        lastMs: this.tracker.lastLapMs,
        bestMs: this.tracker.bestLapMs,
        sector: this.tracker.currentSector + 1,
        sectorMs: this.tracker.currentSectorMs(now),
        wrongWay: this.tracker.wrongWay,
      },
      cars,
    );

    // timing tower: feed every car's race progress to the standings model, which
    // sorts the field and computes the live time interval between each pair
    const sc = this.standCars;
    let nSC = 0;
    let sce =
      sc[nSC] ?? (sc[nSC] = blankProgress());
    sce.id = this.cfg.self.id;
    sce.name = this.cfg.self.name;
    sce.color = this.cfg.self.color;
    sce.raceDist = this.tracker.raceDist;
    sce.lap = this.tracker.lap;
    sce.finished = this.tracker.finished;
    sce.self = true;
    sce.active = true;
    nSC++;
    for (const [id, rc] of this.remotes) {
      sce = sc[nSC] ?? (sc[nSC] = blankProgress());
      sce.id = id;
      sce.name = rc.info.name;
      sce.color = rc.info.color;
      sce.raceDist = rc.prog;
      sce.lap = rc.lap;
      sce.finished = rc.fin;
      sce.self = false;
      sce.active = rc.visual.group.visible;
      nSC++;
    }
    sc.length = nSC;
    const rows = this.standings.update(now, dt, sc);
    this.cfg.hud.setStandings(rows, this.tracker.lap, this.tracker.totalLaps);

    this.cfg.renderer.render(this.world.scene, this.cam.camera);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.timers.forEach(clearTimeout);
    this.teardownOrientationWatch();
    this.input.detach();
    this.input.setTouch(null);
    if (this.cfg.touch) {
      this.cfg.touch.setVisible(false);
      this.cfg.touch.setActions({});
    }
    document.body.classList.remove("racing");
    this.audio.dispose();
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("keydown", this.audioKickstart);
    window.removeEventListener("pointerdown", this.audioKickstart);
    for (const rc of this.remotes.values()) rc.dispose();
    this.remotes.clear();
    this.smoke.dispose();
    this.line.dispose();
    this.selfVis.dispose();
    this.trackVis.dispose();
    this.world.dispose();
    this.cfg.hud.setVisible(false);
    this.cfg.hud.centerText("");
    this.cfg.hud.setFinishCountdown(null);
    this.cfg.hud.setLaunchRev(null);
    // drop the devtools handle so the disposed scene can be collected
    const w = window as unknown as Record<string, unknown>;
    if ((w.__game as { sim?: unknown } | undefined)?.sim === this.sim) {
      delete w.__game;
    }
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
