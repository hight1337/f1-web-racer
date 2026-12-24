import { TEAMS } from '../data/teams';
import { LEVELS } from '../game/settings';
import type { Entry, Race } from '../sim/race';
import { button, el, escapeHtml, formatTime, ordinal } from './dom';

export interface PauseActions {
  resume(): void;
  restart(): void;
  exit(): void;
}
/** Windows over the race: the pause menu and the result table. */
export function pauseDialog(act: PauseActions, online: boolean): HTMLElement {
  const root = el('div', 'over'),
    box = el('div', 'box', `<h2>${online ? 'Race menu' : 'Paused'}</h2>`);
  box.append(button('pri cancel', 'Resume', act.resume));
  if (!online) box.append(button('', 'Restart', act.restart));
  box.append(button('', online ? 'Leave race' : 'Main menu', act.exit));
  root.append(box);
  return root;
}

export interface ResultActions {
  again(): void;
  exit(): void;
}
export class Results {
  readonly root = el('div', 'over');
  private readonly title = el('h2');
  private readonly tip = el('p', 'tip');
  private readonly body = el('tbody');
  /** what the table shows now, to redraw it only when somebody else arrives */
  private shown = '';

  constructor(
    private readonly race: Race,
    private readonly names: string[],
    act: ResultActions,
    private readonly online: boolean,
    /** level of the opponents, for the advice under the title */ private readonly level: number,
  ) {
    const box = el('div', 'box wide'),
      table = el(
        'table',
        'num',
        '<thead><tr><th></th><th>Driver</th><th>Team</th><th>Time</th><th>Best lap</th></tr></thead>',
      ),
      buttons = el('div', 'bt');
    table.append(this.body);
    buttons.append(
      button('pri', online ? 'Back to the room' : 'Race again', act.again),
      button('', 'Main menu', act.exit),
    );
    box.append(this.title, this.tip, table, buttons);
    this.root.append(box);
    this.refresh();
  }
  /** the rest of the field keeps arriving while the table is open */
  refresh() {
    const { order, me } = this.race,
      key = order.map((e) => e.id + (e.done ? 'f' : '') + e.penalty).join();
    if (key === this.shown || !me) return;
    this.shown = key;
    this.title.textContent = me.pos === 1 ? 'You won!' : `You finished ${ordinal(me.pos)}`;
    const tip = this.advice(me);
    this.tip.hidden = !tip;
    this.tip.textContent = tip;
    this.body.innerHTML = order.map((e, i) => this.row(e, i)).join('');
  }
  private row(e: Entry, i: number) {
    const total = (q: Entry) => q.done + q.penalty,
      first = this.race.order[0],
      time = !e.done ? 'on track' : i === 0 ? formatTime(total(e)) : '+' + (total(e) - total(first)).toFixed(3),
      penalty = e.penalty ? ` (${e.penalty} s penalty)` : '';
    return `<tr class="${e === this.race.me ? 'me' : ''}"><td>${i + 1}</td><td>${escapeHtml(this.names[e.id])}</td><td>${TEAMS[e.team].name}</td><td>${time}${penalty}</td><td>${formatTime(e.best)}</td></tr>`;
  }
  /** after a race that was no contest: say where to change that */
  private advice(me: Entry) {
    if (this.online) return '';
    const { order, entries, time } = this.race,
      second = order[1],
      level = this.level,
      alone = !!second && time - me.done > 5 && (!second.done || second.done - me.done > 5);
    if (level < LEVELS.length - 1 && me.pos === 1 && alone)
      return `Too easy? Choose ${LEVELS[level + 1].name} opponents in Settings`;
    if (level > 0 && me.pos >= entries.length - 1 && entries.length > 3)
      return `Too fast? Choose ${LEVELS[level - 1].name} opponents in Settings`;
    return '';
  }
}
