import type { Entry, Race } from '../sim/race';
import type { Track } from '../sim/track';
import { accent, el, formatTime, hex, ordinal, outline, setClass, setText, teamMark } from './dom';

export type DrsState = 'off' | 'earned' | 'ready' | 'open';
const DRS_CLASS: Record<DrsState, string> = { off: 'drs', earned: 'drs ok', ready: 'drs use', open: 'drs open' };
const LAMPS = 15,
  ROWS = 3,
  SVG = 'http://www.w3.org/2000/svg';
/** the list of controls stays this long after the start, ms */
const HINT_TIME = 7000;

export interface HudOptions {
  codes: string[];
  /** the race is on: the list of controls may go */ settled(): void;
  /** friends' names need a wider list than three-letter codes */ wide: boolean;
}
interface Row {
  root: HTMLElement;
  place: HTMLElement;
  mark: HTMLElement;
  name: HTMLElement;
  gap: HTMLElement;
  /** the team the mark is painted for */ team: number;
}
const find = (root: Element, selector: string) => root.querySelector<HTMLElement>(selector)!;

/** Everything on screen while driving. Built once per race; `dash` runs every frame, `refresh` about ten times a second. */
export class Hud {
  readonly root = el('div', 'hud');
  private readonly timed: boolean;
  private place: HTMLElement | null = null;
  private readonly lap: HTMLElement;
  private readonly rows: Row[] = [];
  private readonly clock = el('b', 'cur');
  private readonly best = el('b');
  private readonly bestLine = el('div', '', '<span>Best</span>');
  private readonly deltaText = el('p', 'delta');
  private readonly speed: HTMLElement;
  private readonly gear: HTMLElement;
  private readonly drs: HTMLElement;
  private readonly revs: HTMLElement[];
  private readonly dots: SVGCircleElement[] = [];
  private readonly toMap: (x: number, z: number) => readonly [number, number];
  private readonly toasts = el('div', 'toast');
  private readonly gantry = el('div', 'lights', '<i></i>'.repeat(5));
  private readonly alertText = el('div', 'wrong');
  private readonly near: { left: HTMLElement; right: HTMLElement };
  private readonly timers = new Set<number>();

  constructor(
    track: Track,
    private readonly race: Race,
    private readonly o: HudOptions,
  ) {
    this.timed = race.cfg.mode === 'time';
    const tower = el('div', o.wide ? 'tower num named' : 'tower num'),
      head = el('div', 'pos', this.timed ? '<b></b>' : '<strong></strong><b></b>');
    this.lap = find(head, 'b');
    tower.append(head);
    if (!this.timed) {
      this.place = find(head, 'strong');
      for (let i = 0; i < ROWS; i++) tower.append(this.addRow().root);
    }
    const times = el('div', 'times num');
    this.bestLine.append(this.best);
    this.deltaText.hidden = true;
    times.append(this.clock, this.bestLine, this.deltaText);
    const dash = el(
      'div',
      'dash num',
      `<div class="rev">${'<i></i>'.repeat(LAMPS)}</div><div class="sp"><div class="v"><span></span><small>km/h</small></div><div class="g"></div></div><span class="drs">DRS</span>`,
    );
    this.revs = [...dash.querySelectorAll<HTMLElement>('.rev i')];
    this.speed = find(dash, '.v span');
    this.gear = find(dash, '.g');
    this.drs = find(dash, '.drs');
    const map = this.buildMap(track);
    this.toMap = map.toMap;
    this.gantry.hidden = this.timed;
    this.alertText.hidden = true;
    this.near = { left: this.sideArrow('left'), right: this.sideArrow('right') };
    this.root.append(
      tower,
      times,
      dash,
      map.root,
      this.near.left,
      this.near.right,
      this.toasts,
      this.gantry,
      this.alertText,
    );
    if (this.timed) this.later(HINT_TIME, o.settled);
  }

  private addRow(): Row {
    const root = el('div', 'row', '<span></span><i></i><b></b><em></em>'),
      [place, mark, name, gap] = [...root.children] as HTMLElement[],
      row = { root, place, mark, name, gap, team: -1 };
    this.rows.push(row);
    return row;
  }
  private sideArrow(side: 'left' | 'right') {
    const e = el(
      'div',
      'near ' + side[0],
      `<svg viewBox="0 0 24 60" aria-hidden="true"><path d="${side === 'left' ? 'M20 4 6 30l14 26' : 'M4 4l14 26L4 56'}"/></svg>`,
    );
    e.hidden = true;
    return e;
  }
  private buildMap(track: Track) {
    const points = Array.from({ length: Math.ceil(track.n / 6) }, (_, i) => ({ x: track.x[i * 6], z: track.z[i * 6] })),
      { map: toMap, path } = outline(points, 214, 176, 9),
      root = el(
        'div',
        'map',
        `<svg viewBox="0 0 214 176" width="100%" height="100%"><path d="${path}" stroke="rgba(8,10,13,.75)" stroke-width="8"/><path d="${path}" stroke="#eef1f5" stroke-width="3"/></svg>`,
      ),
      svg = root.querySelector('svg')!;
    for (const e of [...this.race.entries].reverse()) {
      const dot = document.createElementNS(SVG, 'circle'),
        me = e === this.race.me;
      dot.setAttribute('r', me ? '6.5' : '4.6');
      dot.setAttribute('fill', hex(accent(e.team)));
      dot.setAttribute('stroke', me ? '#fff' : '#0b0d11');
      dot.setAttribute('stroke-width', me ? '2.2' : '1.2');
      svg.append(dot);
      this.dots[e.id] = dot;
    }
    return { root, toMap };
  }

  // ---------------------------------------------------------------- start lights and messages
  private later(ms: number, f: () => void) {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      f();
    }, ms);
    this.timers.add(id);
  }
  lights(count: number) {
    [...this.gantry.children].forEach((l, i) => setClass(l, i < count ? 'r' : ''));
  }
  lightsOut() {
    this.lights(0);
    this.later(700, () => {
      this.gantry.hidden = true;
    });
    this.later(HINT_TIME, this.o.settled);
  }
  toast(text: string, cls = '', ms = 2600) {
    while (this.toasts.children.length > 1) this.toasts.firstChild!.remove();
    const d = el('div', cls + ' num');
    d.textContent = text;
    this.toasts.append(d);
    this.later(ms, () => d.remove());
  }
  clearToasts() {
    this.toasts.replaceChildren();
  }

  // ---------------------------------------------------------------- numbers
  dash(kmh: number, gear: string, rpm: number, drs: DrsState) {
    setText(this.speed, String(Math.round(kmh)));
    setText(this.gear, gear);
    const lit = Math.round(((rpm - 5200) / 6500) * LAMPS);
    for (let i = 0; i < LAMPS; i++) setClass(this.revs[i], i >= lit ? '' : i < 6 ? 'a' : i < 11 ? 'b' : 'c');
    setClass(this.drs, DRS_CLASS[drs]);
  }
  refresh(alert: string) {
    const { race } = this,
      me = race.me!,
      lap = Math.max(1, me.lap + 1);
    setText(this.lap, this.timed ? `Lap ${lap}` : `Lap ${Math.min(lap, race.cfg.laps)} of ${race.cfg.laps}`);
    setText(this.clock, me.lap < 0 ? '0:00.0' : formatTime(race.time - me.lapStart).slice(0, -2));
    setClass(this.clock, me.valid ? 'cur' : 'cur bad');
    this.bestLine.hidden = !isFinite(me.best);
    setText(this.best, formatTime(me.best));
    this.alertText.hidden = !alert;
    setText(this.alertText, alert);
    if (!this.timed) {
      this.showPlace(me);
      this.showNeighbours(me);
    }
    for (const e of race.entries) {
      const [x, y] = this.toMap(e.car.x, e.car.z);
      this.dots[e.id].setAttribute('cx', x.toFixed(1));
      this.dots[e.id].setAttribute('cy', y.toFixed(1));
    }
  }
  private showPlace(me: Entry) {
    const now = ordinal(me.pos),
      old = this.place!,
      was = old.textContent;
    if (was === now) return;
    // a fresh element starts the flash animation again
    const next = el('strong', !was || !this.race.started ? '' : parseInt(was) > me.pos ? 'up' : 'down', now);
    old.replaceWith(next);
    this.place = next;
  }
  /** only the cars that matter right now: the one ahead, you, the one behind */
  private showNeighbours(me: Entry) {
    const { race } = this,
      top = Math.max(0, Math.min(race.order.length - ROWS, me.pos - 2));
    this.rows.forEach((row, k) => {
      const e = race.order[top + k];
      row.root.hidden = !e;
      if (!e) return;
      setClass(row.root, e === me ? 'row me' : 'row');
      setText(row.place, String(top + k + 1));
      setText(row.name, this.o.codes[e.id]);
      if (row.team !== e.team) {
        row.team = e.team;
        row.mark.style.background = teamMark(e.team);
      }
      let gap = '';
      if (e !== me && race.started)
        gap = e.pos < me.pos ? '-' + race.gapTo(me, e).toFixed(1) : '+' + race.gapTo(e, me).toFixed(1);
      setText(row.gap, gap);
    });
  }
  /** a car hides beside me, out of the camera's sight */
  sides(left: boolean, right: boolean) {
    this.near.left.hidden = !left;
    this.near.right.hidden = !right;
  }
  /** time against the ghost */
  delta(v: number | null) {
    this.deltaText.hidden = v === null;
    if (v === null) return;
    setText(this.deltaText, (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(2));
    setClass(this.deltaText, v <= 0 ? 'delta up' : 'delta down');
  }

  dispose() {
    for (const id of this.timers) clearTimeout(id);
    this.root.remove();
  }
}
