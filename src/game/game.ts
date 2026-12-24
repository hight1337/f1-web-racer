import { due, pack, settle, unpack } from '../net/sync';
import type { FinishMessage, StartMessage } from '../net/online';
import { isCode, newCode } from '../net/proto';
import { STEP, type RaceEvent } from '../sim/race';
import { Surf } from '../sim/track';
import { formatTime, ordinal } from '../ui/dom';
import { buttonFor } from '../ui/controls';
import type { UI } from '../ui/ui';
import { loadCar } from '../view/carView';
import { Fx } from '../view/fx';
import type { Stage } from '../view/stage';
import { Sound } from './audio';
import { alongside, wrongWay } from './awareness';
import { CameraRig } from './cameraRig';
import { carEffects } from './effects';
import { loneGrid, onlineGrid, soloGrid } from './grid';
import { heartbeat } from './heartbeat';
import { Input, type Action } from './input';
import { Room } from './room';
import { Session } from './session';
import { LEVELS, loadSettings, saveSettings, type Change } from './settings';
import { mixSound } from './soundscape';
import { read, write } from './storage';
import { World } from './world';

export type State = 'load' | 'menu' | 'race' | 'pause' | 'over';
/** seconds between crossing the line and the result table */
const VICTORY_LAP = 3.4;
/** the slow half of the screen is refreshed this often, seconds */
const SLOW = 0.09;
/** an online race this far behind the clock can not be caught up with, seconds */
const TOO_LATE = 90;

/** Ties everything together: which screen we are on, the fixed physics ticks, and one picture per frame. */
export class Game {
  readonly settings = loadSettings();
  readonly input = new Input();
  readonly sound = new Sound();
  readonly rig: CameraRig;
  state: State = 'load';
  session: Session | null = null;
  room: Room | null = null;
  /** no automatic pause and no quality changes while testing */ testing = false;

  private readonly best = read<Record<string, number>>('.best', {});
  private readonly world: World;
  private readonly fx: Fx;
  private readonly car = loadCar();
  /** time not simulated yet, seconds */ private debt = 0;
  private lastFrame = performance.now();
  private sinceFinish = 0;
  private sinceSlow = 0;
  private wrongFor = 0;
  /** in an online race, before everyone has loaded */ private waiting = false;
  private readonly frames = { time: 0, count: 0, slow: 0 };
  /** what the picture behind the room screen shows */ private backdropKey = '';
  /** loading jobs run one after another */ private job: Promise<void> = Promise.resolve();
  private delayed = 0;
  private stopHeartbeat: (() => void) | null = null;

  constructor(
    private readonly ui: UI,
    readonly stage: Stage,
  ) {
    this.world = new World(stage);
    this.fx = new Fx(stage.scene);
    this.rig = new CameraRig(stage.camera);
    this.sound.volume = this.settings.volume;
    this.car.catch(() => {}); // reported by whoever waits for it
    this.input.on = (a) => this.act(a);
    this.input.nav = (n) => {
      if (this.state !== 'load') ui.navigate(n);
    };
    for (const type of ['pointerdown', 'keydown'] as const)
      addEventListener(type, () => {
        ui.unselect();
        this.sound.resume();
      });
    document.addEventListener('visibilitychange', () => this.visibilityChanged());
  }

  /** first screen: the menu, or the room from an invite link */
  async open() {
    const invited = new URLSearchParams(location.search).get('room')?.toUpperCase() ?? null;
    await this.toMenu();
    this.stage.renderer.setAnimationLoop((now) => this.frame(now));
    if (isCode(invited)) this.enterRoom(invited);
  }

  // ---------------------------------------------------------------- loading
  /** quick clicks through the menu must not build two things at once */
  private queue(job: () => Promise<void>): Promise<void> {
    this.job = this.job.then(job).catch((e: unknown) => {
      console.error(e);
      this.state = 'load';
      this.stage.renderer.setAnimationLoop(null);
      this.sound.setMuted(true);
      this.ui.failed('Loading failed', 'A part of the game did not arrive. Check the connection and try again.');
    });
    return this.job;
  }
  private later(ms: number, f: () => void) {
    clearTimeout(this.delayed);
    this.delayed = window.setTimeout(f, ms);
  }
  private loadTrack(id: string, quiet = false) {
    return this.world.load(id, quiet ? undefined : (share) => this.ui.loading(share));
  }
  /** kind: 'show' is the picture behind the menu, 'solo' a race or time trial, otherwise an online race */
  private async newSession(kind: 'show' | 'solo' | StartMessage) {
    const lib = await this.car,
      s = this.settings,
      team = this.room?.team ?? s.team,
      online = typeof kind === 'object',
      mode = kind === 'solo' ? s.mode : 'race',
      { laps, level } = online ? kind.cfg : s;
    this.session?.dispose();
    this.session = new Session(this.stage, this.world, lib, {
      grid: online
        ? onlineGrid(kind.grid, this.room!.net.me)
        : mode === 'time'
          ? loneGrid(team)
          : soloGrid(team, kind === 'show'),
      laps,
      skill: LEVELS[level].skill,
      care: LEVELS[level].care,
      seed: online ? kind.seed : (Math.random() * 1e9) | 0,
      mode,
      online,
    });
    this.debt = this.sinceFinish = this.wrongFor = 0;
    this.fx.clear();
    this.rig.reset(this.session.me.car.h);
    this.input.drs = false;
    this.world.view.setLights(0, false);
  }

  // ---------------------------------------------------------------- screens
  toMenu(): Promise<void> {
    this.room?.close();
    this.room = null;
    this.stopHeartbeat?.();
    this.stopHeartbeat = null;
    this.state = 'load';
    this.sound.setMuted(true);
    return this.queue(async () => {
      await this.loadTrack(this.settings.track);
      await this.newSession('show');
      this.ui.theme(this.settings.team);
      this.ui.showMenu(this.settings, this.best, {
        change: this.change,
        start: () => void this.start(),
        friends: () => this.enterRoom(newCode()),
      });
      this.state = 'menu';
      this.ui.loading(1);
    });
  }
  private readonly change: Change = (key, value) => {
    const s = this.settings;
    s[key] = value;
    saveSettings(s);
    if (key === 'volume') this.sound.volume = s.volume;
    if (key === 'gfx') this.later(900, () => location.reload());
    if (key === 'track')
      this.later(
        450,
        () =>
          void this.queue(async () => {
            if (this.state !== 'menu') return;
            await this.loadTrack(s.track, true);
            if (this.state === 'menu') await this.newSession('show');
          }),
      );
    if (key === 'team') {
      this.ui.theme(s.team);
      void this.queue(async () => {
        if (this.state === 'menu') await this.newSession('show');
      });
    }
  };
  start(): Promise<void> {
    this.sound.start();
    clearTimeout(this.delayed);
    this.state = 'load';
    return this.queue(async () => {
      await this.loadTrack(this.settings.track);
      await this.newSession('solo');
      const seen = read('.seen', { n: 0 });
      write('.seen', { ...seen, n: seen.n + 1 });
      this.drive(seen.n < 3);
    });
  }
  /** the session is ready: hand over the wheel */
  private drive(teach: boolean) {
    const { race, codes, online } = this.session!;
    this.ui.showRace(this.world.track, race, { codes, wide: online }, teach);
    this.ui.loading(1);
    this.state = 'race';
    this.sound.setMuted(false);
    this.lastFrame = performance.now();
    (document.activeElement as HTMLElement | null)?.blur();
  }
  private readonly pauseActions = {
    resume: () => {
      this.ui.closeDialog();
      this.state = 'race';
      if (this.session!.online) this.session!.race.autopilot = document.hidden;
      this.sound.setMuted(false);
      this.lastFrame = performance.now();
    },
    restart: () => void this.start(),
    exit: () => {
      if (this.session!.online) this.backToRoom();
      else void this.toMenu();
    },
  };
  private togglePause() {
    if (this.state === 'pause') return this.pauseActions.resume();
    if (this.state !== 'race' || !this.ui.hud) return;
    const { online, race } = this.session!;
    this.state = 'pause';
    this.sound.setMuted(true);
    this.ui.showPause(this.pauseActions, online);
    if (online) race.autopilot = true; // the race goes on without me: the computer drives
  }
  private showResults() {
    const { race, names, online } = this.session!;
    this.state = 'over';
    this.rig.restartOrbit();
    this.sound.setMuted(true);
    this.ui.showResults(
      race,
      names,
      {
        again: () => {
          if (online) this.backToRoom();
          else void this.start();
        },
        exit: () => void this.toMenu(),
      },
      online,
      this.settings.level,
    );
  }

  // ---------------------------------------------------------------- playing with friends
  private enterRoom(code: string) {
    clearTimeout(this.delayed);
    const room = new Room(code, this.settings, {
      changed: () => this.roomChanged(room),
      start: (m) => this.startOnline(room, m),
      finished: (m) => this.friendFinished(room, m),
      leave: () => void this.toMenu(),
      touched: () => this.sound.start(),
    });
    this.room = room;
    this.backdropKey = this.world.id + this.settings.team;
    this.stopHeartbeat ??= heartbeat(() => this.keepRacing());
    this.showRoom(room);
  }
  private showRoom(room: Room) {
    this.ui.theme(room.team);
    this.ui.showLobby(room.net, room.actions);
    this.state = 'menu';
  }
  private lastStatus = '';
  private roomChanged(room: Room) {
    if (this.room !== room) return;
    const { net } = room,
      s = this.session;
    this.ui.theme(room.team);
    this.ui.refreshLobby();
    if (!net.inRace) void this.backdrop(room);
    else if (s?.online) {
      this.shareOut();
      if (net.status !== this.lastStatus) {
        if (net.status === 'connecting') this.ui.hud?.toast('Connection lost, trying again', 'warn');
        else if (net.status === 'open') this.ui.hud?.toast('Connected again', 'good');
        else this.ui.hud?.toast('No connection: the computer drives the others', 'warn', 5000);
      }
    }
    this.lastStatus = net.status;
  }
  /** who drives which car: mine, and bots if I am the one who runs them */
  private shareOut() {
    const net = this.room!.net,
      { race } = this.session!;
    for (const e of race.entries) race.setRemote(e, !net.drives(e));
  }
  private startOnline(room: Room, m: StartMessage) {
    this.sound.start();
    this.state = 'load';
    this.ui.closeDialog();
    void this.queue(async () => {
      await this.loadTrack(Room.track(m.cfg.track));
      if (this.room !== room || !room.net.inRace) return;
      await this.newSession(m);
      this.shareOut();
      this.drive(true);
      this.backdropKey = '';
      this.waiting = !room.net.t0;
      if (this.waiting) this.ui.hud!.toast('Waiting for everyone to load', '', 20000);
      room.net.send({ t: 'ready' });
    });
  }
  private friendFinished(room: Room, m: FinishMessage) {
    const s = this.session,
      e = s?.race.entries[m.car];
    if (this.room === room && s?.online && e?.remote) s.race.finish(e, m.time, m.best, m.pen);
  }
  private backToRoom() {
    const room = this.room;
    if (!room) {
      void this.toMenu();
      return;
    }
    room.net.leaveRace();
    this.sound.setMuted(true);
    this.sinceFinish = 0;
    this.showRoom(room);
    void this.backdrop(room);
  }
  /** the track and my car behind the room screen follow what is chosen */
  private backdrop(room: Room) {
    return this.queue(async () => {
      const { net } = room,
        idle = () => this.room === room && !net.inRace && this.state === 'menu',
        key = net.cfg.track + room.team;
      if (!idle() || key === this.backdropKey) return;
      this.backdropKey = key;
      await this.loadTrack(Room.track(net.cfg.track), true);
      if (idle()) await this.newSession('show');
    });
  }
  /** no frames are drawn, but an online race goes on */
  private keepRacing() {
    if (!this.session?.online || !this.racing || performance.now() - this.lastFrame < 150) return;
    this.advance(0);
  }
  private get racing() {
    return this.state === 'race' || this.state === 'pause' || this.state === 'over';
  }

  // ---------------------------------------------------------------- input
  private act(a: Action) {
    if (a === 'pause') this.togglePause();
    // Escape also closes the settings, but never walks out of a room
    if (a === 'pause' && this.state === 'menu' && !this.room) this.ui.navigate('cancel');
    if (this.state !== 'race') return;
    const { me, race } = this.session!;
    if (a === 'camera') this.rig.onboard = !this.rig.onboard;
    if (a === 'reset' && race.started && race.time > 1 && !me.done) race.reset(me);
    if (a === 'drs' && me.drsOn) {
      this.input.drs = !this.input.drs;
      if (this.input.drs) this.sound.beep(1300, 0.07, 0.09);
    }
  }
  private visibilityChanged() {
    if (this.session?.online) this.session.race.autopilot = document.hidden || this.state === 'pause';
    else if (document.hidden && this.state === 'race' && !this.testing) this.togglePause();
  }

  // ---------------------------------------------------------------- simulation
  /** run as many fixed ticks as fit into the time that has passed */
  advance(dt: number) {
    const s = this.session!,
      { race, me } = s,
      net = s.online ? this.room?.net : null;
    if (s.online) {
      if (!net?.t0) {
        this.debt = 0;
        return;
      }
      this.debt = Math.max(0, (net.now() - net.t0) / 1000 - race.ticks * STEP);
      if (this.waiting && this.debt > 0) {
        this.waiting = false;
        this.ui.hud?.clearToasts();
      }
      if (this.debt > TOO_LATE) {
        this.backToRoom();
        return;
      }
    } else this.debt += Math.min(dt, 0.1);
    const catchingUp = this.debt > 0.6;
    while (this.debt >= STEP) {
      this.debt -= STEP;
      if (net) for (const b of net.take(race.ticks)) unpack(race, b, (e, from) => net.trusts(e, from));
      this.input.read(race.ctl, STEP, me.car.speed);
      if (!me.drsOn || me.car.brk > 0.1) this.input.drs = false;
      race.tick();
      s.recordGhost();
      if (net) {
        for (const e of race.entries) settle(e, STEP);
        const cars = due(
          race,
          race.entries.filter((e) => !e.remote),
        );
        if (cars.length && net.players.length > 1) net.state(pack(race, net.me, cars));
      }
      for (const e of race.events) this.happened(e);
      race.events.length = 0;
      s.capture();
      if (!catchingUp)
        for (const e of race.entries)
          carEffects(this.fx, e.car, e.id, Math.hypot(e.car.x - me.car.x, e.car.z - me.car.z));
    }
  }

  /** what the race reports: sounds, lights and messages */
  private happened(e: RaceEvent) {
    const { race, me, online } = this.session!,
      { hud } = this.ui,
      { sound } = this;
    switch (e.t) {
      case 'light':
        hud?.lights(e.n);
        this.world.view.setLights(e.n, false);
        if (e.n) sound.beep(520, 0.16);
        break;
      case 'go':
        hud?.lightsOut();
        this.world.view.setLights(0, false);
        sound.beep(1040, 0.5, 0.2);
        break;
      case 'lap':
        if (e.e === me) this.lapDone(e);
        break;
      case 'finish':
        if (online && !e.e.remote)
          this.room?.net.finished({
            t: 'fin',
            car: e.e.id,
            time: e.e.done,
            best: isFinite(e.e.best) ? e.e.best : 0,
            pen: e.e.penalty,
          });
        if (e.e !== me) break;
        this.sinceFinish = 0.001;
        hud?.toast(me.pos === 1 ? 'You won!' : `Finished ${ordinal(me.pos)}`, me.pos <= 3 ? 'good' : '', 4000);
        break;
      case 'warn':
        if (e.e !== me) break;
        if (e.pen) hud?.toast('5 second penalty for track limits', 'warn');
        else if (race.cfg.mode === 'time') hud?.toast('Track limits: lap will not count');
        else hud?.toast(`Track limits, warning ${e.n} of 3`);
        break;
      case 'drs':
        if (e.e === me && race.cfg.mode === 'race') this.explainDrs();
        break;
      case 'hit':
        this.crash(e);
    }
  }
  private lapDone(e: Extract<RaceEvent, { t: 'lap' }>) {
    const { race, me } = this.session!,
      mine = e.valid && e.time <= me.best,
      id = this.world.id;
    this.ui.hud?.toast(
      e.valid ? `Lap ${formatTime(e.time)}` : `Lap ${formatTime(e.time)}, not counted`,
      e.best ? 'purple' : mine ? 'good' : '',
    );
    if (!race.autopilot && me.best < (this.best[id] ?? Infinity)) {
      this.best[id] = me.best;
      write('.best', this.best);
    }
    if (race.cfg.mode === 'race' && me.lap + 1 === race.cfg.laps) this.ui.hud?.toast('Final lap');
  }
  /** the first few times only */
  private explainDrs() {
    const seen = read('.seen', { n: 0, drs: 0 });
    if (seen.drs >= 4) return;
    write('.seen', { ...seen, drs: seen.drs + 1 });
    this.ui.hud?.toast(`DRS ready: press ${buttonFor(this.ui.device, 'DRS')} on the straight`, 'good', 2200);
  }
  private crash(e: Extract<RaceEvent, { t: 'hit' }>) {
    const { me } = this.session!;
    if (e.v <= 0.8 || Math.hypot(e.x - me.car.x, e.z - me.car.z) > 60) return;
    if (e.a === me || e.b === me) {
      this.sound.crash(e.v);
      this.input.rumble(e.v / 9, e.v / 5, 140 + Math.min(250, e.v * 25));
      this.rig.shake(e.v * 0.07);
    }
    if (e.v <= 1.2) return;
    const v = e.a.car.worldV();
    this.fx.sparks(e.x, e.a.car.y + 0.25, e.z, v.x, v.z, Math.min(26, Math.floor(4 + e.v * 2)));
  }

  // ---------------------------------------------------------------- picture
  frame(now: number) {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.ui.device = this.input.device;
    this.input.poll(dt, this.state !== 'race');
    const s = this.session;
    if (!s) return;
    if (this.racing && (this.state !== 'pause' || s.online)) this.advance(dt);
    if (this.state === 'race') {
      this.updateDash();
      mixSound(this.sound, s.me, s.race.entries, this.stage.camera.position, this.rig.yaw, this.rig.onboard);
      if ((this.sinceSlow += dt) > SLOW) {
        this.updateSlow(this.sinceSlow);
        this.sinceSlow = 0;
      }
      if (this.sinceFinish && (this.sinceFinish += dt) > VICTORY_LAP) this.showResults();
    }
    if (this.state === 'over') this.ui.refreshResults();
    this.draw(dt, now);
    this.watchSpeed(dt);
  }
  draw(dt: number, now: number) {
    const s = this.session!,
      { me, race } = s,
      { stage, rig, world } = this,
      driving = this.state === 'race' || this.state === 'pause';
    s.place(this.debt / STEP, now);
    const o = s.pose;
    if (driving) rig.follow(dt, o, me.car, world.track, this.input.glance);
    else if (this.state === 'over') rig.finish(dt, o);
    else rig.showroom(dt, o);
    s.setDetail();
    stage.sun.follow(o, driving ? stage.camera : null);
    const guide = world.guide;
    guide.mesh.visible = this.state === 'race' && this.settings.guide > 0 && !me.done;
    if (guide.mesh.visible) guide.update(me.car, this.settings.guide === 2, now);
    this.fx.update(this.state === 'pause' ? 0 : dt, stage.camera);
    world.view.update(stage.camera.position, now / 1000, race.started ? 0.5 : 0.25);
    stage.render(this.state === 'race' ? Math.max(0, (me.car.speed - 38) / 62) : 0);
  }
  updateDash() {
    const { me } = this.session!,
      c = me.car;
    this.ui.hud?.dash(
      c.kmh,
      c.vx < -0.4 ? 'R' : String(c.gear),
      c.rpm,
      c.drs > 0.4 ? 'open' : me.drsOn ? 'ready' : me.drsOk ? 'earned' : 'off',
    );
  }
  /** things that need no more than ten updates a second */
  updateSlow(dt: number) {
    const s = this.session!,
      { me, race } = s,
      { hud } = this.ui,
      c = me.car;
    this.wrongFor = wrongWay(me, race) ? this.wrongFor + dt : 0;
    let alert = '';
    if (this.wrongFor > 0.7) alert = 'Wrong way';
    else if (me.stuck > 1.8 && race.time > 4 && !me.done && (c.thr > 0.3 || c.surf.some((v) => v !== Surf.Road)))
      alert = `Press ${buttonFor(this.ui.device, 'Back to track')} to get back on track`;
    hud?.refresh(alert);
    const near = alongside(me, race);
    hud?.sides(near.left, near.right);
    if (race.cfg.mode === 'time') hud?.delta(s.ghostDelta());
    // the road is felt in the gamepad
    const kerb = c.surf.filter((q) => q === Surf.Kerb).length,
      off = c.wheelsOff,
      k = Math.min(1, c.speed / 40);
    if (k > 0.1 && (kerb || off)) this.input.rumble(off * 0.09 * k, (kerb * 0.13 + off * 0.05) * k, 100);
  }
  /** a slow computer gets fewer pixels */
  private watchSpeed(dt: number) {
    const f = this.frames;
    f.count++;
    if ((f.time += dt) < 0.5) return;
    const fps = f.count / f.time;
    f.time = f.count = 0;
    if (this.state !== 'race' || document.hidden || this.testing) return;
    f.slow = fps < 48 ? f.slow + 1 : 0;
    if (f.slow < 5) return;
    f.slow = 0;
    this.stage.easeOff();
  }
}
