import {
  IDLE_RPM,
  LIMITER_RPM,
  engineState,
  firingHz,
} from "../game/engineModel";

// Browsers cap the number of AudioContexts per page (~6), so one shared
// context lives for the whole session; each race only creates/destroys its
// own oscillator graph.
let sharedCtx: AudioContext | null = null;
function getContext(): AudioContext | null {
  if (!sharedCtx) {
    try {
      sharedCtx = new AudioContext();
    } catch {
      return null; // no audio available; the game runs silent
    }
  }
  return sharedCtx;
}

/**
 * Harmonic bank for the modern F1 turbo-V6 note. Multipliers are orders of the
 * firing frequency (f0 = rpm/60 * 3). The goal is a rich, full low growl — pure
 * sines sounded thin and nasal ("crying baby"), so the body is built from
 * sawtooth orders for harmonic density, warmed by a waveshaper and tamed by the
 * lowpass. The `rev` coefficients are kept near zero so the timbre stays
 * constant across revs — it must NOT brighten into a shriek as you wind out 7th
 * toward top speed, which was the worst of the annoyance.
 *  - 0.5  sub-octave — chest and rumble, the weight under the note
 *  - 1.0  the firing fundamental, sawtooth for a rich body
 *  - 2.0  fills out the growl
 *  - 3.0  a soft mid edge (triangle, no bloom)
 *  - 4.0  a touch of top sparkle that recedes at high revs (so it never shrills)
 * `base` is the gain floor; `rev` is how much rev01 (0..1) adds to it.
 */
interface Partial {
  mult: number;
  type: OscillatorType;
  base: number;
  rev: number;
  detune: number; // static cents offset for chorus/beating between cylinders
}
const PARTIALS: Partial[] = [
  { mult: 0.5, type: "sine", base: 0.6, rev: -0.1, detune: -4 },
  { mult: 1.0, type: "sawtooth", base: 0.58, rev: 0.0, detune: 3 },
  { mult: 2.0, type: "sawtooth", base: 0.32, rev: 0.05, detune: -2 },
  { mult: 3.0, type: "triangle", base: 0.16, rev: 0.0, detune: 5 },
  { mult: 4.0, type: "sine", base: 0.08, rev: -0.06, detune: -3 },
];

// the highest rpm the standing-start launch blip winds up to, for rev() — a bit
// shy of the limiter so feathering on the grid snarls without hitting the cut
const LAUNCH_TOP_RPM = 14000;

/**
 * Procedural modern F1 power-unit sound — a 1.6 L turbo V6 with MGU-K/MGU-H
 * hybrid. An additive bank of soft sine/triangle harmonics tracks the firing
 * frequency (rpm/60 * 3) through a low lowpass for a muffled growl — not a
 * scream. A faint, breathy turbo/MGU-H whistle whispers in on the power, a
 * touch of induction air fills it out, a 70 Hz square gates the output into a
 * soft stutter on the rev limiter, and gear changes get a brief ignition-cut
 * dip. Starts on first user gesture.
 */
export class EngineAudio {
  private ctx: AudioContext | null = null;
  private oscs: OscillatorNode[] = [];
  private partGains: GainNode[] = [];
  private master!: GainNode; // volume envelope, retargeted every frame
  private cutGain!: GainNode; // brief upshift dips live here, untouched by update
  private limiterGain!: GainNode; // 70 Hz stutter on the limiter
  private shaper!: WaveShaperNode; // soft saturation for warmth/richness
  private filter!: BiquadFilterNode; // master lowpass, opens with revs
  private noiseGain!: GainNode; // induction air
  private noiseBp!: BiquadFilterNode;
  private noise?: AudioBufferSourceNode;
  private turboBp!: BiquadFilterNode; // breathy turbo whoosh (filtered noise)
  private turboGain!: GainNode;
  private limiterLfoDepth!: GainNode;
  private lastGear = -1;
  muted = false;
  private running = false;
  private disposed = false;

  start() {
    if (this.disposed) return;
    if (this.running) {
      this.ctx?.resume();
      return;
    }
    const ctx = getContext();
    if (!ctx) return;
    ctx.resume();
    this.ctx = ctx;

    // --- master chain: filter -> limiter stutter -> master -> cut -> out -----
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.cutGain = ctx.createGain();
    this.cutGain.gain.value = 1;
    this.limiterGain = ctx.createGain();
    this.limiterGain.gain.value = 1;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 600;
    this.filter.Q.value = 0.5;
    // soft saturation warms the bank and adds harmonic density (a fuller, more
    // "engine" tone than bare oscillators); the lowpass after it cleans the fizz
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = makeSaturationCurve(2.2);
    this.shaper.oversample = "2x";
    this.shaper
      .connect(this.filter)
      .connect(this.limiterGain)
      .connect(this.master)
      .connect(this.cutGain)
      .connect(ctx.destination);

    // --- harmonic oscillator bank (summed into the saturating shaper) -------
    for (const p of PARTIALS) {
      const osc = ctx.createOscillator();
      osc.type = p.type;
      osc.detune.value = p.detune;
      const g = ctx.createGain();
      g.gain.value = 0;
      osc.connect(g).connect(this.shaper);
      osc.start();
      this.oscs.push(osc);
      this.partGains.push(g);
    }

    // --- induction air (white noise through a tracking bandpass) ------------
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoise(ctx);
    noise.loop = true;
    this.noiseBp = ctx.createBiquadFilter();
    this.noiseBp.type = "bandpass";
    this.noiseBp.frequency.value = 1400;
    this.noiseBp.Q.value = 0.8;
    this.noiseGain = ctx.createGain();
    this.noiseGain.gain.value = 0;
    noise.connect(this.noiseBp).connect(this.noiseGain).connect(this.limiterGain);
    noise.start();
    this.noise = noise;

    // --- turbo whoosh: a breathy band of filtered NOISE (not a tonal sine —
    // that was the "crying baby" whine), post-lowpass so it keeps its air ----
    this.turboBp = ctx.createBiquadFilter();
    this.turboBp.type = "bandpass";
    this.turboBp.frequency.value = 3200;
    this.turboBp.Q.value = 1.1;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    noise.connect(this.turboBp).connect(this.turboGain).connect(this.limiterGain);

    // --- rev-limiter stutter: a 70 Hz square subtracts from limiterGain.gain -
    // depth 0 normally (gain pinned at 1); update() opens it on the limiter
    const lfo = ctx.createOscillator();
    lfo.type = "square";
    lfo.frequency.value = 70;
    this.limiterLfoDepth = ctx.createGain();
    this.limiterLfoDepth.gain.value = 0;
    lfo.connect(this.limiterLfoDepth).connect(this.limiterGain.gain);
    lfo.start();
    this.oscs.push(lfo); // tracked for teardown

    this.running = true;
  }

  /** driving sound: revs + gear come from the shared engine model */
  update(speed: number, throttle: number) {
    if (!this.running || !this.ctx) return;
    const es = engineState(speed);
    if (this.lastGear >= 0 && es.gear !== this.lastGear) this.shiftCut();
    this.lastGear = es.gear;
    this.setEngine(es.rpm, throttle, es.rev01, es.atLimiter);
  }

  /**
   * Standing-start rev blip while the lights are on. `rev01` is the launch revs
   * normalised 0..1; it maps straight onto the engine note so the grid snarl is
   * the same V10 winding up, just gear-independent. No limiter stutter here.
   */
  rev(rev01: number, throttle: number) {
    if (!this.running || !this.ctx) return;
    const r = Math.max(0, Math.min(1, rev01));
    const rpm = IDLE_RPM + r * (LAUNCH_TOP_RPM - IDLE_RPM);
    const norm = (rpm - IDLE_RPM) / (LIMITER_RPM - IDLE_RPM);
    this.lastGear = -1; // so the first real upshift after GO doesn't false-cut
    this.setEngine(rpm, throttle, norm, false);
  }

  /**
   * Core synth update shared by driving and launch. Tracks the firing frequency
   * across the harmonic bank, holds the timbre roughly constant across revs (so
   * winding out doesn't shrill), nudges the lowpass and the breathy turbo air,
   * and arms the limiter stutter.
   */
  private setEngine(rpm: number, throttle: number, rev01: number, atLimiter: boolean) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const f0 = firingHz(rpm);
    const thr = Math.max(0, Math.min(1, throttle));
    // fullness: on-throttle drives the bank harder (and the shaper saturates
    // more for a fatter tone); trailing throttle eases off for overrun
    const drive = 0.7 + thr * 0.4;

    for (let i = 0; i < PARTIALS.length; i++) {
      const p = PARTIALS[i];
      this.oscs[i].frequency.setTargetAtTime(f0 * p.mult, t, 0.05);
      let g = Math.max(0, p.base + p.rev * rev01) * drive;
      if (p.mult > 1) g *= 0.85 + thr * 0.15; // upper orders lean on throttle
      this.partGains[i].gain.setTargetAtTime(this.muted ? 0 : g, t, 0.06);
    }

    // master lowpass opens only a little with revs and is capped low, so the
    // note stays a warm growl and never opens into a bright, shrill wail
    this.filter.frequency.setTargetAtTime(700 + rev01 * 1300, t, 0.08);

    // induction air rises gently with revs + throttle, tracks the intake band
    this.noiseBp.frequency.setTargetAtTime(1200 + rev01 * 1600, t, 0.1);
    this.noiseGain.gain.setTargetAtTime(this.muted ? 0 : thr * rev01 * 0.02, t, 0.1);

    // turbo whoosh: breathy filtered noise, swells with boost (throttle + revs)
    // and shifts up its band a touch — air, never a tone
    this.turboBp.frequency.setTargetAtTime(2600 + rev01 * 1400, t, 0.12);
    this.turboGain.gain.setTargetAtTime(
      this.muted ? 0 : thr * (0.3 + 0.7 * rev01) * 0.022,
      t,
      0.12,
    );

    // limiter stutter: open the 70 Hz gate depth only while pinned on the cut
    this.limiterLfoDepth.gain.setTargetAtTime(atLimiter && !this.muted ? 0.2 : 0, t, 0.02);

    // overall level: idle hum + throttle + a little more weight at high revs
    const target = this.muted ? 0 : 0.014 + thr * 0.019 + rev01 * 0.005;
    this.master.gain.setTargetAtTime(target, t, 0.1);
  }

  /**
   * Brief ignition cut on a gear change — the F1 "bap" between gears. Lives on
   * its own gain node so the per-frame master envelope in setEngine() can't
   * smooth the dip away.
   */
  private shiftCut() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const g = this.cutGain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(1, t);
    g.linearRampToValueAtTime(0.2, t + 0.02);
    g.linearRampToValueAtTime(1, t + 0.11);
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  /** fade out and tear down this race's oscillator graph */
  dispose() {
    this.disposed = true;
    if (!this.running || !this.ctx) return;
    this.running = false;
    const { master, cutGain, ctx, noise, shaper, turboGain } = this;
    const oscs = this.oscs;
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    setTimeout(() => {
      try {
        for (const o of oscs) {
          o.stop();
          o.disconnect();
        }
        noise?.stop();
        noise?.disconnect();
        shaper.disconnect();
        turboGain.disconnect();
        master.disconnect();
        cutGain.disconnect();
      } catch {
        /* already stopped */
      }
    }, 300);
  }
}

/**
 * A soft tanh saturation curve for the WaveShaper. Gently rounds peaks and adds
 * harmonics for a warmer, fuller "engine" tone instead of bare oscillators;
 * `k` sets the drive (higher = more harmonics/grit).
 */
function makeSaturationCurve(k: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * Float32Array.BYTES_PER_ELEMENT));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}

/** one second of white noise, reused as a looping induction-air bed */
function makeNoise(ctx: AudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}
