import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VS = 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const rt = (o: THREE.RenderTargetOptions = {}) =>
  new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, ...o });

/** HDR frame -> bloom chain -> speed blur, tone curve, colour grade */
export class Post {
  private hdr: THREE.WebGLRenderTarget;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private quad = new FullScreenQuad();
  private mDown = new THREE.ShaderMaterial({
    depthTest: false,
    uniforms: { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } },
    vertexShader: VS,
    fragmentShader: `uniform sampler2D t; uniform vec2 px; uniform float first; varying vec2 v;
      vec3 s(vec2 o){ vec3 c = min(texture2D(t, v + o * px).rgb, vec3(40.0)); if (first > 0.5){ float l = max(c.r, max(c.g, c.b)); c *= smoothstep(1.0, 2.6, l) / (1.0 + l * 0.12); } return c; }
      void main(){ vec3 c = s(vec2(0.0)) * 0.25; c += (s(vec2(1,1)) + s(vec2(-1,1)) + s(vec2(1,-1)) + s(vec2(-1,-1))) * 0.125;
        c += (s(vec2(2,0)) + s(vec2(-2,0)) + s(vec2(0,2)) + s(vec2(0,-2))) * 0.0625; gl_FragColor = vec4(c, 1.0); }`,
  });
  private mUp = new THREE.ShaderMaterial({
    depthTest: false,
    uniforms: { t: { value: null }, b: { value: null }, px: { value: new THREE.Vector2() } },
    vertexShader: VS,
    fragmentShader: `uniform sampler2D t, b; uniform vec2 px; varying vec2 v; vec3 s(vec2 o){ return texture2D(t, v + o * px).rgb; }
      void main(){ vec3 c = s(vec2(0)) * 4.0 + (s(vec2(1,0)) + s(vec2(-1,0)) + s(vec2(0,1)) + s(vec2(0,-1))) * 2.0 + s(vec2(1,1)) + s(vec2(-1,1)) + s(vec2(1,-1)) + s(vec2(-1,-1));
        gl_FragColor = vec4(c / 16.0 + texture2D(b, v).rgb, 1.0); }`,
  });
  readonly out = new THREE.ShaderMaterial({
    depthTest: false,
    uniforms: {
      t: { value: null },
      b: { value: null },
      speed: { value: 0 },
      aspect: { value: 1 },
      exposure: { value: 0.98 },
      center: { value: new THREE.Vector2(0.5, 0.56) },
      fade: { value: 1 },
      seed: { value: 0 },
    },
    vertexShader: VS,
    fragmentShader: `uniform sampler2D t, b; uniform float speed, aspect, exposure, fade, seed; uniform vec2 center; varying vec2 v;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
      vec3 curve(vec3 x){ // Hable-like shoulder with a neutral toe, applied so hues do not twist
        float a = max(x.r, max(x.g, x.b)); vec3 r = x / max(a, 1e-4); float m = (a * (2.38 * a + 0.05)) / (a * (2.30 * a + 0.62) + 0.13);
        r = mix(r, vec3(1.0), smoothstep(0.72, 1.35, m) * 0.7 + clamp((a - 3.0) * 0.10, 0.0, 0.5)); 
        vec3 per = (x * (2.38 * x + 0.05)) / (x * (2.30 * x + 0.62) + 0.13); return clamp(mix(r * m, per, 0.6), 0.0, 1.0); }
      void main(){ vec2 d = v - center; d.x *= aspect; float e = smoothstep(0.26, 0.95, length(d)); vec3 c = texture2D(t, v).rgb;
        if (speed > 0.02){ vec2 s = (v - center) * 0.052 * speed * e; float j = h(v * 917.0); c = vec3(0.0); for (int i = 0; i < 7; i++) c += texture2D(t, v - s * ((float(i) + j) / 7.0)).rgb; c /= 7.0; }
        c += texture2D(b, v).rgb * 0.055; c *= exposure; c = curve(c);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(l), c, 1.10); c = mix(c, c * vec3(0.96, 0.99, 1.06), (1.0 - l) * 0.5); c = mix(c, c * vec3(1.03, 1.0, 0.95), l * 0.6);
        c *= 1.0 - 0.20 * smoothstep(0.45, 1.15, length(d)); c = pow(max(c, 0.0), vec3(1.0 / 2.2)); c += (h(v * 311.0) - 0.5) / 255.0; gl_FragColor = vec4(c * fade, 1.0); }`,
  });
  constructor(
    private r: THREE.WebGLRenderer,
    samples: number,
    private bloom = true,
  ) {
    this.hdr = rt({ samples, depthBuffer: true });
    for (let i = 0; i < 6; i++) {
      this.down.push(rt());
      this.up.push(rt());
    }
  }
  setSize(w: number, h: number) {
    this.hdr.setSize(w, h);
    this.out.uniforms.aspect.value = w / h;
    for (let i = 0; i < 6; i++) {
      const k = 2 ** (i + 1);
      for (const t of [this.down[i], this.up[i]]) t.setSize(Math.max(2, (w / k) | 0), Math.max(2, (h / k) | 0));
    }
  }
  private pass(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    this.r.setRenderTarget(to);
    this.quad.render(this.r);
  }
  render(scene: THREE.Scene, cam: THREE.Camera) {
    const r = this.r;
    r.setRenderTarget(this.hdr);
    r.render(scene, cam);
    if (this.bloom) {
      let src = this.hdr.texture;
      const d = this.mDown.uniforms,
        u = this.mUp.uniforms;
      this.down.forEach((t, i) => {
        d.t.value = src;
        d.first.value = i ? 0 : 1;
        d.px.value.set(0.5 / t.width, 0.5 / t.height);
        this.pass(this.mDown, t);
        src = t.texture;
      });
      for (let i = 4; i >= 0; i--) {
        u.t.value = i === 4 ? this.down[5].texture : this.up[i + 1].texture;
        u.b.value = this.down[i].texture;
        u.px.value.set(1 / this.down[i + 1].width, 1 / this.down[i + 1].height);
        this.pass(this.mUp, this.up[i]);
      }
    }
    const o = this.out.uniforms;
    o.t.value = this.hdr.texture;
    o.b.value = this.up[0].texture;
    o.seed.value = Math.random();
    this.pass(this.out, null);
  }
}
