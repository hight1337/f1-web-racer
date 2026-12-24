import type { Nav } from '../game/input';

/** buttons that stand next to each other in one line */
const LINE = /^(sub|bt)$/;

/** Moves through whatever screen is open with a gamepad. A value with arrows on both sides is one stop. */
export class Navigator {
  private selected: HTMLElement | null = null;

  select(e: HTMLElement | null) {
    this.selected?.classList.remove('sel');
    this.selected = e;
    if (!e) return;
    e.classList.add('sel');
    e.scrollIntoView({ block: 'nearest' });
  }
  /** the most useful control of a screen */
  selectFirst(box: HTMLElement) {
    const q = (s: string) => box.querySelector<HTMLElement>(s);
    // a guest cannot change the race: skip what is fixed for them
    this.select(q('.opt:not(.fixed) .pick') ?? q('.go:not([hidden]), .pri'));
  }

  move(box: HTMLElement, n: Nav) {
    if (n === 'cancel') {
      box.querySelector<HTMLElement>('.cancel')?.click();
      return;
    }
    if (!this.selected || !box.contains(this.selected)) {
      this.selectFirst(box);
      if (n !== 'ok' || !this.selected) return;
    }
    if (n === 'ok') this.press(box);
    else if (n === 'left' || n === 'right') this.sideways(box, n === 'left' ? -1 : 1);
    else this.upDown(box, n === 'up' ? -1 : 1);
  }
  private press(box: HTMLElement) {
    const s = this.selected!;
    if (s.classList.contains('pick')) return;
    s.click();
    if (!s.isConnected && box.isConnected) this.selectFirst(box);
  }
  private sideways(box: HTMLElement, dir: -1 | 1) {
    const s = this.selected!;
    if (s.classList.contains('pick')) {
      s.querySelectorAll<HTMLElement>('.arr')[dir < 0 ? 0 : 1].click();
      return;
    }
    const stops = this.stops(box),
      next = stops[stops.indexOf(s) + dir];
    if (this.sameLine(next)) this.select(next);
  }
  private upDown(box: HTMLElement, dir: -1 | 1) {
    const stops = this.stops(box);
    let j = stops.indexOf(this.selected!) + dir;
    while (this.sameLine(stops[j])) j += dir;
    if (stops[j]) this.select(stops[j]);
  }
  private stops(box: HTMLElement) {
    return [...box.querySelectorAll<HTMLElement>('.pick, button:not(.arr)')].filter(
      (e) => e.offsetParent && !e.closest('.fixed') && !(e as HTMLButtonElement).disabled,
    );
  }
  private sameLine(e: HTMLElement | undefined) {
    const line = this.selected?.parentElement;
    return !!e && !!line && e.parentElement === line && LINE.test(line.className);
  }
}
