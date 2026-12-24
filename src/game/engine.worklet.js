/**
 * Engine sound, computed live instead of played from a loop.
 * Six cylinders push pressure pulses into two exhaust banks; every bank is a real pipe model
 * (a delay line with a lossy reflection), so the tone keeps its body while the revs move.
 */
export class EngineCore {
  constructor(sr, seed = 1) {
    this.sr = sr * 2;
    this.dt = 1 / this.sr;
    this.seed = seed * 7919 + 13;
    this.phase = 0;
    this.rpm = 4000;
    this.load = 0;
    this.cut = 1;
    this.pop = 0;
    this.tRpm = 4000;
    this.tLoad = 0;
    this.tCut = 1;
    // cylinders are never identical: that is where the growl below the firing note comes from
    this.amp = [1, 0.82, 0.95, 0.78, 1.04, 0.88];
    this.off = [0, 0.01, -0.006, 0.008, 0.004, -0.009];
    this.vary = [1, 1, 1, 1, 1, 1];
    this.last = [0, 0, 0, 0, 0, 0];
    const line = (sec) => ({ b: new Float32Array(Math.max(8, Math.round(sec * this.sr))), i: 0, lp: 0 });
    this.pipes = [line(0.00335), line(0.00372)];
    this.tail = line(0.00171);
    this.air = line(0.0052);
    this.n1 = this.n2 = this.dc = this.px = this.body = this.top = this.top2 = 0;
    this.fir = new Float32Array(32);
    this.fi = 0;
    // half-band low-pass for coming back down from double rate
    this.h = new Float32Array(31);
    let s = 0;
    for (let k = 0; k < 31; k++) {
      const x = k - 15,
        w = 0.42 + 0.5 * Math.cos((Math.PI * x) / 16) + 0.08 * Math.cos((2 * Math.PI * x) / 16);
      s += this.h[k] = (x ? Math.sin(Math.PI * x * 0.46) / (Math.PI * x) : 0.46) * w;
    }
    for (let k = 0; k < 31; k++) this.h[k] /= s;
  }
  rnd() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }
  pipe(p, x, refl, damp) {
    const o = p.b[p.i];
    p.lp += (o - p.lp) * damp;
    p.b[p.i] = x - p.lp * refl;
    p.i = (p.i + 1) % p.b.length;
    return o;
  }
  step() {
    this.rpm += (this.tRpm - this.rpm) * this.dt * 38;
    this.load += (this.tLoad - this.load) * this.dt * 26;
    this.cut += (this.tCut - this.cut) * this.dt * 260;
    const L = this.load * this.cut,
      prev = this.phase;
    this.phase += (this.rpm / 120) * this.dt;
    if (this.phase >= 1) this.phase -= 1;
    const wide = 0.085 - 0.03 * L;
    let a = 0,
      b = 0,
      flow = 0;
    for (let k = 0; k < 6; k++) {
      let q = this.phase - k / 6 - this.off[k];
      q -= Math.floor(q);
      if (q < this.last[k]) this.vary[k] += (0.9 + this.rnd() * 0.2 - this.vary[k]) * 0.6;
      this.last[k] = q;
      if (q < wide * 2.4) {
        const u = q / wide,
          e = u * Math.exp(1 - u) * (1 - u / 2.4),
          v = e * Math.sqrt(e) * this.amp[k] * this.vary[k];
        flow += v;
        if (k & 1) b += v;
        else a += v;
      }
    }
    const nz = this.rnd() * 2 - 1;
    this.n1 += (nz - this.n1) * 0.16;
    this.n2 += (this.n1 - this.n2) * 0.05;
    const hiss = (this.n1 - this.n2) * flow * (0.05 + 0.1 * L);
    if (this.pop > 0.001) this.pop *= 1 - this.dt * 150;
    const g = 0.4 + 0.6 * L,
      crack = this.pop * this.n1 * 1.6;
    const x = this.pipe(this.pipes[0], a * g + hiss + crack, 0.36, 0.55),
      y = this.pipe(this.pipes[1], b * g + hiss * 0.8 + crack, 0.36, 0.5);
    let o = this.pipe(this.tail, x + y * 0.86, 0.26, 0.6);
    this.dc += (o - this.dc) * this.dt * 420;
    o -= this.dc; // no pressure offset
    const edge = o - this.px;
    this.px = o;
    o = o * 0.62 + edge * (2.4 + 4.2 * L); // open pipe end radiates the edges
    this.body += (o - this.body) * this.dt * 1500;
    o += this.body * 0.75;
    const cut = Math.min(1, this.dt * 6.283 * (2100 + 3300 * L));
    this.top += (o - this.top) * cut;
    this.top2 += (this.top - this.top2) * cut;
    o = this.top2;
    const r = this.pipe(this.air, o, 0.12, 0.25);
    return Math.tanh((o * 0.86 + r * 0.24) * (1.5 + 0.9 * L)) * 0.8;
  }
  sample() {
    for (let k = 0; k < 2; k++) {
      this.fir[this.fi] = this.step();
      this.fi = (this.fi + 1) & 31;
    }
    let s = 0;
    for (let k = 0; k < 31; k++) s += this.h[k] * this.fir[(this.fi + k) & 31];
    return s;
  }
}
if (typeof registerProcessor === 'function') {
  registerProcessor(
    'engine',
    class extends AudioWorkletProcessor {
      static get parameterDescriptors() {
        return [
          { name: 'rpm', defaultValue: 4000, automationRate: 'k-rate' },
          { name: 'load', defaultValue: 0, automationRate: 'k-rate' },
          { name: 'cut', defaultValue: 1, automationRate: 'k-rate' },
          { name: 'live', defaultValue: 0, automationRate: 'k-rate' },
        ];
      }
      constructor(o) {
        super();
        this.e = new EngineCore(sampleRate, o.processorOptions?.seed ?? 1);
        this.port.onmessage = (m) => {
          this.e.pop = Math.max(this.e.pop, m.data);
        };
      }
      process(_, out, p) {
        const c = out[0][0],
          e = this.e;
        if (!p.live[0]) return true;
        e.tRpm = p.rpm[0];
        e.tLoad = p.load[0];
        e.tCut = p.cut[0];
        for (let i = 0; i < c.length; i++) c[i] = e.sample();
        return true;
      }
    },
  );
}
