import * as THREE from 'three';
/** smoke, dust, sparks and debris in one draw call, plus tyre marks on the road */
export class Fx {
  private N = 900;
  private i = 0;
  private p = new Float32Array(this.N * 3);
  private v = new Float32Array(this.N * 3);
  private c = new Float32Array(this.N * 4);
  private q = new Float32Array(this.N * 4);
  private life = new Float32Array(this.N * 2);
  private grow = new Float32Array(this.N);
  private kind = new Uint8Array(this.N);
  readonly mesh: THREE.InstancedMesh;
  private geo: THREE.PlaneGeometry;
  private MK = 3200;
  private mi = 0;
  private mp: THREE.BufferAttribute;
  private ma: THREE.BufferAttribute;
  private last = new Map<
    number,
    { x: number; y: number; z: number; ox: number; oz: number; a: number; t: number } | null
  >();
  readonly marks: THREE.Mesh;
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  constructor(scene: THREE.Scene) {
    const g = (this.geo = new THREE.PlaneGeometry(1, 1));
    const ia = (n: string, a: Float32Array, k: number) => {
      const b = new THREE.InstancedBufferAttribute(a, k);
      b.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(n, b);
    };
    ia('ip', this.p, 3);
    ia('ic', this.c, 4);
    ia('iq', this.q, 4);
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec3 ip; attribute vec4 ic, iq; varying vec2 u; varying vec4 c; varying float sd, spark; void main(){ u = position.xy * 2.0; c = ic; sd = iq.y; spark = iq.z; vec4 m = viewMatrix * vec4(ip, 1.0); float s = iq.x; vec2 o = position.xy * s; if (spark > 0.5){ vec4 t = projectionMatrix * m; o = vec2(position.x * s * 0.10, position.y * s); float a = iq.w; o = vec2(o.x * cos(a) - o.y * sin(a), o.x * sin(a) + o.y * cos(a)); } else { float a = iq.w; o = vec2(o.x * cos(a) - o.y * sin(a), o.x * sin(a) + o.y * cos(a)); } m.xy += o; gl_Position = projectionMatrix * m; }`,
      fragmentShader: `varying vec2 u; varying vec4 c; varying float sd, spark; float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5); } float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main(){ float r = length(u); if (r > 1.0) discard; if (spark > 0.5){ float a = (1.0 - abs(u.x)) * (1.0 - abs(u.y)) * c.a; gl_FragColor = vec4(c.rgb * a, a * 0.2); return; } float q = n(u * 1.8 + sd) * 0.6 + n(u * 4.3 + sd * 1.7) * 0.4; float a = smoothstep(1.0, 0.15, r + (q - 0.5) * 0.9) * c.a * smoothstep(0.15, 0.65, q + 0.25); vec3 l = c.rgb * (0.72 + 0.5 * (u.y * 0.5 + 0.5) * q + 0.2); gl_FragColor = vec4(l * a, a); }`,
    });
    this.mesh = new THREE.InstancedMesh(g, m, this.N);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
    const mg = new THREE.BufferGeometry();
    this.mp = new THREE.BufferAttribute(new Float32Array(this.MK * 12), 3);
    this.ma = new THREE.BufferAttribute(new Float32Array(this.MK * 4), 1);
    this.mp.setUsage(THREE.DynamicDrawUsage);
    this.ma.setUsage(THREE.DynamicDrawUsage);
    mg.setAttribute('position', this.mp);
    mg.setAttribute('a', this.ma);
    const idx = new Uint32Array(this.MK * 6);
    for (let k = 0; k < this.MK; k++) idx.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4 + 2, k * 4 + 1, k * 4 + 3], k * 6);
    mg.setIndex(new THREE.BufferAttribute(idx, 1));
    this.marks = new THREE.Mesh(
      mg,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        side: THREE.DoubleSide,
        vertexShader:
          'attribute float a; varying float v; void main(){ v = a; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying float v; void main(){ gl_FragColor = vec4(vec3(0.012), v); }',
      }),
    );
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 2;
    scene.add(this.marks);
  }
  private emit(
    k: 0 | 1,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    grow: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ) {
    const i = this.i;
    this.i = (i + 1) % this.N;
    this.p.set([x, y, z], i * 3);
    this.v.set([vx, vy, vz], i * 3);
    this.c.set([r, g, b, a], i * 4);
    this.q.set([size, Math.random() * 40, k, Math.random() * 6.28], i * 4);
    this.life[i * 2] = this.life[i * 2 + 1] = life;
    this.grow[i] = grow;
    this.kind[i] = k;
  }
  smoke(x: number, y: number, z: number, vx: number, vz: number, s: number) {
    const j = () => Math.random() - 0.5,
      l = 1.5;
    this.emit(
      0,
      x + j() * 0.2,
      y + 0.12,
      z + j() * 0.2,
      vx * 0.25 + j() * 1.4,
      0.7 + Math.random() * 0.9,
      vz * 0.25 + j() * 1.4,
      0.7 + Math.random() * 0.8,
      0.45,
      2.6,
      0.72 * l,
      0.73 * l,
      0.76 * l,
      0.22 * s,
    );
  }
  dust(x: number, y: number, z: number, vx: number, vz: number, s: number, grass: boolean) {
    const j = () => Math.random() - 0.5,
      c = grass ? [0.42, 0.38, 0.24] : [0.95, 0.8, 0.6];
    this.emit(
      0,
      x + j() * 0.3,
      y + 0.1,
      z + j() * 0.3,
      vx * 0.35 + j() * 2.5,
      0.9 + Math.random() * 1.8,
      vz * 0.35 + j() * 2.5,
      0.8 + Math.random() * 0.9,
      0.5,
      grass ? 1.9 : 3.0,
      c[0],
      c[1],
      c[2],
      (grass ? 0.2 : 0.36) * s,
    );
  }
  sparks(x: number, y: number, z: number, vx: number, vz: number, n: number, up = 2.5) {
    for (let k = 0; k < n; k++) {
      const j = () => (Math.random() - 0.5) * 5;
      this.emit(
        1,
        x + j() * 0.06,
        y + 0.04,
        z + j() * 0.06,
        vx * (0.55 + Math.random() * 0.35) + j(),
        Math.random() * up + 0.4,
        vz * (0.55 + Math.random() * 0.35) + j(),
        0.25 + Math.random() * 0.45,
        0.08 + Math.random() * 0.14,
        0,
        12,
        5.5,
        1.3,
        1,
      );
    }
  }
  /** lay rubber: id is a stable number for one wheel */
  mark(id: number, x: number, y: number, z: number, h: number, w: number, a: number) {
    const l = this.last.get(id);
    if (a <= 0.02) {
      if (l) this.last.set(id, null);
      return;
    }
    const ox = Math.cos(h) * w,
      oz = -Math.sin(h) * w;
    if (!l) {
      this.last.set(id, { x, y, z, ox, oz, a: 0, t: 0 });
      return;
    }
    const d = (x - l.x) ** 2 + (z - l.z) ** 2;
    if (d < 0.12) return;
    if (d < 30) {
      const k = this.mi;
      this.mi = (k + 1) % this.MK;
      this.mp.array.set(
        [l.x + l.ox, l.y, l.z + l.oz, l.x - l.ox, l.y, l.z - l.oz, x + ox, y, z + oz, x - ox, y, z - oz],
        k * 12,
      );
      this.ma.array.set([l.a, l.a, a, a], k * 4);
      this.mp.addUpdateRange(k * 12, 12);
      this.ma.addUpdateRange(k * 4, 4);
      this.mp.needsUpdate = this.ma.needsUpdate = true;
    }
    Object.assign(l, { x, y, z, ox, oz, a });
  }
  update(dt: number, cam: THREE.Camera) {
    const right = this.right.setFromMatrixColumn(cam.matrixWorld, 0),
      upv = this.up.setFromMatrixColumn(cam.matrixWorld, 1);
    for (let i = 0; i < this.N; i++) {
      const l = this.life;
      if (l[i * 2] <= 0) {
        this.q[i * 4] = 0;
        continue;
      }
      l[i * 2] -= dt;
      const f = Math.max(0, l[i * 2] / l[i * 2 + 1]),
        a = i * 3,
        k = this.kind[i];
      if (k) {
        this.v[a + 1] -= 9.8 * dt;
        const sx = this.v[a] * right.x + this.v[a + 1] * right.y + this.v[a + 2] * right.z,
          sy = this.v[a] * upv.x + this.v[a + 1] * upv.y + this.v[a + 2] * upv.z;
        this.q[i * 4 + 3] = Math.atan2(sy, sx) - Math.PI / 2;
        this.c[i * 4 + 3] = f;
      } else {
        const d = Math.exp(-dt * 1.7);
        this.v[a] *= d;
        this.v[a + 2] *= d;
        this.q[i * 4] += this.grow[i] * dt;
        this.c[i * 4 + 3] *= Math.exp(-dt * (1.2 + 3 * (1 - f)));
        if (f <= 0) this.q[i * 4] = 0;
      }
      for (let j = 0; j < 3; j++) this.p[a + j] += this.v[a + j] * dt;
    }
    for (const n of ['ip', 'ic', 'iq']) this.geo.attributes[n].needsUpdate = true;
  }
  clear() {
    this.life.fill(0);
    this.ma.array.fill(0);
    this.ma.clearUpdateRanges();
    this.ma.needsUpdate = true;
    this.last.clear();
  }
}
