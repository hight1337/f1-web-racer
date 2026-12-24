import { TEAMS } from '../data/teams';
import { TRACKS } from '../data/tracks';
import { Online, type FinishMessage, type StartMessage } from '../net/online';
import { cleanName } from '../net/proto';
import type { LobbyActions } from '../ui/lobby';
import { saveSettings, type Settings } from './settings';
import { read, write } from './storage';

export interface RoomEvents {
  /** players, settings or the connection changed */ changed(): void;
  start(m: StartMessage): void;
  finished(m: FinishMessage): void;
  leave(): void;
  /** the player pressed something: sound may be turned on now */ touched(): void;
}

function playerName() {
  const saved = read('.name', { v: '' });
  if (saved.v) return saved.v;
  const v = `Racer ${10 + Math.floor(Math.random() * 90)}`;
  write('.name', { v });
  return v;
}
/** the address bar always holds the link that brings a friend here */
function showInAddress(code: string) {
  const u = new URL(location.href);
  if (code) u.searchParams.set('room', code);
  else u.searchParams.delete('room');
  if (u.href !== location.href) history.replaceState(null, '', u);
}

/** Me in a room with friends: the connection, my name and team, and the choices the host makes. */
export class Room {
  readonly net: Online;
  readonly actions: LobbyActions;

  constructor(
    code: string,
    private readonly settings: Settings,
    events: RoomEvents,
  ) {
    const s = settings,
      net = new Online(code, playerName(), s.team, { track: s.track, laps: s.laps, level: s.level, bots: true });
    this.net = net;
    showInAddress(code);
    net.onRoom = events.changed;
    net.onStart = events.start;
    net.onFinish = events.finished;
    this.actions = {
      copyLink: () => this.copyLink(),
      configure: (cfg) => net.send({ t: 'cfg', cfg }),
      changeTeam: (dir) => this.changeTeam(dir),
      rename: (v) => {
        const name = cleanName(v);
        if (!name) return;
        write('.name', { v: name });
        net.send({ t: 'me', name });
      },
      start: () => {
        events.touched();
        net.send({ t: 'start' });
      },
      leave: events.leave,
    };
  }
  get team() {
    return this.net.mine?.team ?? this.settings.team;
  }
  /** the room may ask for a circuit this version of the game does not have */
  static track(id: string) {
    return Object.hasOwn(TRACKS, id) ? id : 'monza';
  }

  private async copyLink() {
    try {
      await navigator.clipboard.writeText(`${location.origin}${location.pathname}?room=${this.net.code}`);
      return true;
    } catch {
      return false;
    }
  }
  /** the next team nobody else has taken */
  private changeTeam(dir: -1 | 1) {
    const { net } = this,
      used = new Set(net.players.filter((p) => p.id !== net.me).map((p) => p.team)),
      mine = this.team;
    let t = mine;
    do t = (t + dir + TEAMS.length) % TEAMS.length;
    while (used.has(t) && t !== mine);
    this.settings.team = t;
    saveSettings(this.settings);
    net.send({ t: 'me', team: t });
  }
  close() {
    this.net.close();
    showInAddress('');
  }
}
