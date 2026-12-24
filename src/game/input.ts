import type { Controls } from '../sim/car';
import type { Device } from '../ui/controls';
export type Action = 'pause' | 'camera' | 'reset' | 'drs';
export type Nav = 'up' | 'down' | 'left' | 'right' | 'ok' | 'cancel';
const KEYS: Record<string, string> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  KeyE: 'drs',
  ShiftRight: 'drs',
  KeyC: 'camera',
  KeyR: 'reset',
  KeyB: 'back',
  Escape: 'pause',
  KeyP: 'pause',
};
/** keyboard and gamepad turned into smooth pedals and steering */
export class Input {
  private down = new Set<string>();
  private st = 0;
  private padPrev: boolean[] = [];
  private rest = [1, 1];
  /** right stick: look around, -1 .. 1 */ readonly glance = { yaw: 0, pitch: 0, back: false };
  pad = false;
  drs = false;
  on: (a: Action) => void = () => {};
  nav: (n: Nav) => void = () => {};
  private dir: Nav | '' = '';
  private dirT = 0;
  constructor() {
    addEventListener('keydown', (e) => {
      const k = KEYS[e.code];
      if (!k || e.ctrlKey || e.metaKey) return;
      if (!(e.target instanceof HTMLButtonElement && k !== 'pause') && k !== 'pause') e.preventDefault();
      if (e.repeat) return;
      this.pad = false;
      this.down.add(k);
      if (k === 'pause' || k === 'camera' || k === 'reset' || k === 'drs') this.on(k);
    });
    addEventListener('keyup', (e) => {
      const k = KEYS[e.code];
      if (k) this.down.delete(k);
    });
    addEventListener('blur', () => this.down.clear());
  }
  /** worn triggers rest above zero: the lowest value ever seen is taken as their real zero */
  private trigger(raw: number, slot: 0 | 1) {
    const z = (this.rest[slot] = Math.min(this.rest[slot], raw)),
      v = (raw - z - 0.05) / Math.max(0.2, 0.95 - z);
    return v > 0 ? Math.min(1, v) : 0;
  }
  private get gamepad() {
    return [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected && p.mapping === 'standard') ?? null;
  }
  /** what to name in hints: a connected gamepad comes first */
  get device(): Device {
    const g = this.gamepad;
    if (!g) return 'keys';
    return /sony|dualshock|dualsense|playstation|054c/i.test(g.id) ? 'playstation' : 'xbox';
  }
  /** once per frame: gamepad buttons, as driving actions or as menu moves */
  poll(dt: number, menu: boolean) {
    const g = this.gamepad;
    if (!g) {
      this.padPrev = [];
      this.dir = '';
      return;
    }
    const b = g.buttons.map((x) => x.pressed),
      prev = this.padPrev,
      hit = (i: number) => b[i] && !prev[i];
    this.padPrev = b;
    if (hit(9)) this.on('pause');
    if (!menu) {
      this.dir = '';
      if (hit(3)) this.on('camera');
      if (hit(8)) this.on('reset');
      if (hit(0) || hit(5)) this.on('drs');
      return;
    }
    const x = g.axes[0] ?? 0,
      y = g.axes[1] ?? 0,
      far = this.dir ? 0.4 : 0.6,
      d: Nav | '' = b[12]
        ? 'up'
        : b[13]
          ? 'down'
          : b[14]
            ? 'left'
            : b[15]
              ? 'right'
              : Math.max(Math.abs(x), Math.abs(y)) < far
                ? ''
                : Math.abs(y) >= Math.abs(x)
                  ? y < 0
                    ? 'up'
                    : 'down'
                  : x < 0
                    ? 'left'
                    : 'right';
    if (d !== this.dir) {
      this.dir = d;
      this.dirT = 0.42;
      if (d) this.nav(d);
    } else if (d && (this.dirT -= dt) < 0) {
      this.dirT = 0.16;
      this.nav(d);
    } // held: repeat
    if (hit(0)) this.nav('ok');
    if (hit(1)) this.nav('cancel');
  }
  /** shake the gamepad: strong is the heavy motor, weak the light one */
  rumble(strong: number, weak: number, ms: number) {
    if (!this.pad) return;
    const a = this.gamepad?.vibrationActuator;
    if (a?.playEffect)
      void a
        .playEffect('dual-rumble', {
          duration: ms,
          strongMagnitude: Math.min(1, strong),
          weakMagnitude: Math.min(1, weak),
        })
        .catch(() => {});
  }
  read(c: Controls, dt: number, speed: number) {
    const d = this.down,
      g = this.gamepad;
    let steer = (d.has('left') ? 1 : 0) - (d.has('right') ? 1 : 0),
      th = d.has('up') ? 1 : 0,
      br = d.has('down') ? 1 : 0;
    this.glance.back = d.has('back');
    if (g) {
      const x = g.axes[0] ?? 0,
        ax = Math.abs(x) < 0.08 ? 0 : ((Math.abs(x) - 0.08) / 0.92) * Math.sign(x),
        rt = this.trigger(g.buttons[7]?.value ?? 0, 0),
        lt = this.trigger(g.buttons[6]?.value ?? 0, 1),
        dz = (q = 0) => (Math.abs(q) < 0.15 ? 0 : (q - Math.sign(q) * 0.15) / 0.85);
      this.glance.yaw = dz(g.axes[2]);
      this.glance.pitch = dz(g.axes[3]);
      if (Math.abs(ax) > 0.05 || rt > 0.05 || lt > 0.05) this.pad = true;
      if (this.pad) {
        steer = -Math.sign(ax) * Math.abs(ax) ** 1.35;
        th = rt;
        br = lt;
        if (g.buttons[1]?.pressed) this.glance.back = true;
      }
    } else {
      this.glance.yaw = this.glance.pitch = 0;
      this.pad = false;
    }
    if (this.pad) this.st += (steer - this.st) * Math.min(1, dt * 28);
    else {
      const quick = 1 / (1 + speed / 75),
        rate = steer === 0 ? 10 : Math.sign(steer) !== Math.sign(this.st) && this.st ? 14 : 11 * quick ** 1.6 + 1.2,
        q = steer - this.st;
      this.st += Math.max(-rate * dt, Math.min(rate * dt, q));
    }
    c.steer = this.st;
    c.throttle = th;
    c.brake = br;
    c.drs = this.drs;
  }
}
