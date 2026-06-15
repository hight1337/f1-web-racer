import type { TouchState } from "../ui/touch";
import type { CarInput } from "./physics";

const STICK_DEADZONE = 0.12;

/**
 * Driving input: keyboard with smoothed steering, merged with the first
 * connected gamepad (left stick = steer, RT/LT = throttle/brake, Y/△ = reset)
 * and, on touch devices, the on-screen {@link TouchControls}.
 */
export class Input {
  private keys = new Set<string>();
  private steer = 0;
  private handlers = new Map<string, () => void>();
  private padResetHeld = false;
  /** observed resting value per trigger — drifting triggers self-calibrate */
  private triggerRest: [number, number] = [1, 1];
  /** on-screen touch controls, if any (null on desktop) */
  private touch: TouchState | null = null;
  enabled = true;
  // free-look orbit (right gamepad stick / right-mouse drag) — not steering
  private lookActive = false;
  private lookX = 0;
  private lookY = 0;

  private onDown = (e: KeyboardEvent) => {
    if (e.repeat) return;
    this.keys.add(e.code);
    const h = this.handlers.get(e.code);
    if (h) h();
    if (
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)
    ) {
      e.preventDefault();
    }
  };
  private onUp = (e: KeyboardEvent) => this.keys.delete(e.code);
  private onBlur = () => {
    this.keys.clear();
    this.lookActive = false;
  };

  // right-mouse drag = free-look; pointer position relative to screen centre
  // drives the orbit (released → eases back to the chase view)
  private onPointerDown = (e: PointerEvent) => {
    if (e.button === 2) {
      this.lookActive = true;
      this.setLook(e);
    }
  };
  private onPointerMove = (e: PointerEvent) => {
    if (this.lookActive) this.setLook(e);
  };
  private onPointerUp = (e: PointerEvent) => {
    if (e.button === 2) this.lookActive = false;
  };
  private onContext = (e: Event) => e.preventDefault();
  private setLook(e: PointerEvent) {
    this.lookX = (e.clientX / window.innerWidth) * 2 - 1;
    this.lookY = (e.clientY / window.innerHeight) * 2 - 1;
  }

  attach() {
    window.addEventListener("keydown", this.onDown);
    window.addEventListener("keyup", this.onUp);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("contextmenu", this.onContext);
  }

  detach() {
    window.removeEventListener("keydown", this.onDown);
    window.removeEventListener("keyup", this.onUp);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("contextmenu", this.onContext);
    this.keys.clear();
    this.handlers.clear();
  }

  /** one-shot key handler (R = reset, M = mute, ...) */
  on(code: string, fn: () => void) {
    this.handlers.set(code, fn);
  }

  /** attach on-screen touch controls as an extra input source */
  setTouch(state: TouchState | null) {
    this.touch = state;
  }

  read(dt: number): CarInput {
    const down = (c: string) => this.keys.has(c);
    const t = this.touch;
    const left = down("KeyA") || down("ArrowLeft") || !!t?.left;
    const right = down("KeyD") || down("ArrowRight") || !!t?.right;
    const target = this.enabled ? (left ? 1 : 0) - (right ? 1 : 0) : 0;

    // ramp toward the target, snap back to center faster
    const rate = target !== 0 ? 5.0 : 7.5;
    const d = target - this.steer;
    const maxStep = rate * dt;
    this.steer += Math.abs(d) <= maxStep ? d : Math.sign(d) * maxStep;

    let throttle = this.enabled && (down("KeyW") || down("ArrowUp")) ? 1 : 0;
    let brake = this.enabled && (down("KeyS") || down("ArrowDown")) ? 1 : 0;
    let steer = this.steer;
    if (this.enabled && t) {
      throttle = Math.max(throttle, t.throttle);
      brake = Math.max(brake, t.brake);
    }

    const pad = this.gamepad();
    if (pad) {
      const stick = pad.axes[0] ?? 0;
      // triggers can rest well above zero (worn springs, drift). Track the
      // lowest value ever seen per trigger as its true zero and rescale —
      // the calibration can only move down, so it self-heals even if the
      // trigger was held when the pad connected.
      const trigger = (b: GamepadButton | undefined, slot: 0 | 1) => {
        const raw = b?.value ?? 0;
        this.triggerRest[slot] = Math.min(this.triggerRest[slot], raw);
        const rest = this.triggerRest[slot];
        const v = (raw - rest - 0.05) / Math.max(0.2, 1 - rest);
        return v > 0 ? Math.min(1, v) : 0;
      };
      if (this.enabled) {
        // stick left is -1; our steer convention is +1 = left
        if (Math.abs(stick) > STICK_DEADZONE) steer = -stick;
        throttle = Math.max(throttle, trigger(pad.buttons[7], 0));
        brake = Math.max(brake, trigger(pad.buttons[6], 1));
      }
      // Y / triangle = reset, edge-triggered
      const resetDown = pad.buttons[3]?.pressed ?? false;
      if (resetDown && !this.padResetHeld) this.handlers.get("KeyR")?.();
      this.padResetHeld = resetDown;
    }

    return { throttle, brake, steer };
  }

  /**
   * Throttle for the standing-start rev-match, read even while driving is
   * disabled (the car is held on the grid). Keyboard is on/off; a gamepad
   * trigger is analog, so a pad can hold a steady mid-rev where the keyboard
   * has to feather. Mirrors read()'s trigger self-calibration.
   */
  rawThrottle(): number {
    let t = this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0;
    if (this.touch?.throttle) t = Math.max(t, this.touch.throttle);
    const pad = this.gamepad();
    const b = pad?.buttons[7];
    if (b) {
      const raw = b.value ?? 0;
      this.triggerRest[0] = Math.min(this.triggerRest[0], raw);
      const rest = this.triggerRest[0];
      const v = (raw - rest - 0.05) / Math.max(0.2, 1 - rest);
      if (v > 0) t = Math.max(t, Math.min(1, v));
    }
    return t;
  }

  /**
   * Free-look orbit input (NOT steering): right gamepad stick, or right-mouse
   * drag on desktop. yaw/pitch in [-1, 1]; (0, 0) = look straight back (chase).
   */
  readLook(): { yaw: number; pitch: number } {
    if (this.lookActive) {
      const c = (n: number) => (n < -1 ? -1 : n > 1 ? 1 : n);
      return { yaw: c(this.lookX), pitch: c(-this.lookY) };
    }
    const pad = this.gamepad();
    if (pad) {
      const rx = pad.axes[2] ?? 0;
      const ry = pad.axes[3] ?? 0;
      if (Math.abs(rx) > STICK_DEADZONE || Math.abs(ry) > STICK_DEADZONE) {
        return { yaw: rx, pitch: -ry };
      }
    }
    return { yaw: 0, pitch: 0 };
  }

  private gamepad(): Gamepad | null {
    if (typeof navigator.getGamepads !== "function") return null;
    for (const p of navigator.getGamepads()) {
      // only trust the standard mapping — on exotic mappings button 7 can be
      // anything, which reads as stuck throttle
      if (p && p.connected && p.mapping === "standard") return p;
    }
    return null;
  }
}
