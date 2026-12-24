import { el } from './dom';

/** what the player holds; gamepads differ in what is printed on their buttons */
export type Device = 'keys' | 'xbox' | 'playstation';
type Does = 'Drive' | 'Steer' | 'Accelerate' | 'Brake' | 'DRS' | 'Camera' | 'Look back' | 'Back to track' | 'Pause';

const CONTROLS: Record<Device, Partial<Record<Does, string[]>>> = {
  keys: {
    Drive: ['↑', '←', '↓', '→'],
    DRS: ['E'],
    Camera: ['C'],
    'Look back': ['B'],
    'Back to track': ['R'],
    Pause: ['Esc'],
  },
  xbox: {
    Steer: ['Left stick'],
    Accelerate: ['RT'],
    Brake: ['LT'],
    DRS: ['A'],
    Camera: ['Y'],
    'Look back': ['B'],
    'Back to track': ['View'],
    Pause: ['Menu'],
  },
  playstation: {
    Steer: ['Left stick'],
    Accelerate: ['R2'],
    Brake: ['L2'],
    DRS: ['✕'],
    Camera: ['△'],
    'Look back': ['○'],
    'Back to track': ['Share'],
    Pause: ['Options'],
  },
};
/** the button to name in a message */
export const buttonFor = (device: Device, what: Does) => CONTROLS[device][what]?.[0] ?? '';

/** corner: beside the menu; middle: under the pause window; side: next to the road during the start */
export type Place = 'corner' | 'middle' | 'side' | null;

/** The list of controls. One for all screens: it only changes its place and follows the device in the player's hands. */
export class ControlsPanel {
  readonly root = el('div', 'keys');

  constructor() {
    this.describe('keys');
    this.place(null);
  }
  describe(device: Device) {
    this.root.innerHTML = Object.entries(CONTROLS[device])
      .map(([what, buttons]) => `<span>${buttons.map((b) => `<kbd>${b}</kbd>`).join('')}${what}</span>`)
      .join('');
  }
  place(where: Place) {
    this.root.hidden = !where;
    if (where) this.root.className = `keys ${where}`;
  }
}
