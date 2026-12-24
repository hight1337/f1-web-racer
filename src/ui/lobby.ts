import { TRACKS } from '../data/tracks';
import { LEVELS } from '../game/settings';
import type { Online } from '../net/online';
import { LAPS, NAME_MAX, type Cfg, type Player } from '../net/proto';
import { button, cycle, el, picker, pickerRow, setText, teamLabel, teamMark } from './dom';

export interface LobbyActions {
  /** false when the browser does not allow it */ copyLink(): Promise<boolean>;
  configure(c: Partial<Cfg>): void;
  changeTeam(dir: -1 | 1): void;
  rename(name: string): void;
  start(): void;
  leave(): void;
}
const COPY = 'Copy invite link',
  NO_BOTS = -1;

/** The room: invite link, who is here, what we race. Only the host sees arrows that change the race. */
export class Lobby {
  readonly root = el('div', 'menu lobby');
  private readonly name = el('input');
  private readonly people = el('div', 'people');
  private readonly note = el('div', 'note');
  private readonly startButton: HTMLButtonElement;
  private readonly team;
  private readonly track;
  private readonly laps;
  private readonly bots;

  constructor(
    private readonly net: Online,
    private readonly act: LobbyActions,
  ) {
    const ids = Object.keys(TRACKS),
      levels = [NO_BOTS, ...LEVELS.keys()];
    this.team = picker('team', act.changeTeam);
    this.track = picker('track', (d) => act.configure({ track: cycle(ids, net.cfg.track, d) }));
    this.laps = pickerRow('Laps', (d) => act.configure({ laps: cycle(LAPS, net.cfg.laps, d) }));
    this.bots = pickerRow('Bots', (d) => {
      const level = cycle(levels, net.cfg.bots ? net.cfg.level : NO_BOTS, d);
      act.configure(level === NO_BOTS ? { bots: false } : { bots: true, level });
    });
    this.startButton = button('go', 'Start race', act.start);
    const copy = button('go second', COPY, async () => {
        copy.textContent = (await act.copyLink()) ? 'Link copied' : 'Copy the address of this page';
        setTimeout(() => setText(copy, COPY), 2200);
      }),
      foot = el('div', 'sub');
    foot.append(button('link cancel', 'Leave', act.leave));
    this.setUpName();
    this.root.append(
      el('h1', '', 'Your room'),
      copy,
      this.people,
      this.team.root,
      this.track.root,
      this.laps.root,
      this.bots.root,
      this.startButton,
      this.note,
      foot,
    );
    this.refresh();
  }

  private setUpName() {
    const n = this.name;
    n.maxLength = NAME_MAX;
    n.spellcheck = false;
    n.autocomplete = 'off';
    n.setAttribute('aria-label', 'Your name');
    n.onblur = () => {
      const v = n.value.trim(),
        now = this.net.mine?.name;
      if (v && v !== now) this.act.rename(v);
      else if (now) n.value = now;
    };
    n.onkeydown = (e) => {
      e.stopPropagation(); // letters typed here must not drive the car
      if (e.key === 'Enter' || e.key === 'Escape') n.blur();
    };
  }

  /** something in the room changed */
  refresh() {
    const { net } = this,
      { cfg, isHost, mine } = net,
      open = net.status === 'open' && !!mine;
    for (const p of [this.track, this.laps, this.bots]) p.root.classList.toggle('fixed', !isHost);
    this.track.value.innerHTML = `<b>${(TRACKS[cfg.track] ?? TRACKS.monza).title}</b>`;
    this.laps.value.innerHTML = `<b>${cfg.laps}</b>`;
    this.bots.value.innerHTML = `<b>${cfg.bots ? LEVELS[cfg.level].name : 'Off'}</b>`;
    this.team.value.innerHTML = teamLabel(mine?.team ?? 0);
    const typing = document.activeElement === this.name;
    this.people.replaceChildren(...net.players.map((p) => this.person(p, typing)));
    if (typing) this.name.focus();
    this.startButton.hidden = open && !isHost;
    this.startButton.disabled = !open || net.stillRacing.length > 0;
    this.note.textContent = this.status(open);
  }
  private person(p: Player, typing: boolean) {
    const row = el('div', 'man'),
      mark = el('i');
    mark.style.background = teamMark(p.team);
    row.append(mark);
    if (p.id === this.net.me) {
      if (!typing) this.name.value = p.name;
      row.append(this.name);
    } else {
      const b = el('b');
      b.textContent = p.name;
      row.append(b);
    }
    row.append(el('em', '', p.racing && !p.done ? 'racing' : p.host ? 'host' : ''));
    return row;
  }
  private status(open: boolean): string {
    const { net } = this;
    if (net.status === 'full') return 'This room is full. Ask for a new link or open your own room.';
    if (net.status === 'elsewhere') return 'This room is open in another tab.';
    if (net.status === 'lost') return 'No connection to the room. Leave and try again.';
    if (!open) return 'Connecting...';
    const [busy] = net.stillRacing;
    if (busy) return `Waiting for ${busy.name} to finish the race`;
    if (!net.isHost) return `${net.host?.name ?? 'The host'} starts the race`;
    return net.players.length < 2 ? 'Send the link to a friend, they join from the browser' : '';
  }
}
