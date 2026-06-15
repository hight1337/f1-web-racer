/**
 * On-screen touch controls for phones and tablets: a left/right steering pair,
 * gas/brake pedals, and a row of secondary action buttons (racing line, mute,
 * reset, leave). The held buttons publish into {@link TouchControls.state},
 * which the {@link Input} reader merges with keyboard/gamepad exactly like
 * another input source — so steering keeps the same smoothing and the rest of
 * the game is unaware touch exists.
 */

/** true on coarse-pointer devices (touchscreens) — desktops never see the UI */
export const IS_TOUCH =
  typeof window !== "undefined" &&
  (window.matchMedia?.("(pointer: coarse)").matches ||
    navigator.maxTouchPoints > 0);

/** live held-button state, polled each physics step by Input */
export interface TouchState {
  left: boolean;
  right: boolean;
  throttle: number;
  brake: number;
}

/** one-shot actions, wired by the running Game to its own handlers */
export interface TouchActions {
  reset?: () => void;
  line?: () => void;
  mute?: () => void;
  leave?: () => void;
}

type HoldCtrl = "left" | "right" | "gas" | "brake";

export class TouchControls {
  readonly state: TouchState = {
    left: false,
    right: false,
    throttle: 0,
    brake: 0,
  };
  private root = document.getElementById("touch-controls")!;
  private actionsEl = document.getElementById("tc-actions")!;
  private actions: TouchActions = {};

  constructor() {
    (["left", "right", "gas", "brake"] as HoldCtrl[]).forEach((c) =>
      this.bindHold(c),
    );

    // the fold-out menu toggle (hamburger ↔ close)
    const toggle = document.getElementById("tc-menu-toggle");
    toggle?.addEventListener("pointerup", (e) => {
      e.preventDefault();
      this.setMenuOpen(!this.actionsEl.classList.contains("open"));
    });
    toggle?.addEventListener("contextmenu", (e) => e.preventDefault());

    this.root.querySelectorAll<HTMLButtonElement>(".tc-mini").forEach((b) => {
      const act = b.dataset.act as keyof TouchActions;
      // fire on release so it reads as a deliberate tap, not a slide-through
      b.addEventListener("pointerup", (e) => {
        e.preventDefault();
        this.actions[act]?.();
        // a choice was made — fold the menu back so it stops eating space
        this.setMenuOpen(false);
      });
      b.addEventListener("contextmenu", (e) => e.preventDefault());
    });
  }

  private setMenuOpen(open: boolean) {
    this.actionsEl.classList.toggle("open", open);
    document
      .getElementById("tc-menu-toggle")
      ?.setAttribute("aria-expanded", String(open));
  }

  /** a press-and-hold button (steer/pedal) that owns one slot of `state` */
  private bindHold(ctrl: HoldCtrl) {
    const el = this.root.querySelector<HTMLButtonElement>(
      `[data-ctrl="${ctrl}"]`,
    );
    if (!el) return;
    const set = (on: boolean) => {
      if (ctrl === "left") this.state.left = on;
      else if (ctrl === "right") this.state.right = on;
      else if (ctrl === "gas") this.state.throttle = on ? 1 : 0;
      else this.state.brake = on ? 1 : 0;
      el.classList.toggle("active", on);
    };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      // capture so a finger that slides off the button still delivers the
      // release here — without this a slide-off would stick the control on
      el.setPointerCapture(e.pointerId);
      set(true);
    });
    const release = (e: PointerEvent) => {
      e.preventDefault();
      set(false);
    };
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  setActions(a: TouchActions) {
    this.actions = a;
  }

  /** show only on touch devices; always clears held state when hidden */
  setVisible(v: boolean) {
    this.root.classList.toggle("hidden", !(v && IS_TOUCH));
    this.setMenuOpen(false);
    if (!v) this.releaseAll();
  }

  private releaseAll() {
    this.state.left = false;
    this.state.right = false;
    this.state.throttle = 0;
    this.state.brake = 0;
    this.root
      .querySelectorAll(".active")
      .forEach((e) => e.classList.remove("active"));
  }
}
