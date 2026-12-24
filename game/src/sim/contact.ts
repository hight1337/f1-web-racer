import { HALF_L, HALF_W, IZ, MASS, MID, type Car } from './car';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** two cars touching: separate the boxes, then exchange momentum at the contact */
export function collide(a: Car, b: Car, softA = 0.55, softB = 0.55): number {
  const s1 = Math.sin(a.h),
    c1 = Math.cos(a.h),
    s2 = Math.sin(b.h),
    c2 = Math.cos(b.h),
    ax = a.x + s1 * MID,
    az = a.z + c1 * MID,
    bx = b.x + s2 * MID,
    bz = b.z + c2 * MID,
    dx = bx - ax,
    dz = bz - az;
  if (dx * dx + dz * dz > 30) return 0;
  let best = 1e9,
    nx = 0,
    nz = 0;
  for (const [ux, uz] of [
    [s1, c1],
    [c1, -s1],
    [s2, c2],
    [c2, -s2],
  ]) {
    const ra = HALF_L * Math.abs(ux * s1 + uz * c1) + HALF_W * Math.abs(ux * c1 - uz * s1),
      rb = HALF_L * Math.abs(ux * s2 + uz * c2) + HALF_W * Math.abs(ux * c2 - uz * s2),
      d = dx * ux + dz * uz,
      o = ra + rb - Math.abs(d);
    if (o <= 0) return 0;
    if (o < best) {
      best = o;
      const g = d < 0 ? -1 : 1;
      nx = ux * g;
      nz = uz * g;
    }
  }
  a.x -= nx * best * 0.5;
  a.z -= nz * best * 0.5;
  b.x += nx * best * 0.5;
  b.z += nz * best * 0.5;
  // contact point: average of corners inside the other box, else the midpoint
  let px = 0,
    pz = 0,
    n = 0;
  for (const [p, q] of [
    [a, b],
    [b, a],
  ] as const) {
    const s = Math.sin(p.h),
      c = Math.cos(p.h),
      t = Math.sin(q.h),
      u = Math.cos(q.h);
    for (let k = 0; k < 4; k++) {
      const f = MID + (k < 2 ? HALF_L : -HALF_L),
        l = k & 1 ? -HALF_W : HALF_W,
        X = p.x + s * f + c * l,
        Z = p.z + c * f - s * l,
        ex = X - q.x - t * MID,
        ez = Z - q.z - u * MID;
      if (Math.abs(ex * t + ez * u) < HALF_L + 0.12 && Math.abs(ex * u - ez * t) < HALF_W + 0.12) {
        px += X;
        pz += Z;
        n++;
      }
    }
  }
  if (n) {
    px /= n;
    pz /= n;
  } else {
    px = (ax + bx) / 2;
    pz = (az + bz) / 2;
  }
  const va = a.worldV(),
    vb = b.worldV(),
    rax = px - a.x,
    raz = pz - a.z,
    rbx = px - b.x,
    rbz = pz - b.z,
    vx = vb.x + b.r * rbz - va.x - a.r * raz,
    vz = vb.z - b.r * rbx - va.z + a.r * rax,
    vn = vx * nx + vz * nz;
  if (vn >= 0) return 0.01;
  const ka = raz * nx - rax * nz,
    kb = rbz * nx - rbx * nz,
    j = -(1.1 * vn) / (2 / MASS + ((ka * ka + kb * kb) * 0.55) / IZ),
    ux = -nz,
    uz = nx,
    vt = vx * ux + vz * uz,
    jt = clamp(-vt * MASS * 0.25, -0.12 * j, 0.12 * j);
  // a little of the twist is swallowed by the bodywork so a brush does not become a spin
  const ra0 = a.r,
    rb0 = b.r;
  a.impulse(px, pz, -(nx * j + ux * jt), -(nz * j + uz * jt));
  b.impulse(px, pz, nx * j + ux * jt, nz * j + uz * jt);
  a.r = ra0 + (a.r - ra0) * softA;
  b.r = rb0 + (b.r - rb0) * softB;
  return -vn;
}
