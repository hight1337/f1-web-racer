import { TEAMS } from '../data/teams';
import { TRACKS } from '../data/tracks';
import { LEVELS, type Change, type Settings } from '../game/settings';
import { button, cycle, el, formatTime, outline, picker, pickerRow, teamLabel } from './dom';

export interface MenuActions {
  change: Change;
  start(): void;
  friends(): void;
}
/** a phone or tablet: nothing to steer with unless a gamepad is connected */
const touchOnly = () => matchMedia('(hover: none) and (pointer: coarse)').matches;

/** Main screen: one track, one team, start. Everything else lives in the settings. */
export class Menu {
  readonly root = el('div', 'menu');

  constructor(
    private readonly settings: Settings,
    private readonly best: Record<string, number>,
    private readonly act: MenuActions,
  ) {
    this.home();
  }

  private home() {
    const { settings: s, act } = this,
      ids = Object.keys(TRACKS),
      teams = TEAMS.map((_, i) => i),
      go = (mode: Settings['mode']) => () => {
        act.change('mode', mode);
        act.start();
      };
    const track = picker('track', (d) => {
        act.change('track', cycle(ids, s.track, d));
        show();
      }),
      team = picker('team', (d) => {
        act.change('team', cycle(teams, s.team, d));
        show();
      });
    const show = () => {
      track.value.innerHTML = this.trackLabel();
      team.value.innerHTML = teamLabel(s.team);
    };
    show();
    const more = el('div', 'sub');
    more.append(
      button('link', 'Time trial', go('time')),
      button('link', 'Settings', () => this.options()),
    );
    this.root.className = 'menu';
    this.root.replaceChildren(
      el('h1', '', 'F1 Web Racer'),
      track.root,
      team.root,
      button('go', 'Start race', go('race')),
      button('go second', 'Play with friends', act.friends),
      more,
    );
    if (touchOnly())
      this.root.append(
        el('div', 'note no-pad', 'Connect a keyboard or a gamepad to drive: there are no touch controls yet'),
      );
  }

  private trackLabel() {
    const id = this.settings.track,
      t = TRACKS[id],
      points = t.data.points.filter((_, i) => i % 3 === 0).map((p) => ({ x: p[0], z: -p[1] })),
      { path } = outline(points, 150, 110, 5),
      note = this.best[id] ? 'Best lap ' + formatTime(this.best[id]) : t.place;
    return `<svg class="shape" viewBox="0 0 150 110" aria-hidden="true"><path d="${path}"/></svg><b>${t.title}</b><span class="num">${note}</span>`;
  }

  private options() {
    this.root.className = 'menu opts';
    this.root.replaceChildren(
      el('h1', '', 'Settings'),
      this.option('Laps', 'laps', [
        ['3', 3],
        ['5', 5],
        ['10', 10],
      ]),
      this.option(
        'Opponents',
        'level',
        LEVELS.map((l, i) => [l.name, i]),
      ),
      this.option('Racing line', 'guide', [
        ['Off', 0],
        ['Braking only', 2],
        ['Full', 1],
      ]),
      this.option('Graphics', 'gfx', [
        ['Low', 0],
        ['Medium', 1],
        ['High', 2],
      ]),
      this.option('Sound', 'volume', [
        ['Off', 0],
        ['Quiet', 0.35],
        ['Loud', 0.75],
      ]),
      button('go cancel', 'Done', () => this.home()),
    );
    this.root.scrollTop = 0;
  }
  private option<K extends keyof Settings>(name: string, key: K, items: [string, Settings[K]][]) {
    const values = items.map((i) => i[1]),
      row = pickerRow(name, (d) => {
        this.act.change(key, cycle(values, this.settings[key], d));
        show();
      }),
      show = () => {
        row.value.innerHTML = `<b>${(items.find((i) => i[1] === this.settings[key]) ?? items[0])[0]}</b>`;
      };
    show();
    return row.root;
  }
}
