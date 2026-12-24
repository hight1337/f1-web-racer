import engineUrl from './engine.worklet.js?url&no-inline';
/** All sounds are made in code: no samples to load. The engine itself lives in engine.worklet.js */
type Eng = { n: AudioWorkletNode; out: GainNode; tone: BiquadFilterNode; pan: StereoPannerNode; gear: number };
type Bed = { g: GainNode; f: BiquadFilterNode };
export class Sound {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private bus!: GainNode;
  private me: Eng | null = null;
  private others: Eng[] = [];
  private noise!: AudioBuffer;
  private wind!: Bed;
  private skid!: Bed;
  private kerb!: { g: GainNode; o: OscillatorNode };
  private dirt!: Bed;
  volume = 0.7;
  private muted = true;
  private load = 0;
  private popT = 0;
  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const c = (this.ctx = new AudioContext());
    this.master = c.createGain();
    this.master.gain.value = 0;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.ratio.value = 4;
    comp.attack.value = 0.008;
    comp.release.value = 0.2;
    this.master.connect(comp).connect(c.destination);
    const n = (this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)),
      d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // engines go through a short open-air echo so they sit in the scene instead of in the speaker
    this.bus = c.createGain();
    this.bus.connect(this.master);
    const len = Math.round(c.sampleRate * 0.9),
      ir = c.createBuffer(2, len, c.sampleRate);
    for (let q = 0; q < 2; q++) {
      const w = ir.getChannelData(q);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / c.sampleRate;
        lp += (Math.random() * 2 - 1 - lp) * (0.35 * Math.exp(-t * 3) + 0.04);
        w[i] = t < 0.012 ? 0 : lp * Math.exp(-t * 6.5);
      }
    }
    const rev = c.createConvolver(),
      wet = c.createGain();
    rev.buffer = ir;
    wet.gain.value = 0.28;
    this.bus.connect(rev).connect(wet).connect(this.master);
    const bed = (type: BiquadFilterType, f: number, q: number): Bed => {
      const s = c.createBufferSource();
      s.buffer = n;
      s.loop = true;
      const b = c.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      const g = c.createGain();
      g.gain.value = 0;
      s.connect(b).connect(g).connect(this.master);
      s.start(0, Math.random());
      return { g, f: b };
    };
    this.wind = bed('lowpass', 240, 0.3);
    this.skid = bed('bandpass', 620, 1.6);
    this.dirt = bed('lowpass', 260, 0.6);
    const o = c.createOscillator(),
      kl = c.createBiquadFilter(),
      kg = c.createGain();
    o.type = 'triangle';
    o.frequency.value = 40;
    kl.type = 'lowpass';
    kl.frequency.value = 170;
    kg.gain.value = 0;
    o.connect(kl).connect(kg).connect(this.master);
    o.start();
    this.kerb = { g: kg, o };
    c.audioWorklet?.addModule(engineUrl).then(
      () => {
        this.me = this.engine(1);
        for (let i = 0; i < 4; i++) this.others.push(this.engine(i + 2));
      },
      (e: unknown) => console.warn('engine sound is off', e),
    );
  }
  private engine(seed: number): Eng {
    const c = this.ctx!,
      n = new AudioWorkletNode(c, 'engine', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { seed } }),
      low = c.createBiquadFilter(),
      tone = c.createBiquadFilter(),
      out = c.createGain(),
      pan = c.createStereoPanner();
    low.type = 'lowshelf';
    low.frequency.value = 170;
    low.gain.value = 4;
    tone.type = 'lowpass';
    tone.frequency.value = 6000;
    tone.Q.value = 0.4;
    out.gain.value = 0;
    n.connect(low).connect(tone).connect(out).connect(pan).connect(this.bus);
    return { n, out, tone, pan, gear: 1 };
  }
  /** browsers keep sound off until the player touches something */
  resume() {
    void this.ctx?.resume();
  }
  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.08);
  }
  private set(p: AudioParam, v: number, t = 0.03) {
    p.setTargetAtTime(v, this.ctx!.currentTime, t);
  }
  private drive(e: Eng, rpm: number, load: number, gear: number) {
    const p = e.n.parameters,
      t = this.ctx!.currentTime;
    this.set(p.get('rpm')!, rpm, 0.012);
    this.set(p.get('load')!, load, 0.03);
    if (gear !== e.gear) {
      const cut = p.get('cut')!;
      cut.cancelScheduledValues(t);
      if (gear > e.gear) {
        cut.setValueAtTime(0.1, t);
        cut.setValueAtTime(1, t + 0.05);
        e.n.port.postMessage(0.7);
      } else {
        const l = p.get('load')!;
        l.cancelScheduledValues(t);
        l.setValueAtTime(0.75, t);
        l.setTargetAtTime(load, t + 0.07, 0.05);
      }
      e.gear = gear;
    } // upshift: ignition cut; downshift: a throttle blip
  }
  player(s: {
    rpm: number;
    thr: number;
    gear: number;
    speed: number;
    slip: number;
    kerb: number;
    dirt: number;
    cockpit: boolean;
  }) {
    if (!this.ctx || this.muted) return;
    const e = this.me;
    if (e) {
      this.set(e.n.parameters.get('live')!, 1, 0.001);
      this.drive(e, s.rpm, s.thr, s.gear);
      this.set(e.out.gain, 0.62);
      this.set(e.tone.frequency, s.cockpit ? 7500 : 5600);
      if (this.load > 0.6 && s.thr < 0.2) this.popT = 0.7;
      this.load = s.thr;
      if (this.popT > 0) {
        this.popT -= 1 / 60;
        if (s.rpm > 7000 && Math.random() < 0.07) e.n.port.postMessage(0.15 + Math.random() * 0.35);
      }
    }
    const fast = Math.max(0, (s.speed - 45) / 50);
    this.set(this.wind.g.gain, Math.min(0.035, fast * fast * 0.035), 0.2);
    this.set(this.skid.g.gain, Math.min(0.13, s.slip * 0.13), 0.07);
    this.set(this.skid.f.frequency, 560 + s.speed * 3);
    this.set(this.kerb.g.gain, s.kerb * 0.3, 0.03);
    this.set(this.kerb.o.frequency, 24 + s.speed * 0.7);
    this.set(this.dirt.g.gain, s.dirt * 0.5);
  }
  rivals(list: { rpm: number; thr: number; gear: number; d: number; pan: number; dop: number }[]) {
    if (!this.ctx || this.muted) return;
    this.others.forEach((e, i) => {
      const r = list[i],
        live = e.n.parameters.get('live')!;
      if (!r || r.d > 160) {
        this.set(e.out.gain, 0, 0.1);
        live.setValueAtTime(0, this.ctx!.currentTime + 0.6);
        return;
      }
      live.cancelScheduledValues(this.ctx!.currentTime);
      live.setValueAtTime(1, this.ctx!.currentTime);
      this.drive(e, r.rpm * r.dop, r.thr, r.gear);
      this.set(e.out.gain, 0.34 / (1 + (r.d / 8) ** 1.35));
      this.set(e.tone.frequency, 5000 / (1 + r.d / 45));
      this.set(e.pan.pan, r.pan * 0.75, 0.06);
    });
  }
  private env(node: AudioNode, vol: number, dur: number) {
    const c = this.ctx!,
      g = c.createGain(),
      t = c.currentTime;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    node.connect(g).connect(this.master);
  }
  thump(v: number, f: number, dur: number) {
    if (!this.ctx) return;
    const c = this.ctx,
      s = c.createBufferSource(),
      b = c.createBiquadFilter();
    s.buffer = this.noise;
    b.type = 'lowpass';
    b.frequency.value = f * 3;
    s.connect(b);
    this.env(b, v, dur);
    s.start(0, Math.random());
    s.stop(c.currentTime + dur);
  }
  crash(v: number) {
    if (!this.ctx) return;
    const k = Math.min(1, v / 14);
    this.thump(0.25 + 0.9 * k, 160, 0.16 + 0.25 * k);
    if (v > 2.5) {
      const c = this.ctx,
        s = c.createBufferSource(),
        b = c.createBiquadFilter();
      s.buffer = this.noise;
      b.type = 'bandpass';
      b.frequency.value = 2600;
      b.Q.value = 1.2;
      s.connect(b);
      this.env(b, 0.4 * k, 0.35);
      s.start(0, Math.random());
      s.stop(c.currentTime + 0.4);
    }
  }
  beep(f: number, dur = 0.12, v = 0.16) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    this.env(o, v, dur);
    o.start();
    o.stop(this.ctx.currentTime + dur);
  }
}
