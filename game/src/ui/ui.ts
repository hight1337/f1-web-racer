import type { Nav } from '../game/input';
import type { Settings } from '../game/settings';
import type { Online } from '../net/online';
import type { Race } from '../sim/race';
import type { Track } from '../sim/track';
import { pauseDialog, Results, type PauseActions, type ResultActions } from './dialogs';
import { ControlsPanel, type Device } from './controls';
import { accent, button, el, hex, inkOn } from './dom';
import { Hud, type HudOptions } from './hud';
import { Lobby, type LobbyActions } from './lobby';
import { Menu, type MenuActions } from './menu';
import { Navigator } from './navigator';

/** Decides which screen is up. The screens themselves live in their own files and know nothing about each other. */
export class UI {
  private readonly root = document.getElementById('ui')!;
  private readonly loader = el('div', 'load', 'Preparing the track<div><i></i></div>');
  private readonly nav = new Navigator();
  /** a menu or a room */ private screen: HTMLElement | null = null;
  /** a window over the race */ private dialog: HTMLElement | null = null;
  private lobby: Lobby | null = null;
  private results: Results | null = null;
  /** what is on screen while driving */ hud: Hud | null = null;
  private readonly controls = new ControlsPanel();
  /** the player still learns the controls: list them beside the road */ private teaching = false;
  private teachTimer = 0;
  private held: Device = 'keys';

  constructor() {
    this.root.append(this.loader, this.controls.root);
  }

  // ---------------------------------------------------------------- loading and errors
  loading(share: number) {
    const done = share >= 1;
    this.loader.style.opacity = done ? '0' : '1';
    this.loader.querySelector('i')!.style.transform = `scaleX(${Math.max(0.05, share)})`;
    if (!done) this.loader.hidden = false;
    else
      setTimeout(() => {
        if (this.loader.style.opacity === '0') this.loader.hidden = true;
      }, 500);
  }
  /** the game can not go on */
  failed(title: string, text: string) {
    this.clear();
    this.loader.hidden = true;
    const box = el('div', 'box', `<h2>${title}</h2><p class="tip">${text}</p>`);
    box.append(button('pri', 'Reload', () => location.reload()));
    this.openDialog(el('div', 'over'), box);
  }
  /** the accent colour of all screens */
  theme(team: number) {
    const a = accent(team),
      s = document.documentElement.style;
    s.setProperty('--team', hex(a));
    s.setProperty('--on', inkOn(a));
  }

  // ---------------------------------------------------------------- screens
  showMenu(settings: Settings, best: Record<string, number>, act: MenuActions) {
    this.openScreen(new Menu(settings, best, act).root);
  }
  showLobby(net: Online, act: LobbyActions) {
    const lobby = new Lobby(net, act);
    this.openScreen(lobby.root);
    this.lobby = lobby;
  }
  refreshLobby() {
    this.lobby?.refresh();
  }
  showRace(track: Track, race: Race, o: Omit<HudOptions, 'settled'>, teach: boolean) {
    this.clear();
    this.hud = new Hud(track, race, { ...o, settled: () => this.teach(false) });
    this.root.append(this.hud.root);
    this.teach(teach);
  }
  showPause(act: PauseActions, online: boolean) {
    this.closeDialog();
    this.openDialog(pauseDialog(act, online));
    this.controls.place('middle');
  }
  showResults(race: Race, names: string[], act: ResultActions, online: boolean, level: number) {
    this.closeDialog();
    if (this.hud) this.hud.root.hidden = true;
    const results = new Results(race, names, act, online, level);
    this.openDialog(results.root);
    this.results = results;
  }
  refreshResults() {
    this.results?.refresh();
  }

  private openScreen(e: HTMLElement) {
    this.clear();
    this.screen = e;
    this.root.append(e);
    this.controls.place('corner');
    this.light();
  }
  private openDialog(e: HTMLElement, ...content: HTMLElement[]) {
    e.append(...content);
    this.dialog = e;
    this.root.append(e);
    this.controls.place(null);
    e.querySelector<HTMLElement>('.pri')?.focus({ preventScroll: true });
    this.light();
  }
  closeDialog() {
    this.dialog?.remove();
    this.dialog = this.results = null;
    this.controls.place(this.screen ? 'corner' : this.teaching ? 'side' : null);
  }
  private clear() {
    this.screen?.remove();
    this.hud?.dispose();
    this.screen = this.lobby = this.hud = null;
    this.teaching = false;
    this.closeDialog();
  }

  // ---------------------------------------------------------------- controls
  get device() {
    return this.held;
  }
  /** a gamepad was plugged in or pulled out: every hint names the right buttons at once */
  set device(d: Device) {
    if (d === this.held) return;
    this.held = d;
    this.root.classList.toggle('pad', this.hasPad);
    this.controls.describe(d);
    if (!this.hud || this.results) return;
    this.teach(true);
    this.teachTimer = window.setTimeout(() => this.teach(false), 6000);
  }
  private get hasPad() {
    return this.held !== 'keys';
  }
  private teach(on: boolean) {
    clearTimeout(this.teachTimer);
    this.teaching = on;
    if (!this.dialog && !this.screen) this.controls.place(on ? 'side' : null);
  }
  // ---------------------------------------------------------------- gamepad
  navigate(n: Nav) {
    const box = this.dialog ?? this.screen;
    if (!box) return;
    this.nav.move(box, n);
    if (n === 'cancel' && this.screen?.isConnected && !this.dialog) this.light();
  }
  unselect() {
    this.nav.select(null);
  }
  /** with a gamepad in hand the first button is lit as soon as a screen opens */
  private light() {
    const box = this.dialog ?? this.screen;
    if (this.hasPad && box) this.nav.selectFirst(box);
  }
}
