import type { Entry } from '../sim/race';
import type { Cfg, Player, Slot, ToClient, ToServer } from './proto';
import { HEAD } from './sync';

export type StartMessage = Extract<ToClient, { t: 'start' }>;
export type FinishMessage = Extract<ToClient, { t: 'fin' }>;
export type Status = 'connecting' | 'open' | 'lost' | 'full' | 'elsewhere';

/** pauses before trying to connect again, ms */
const RETRY = [300, 700, 1500, 3000, 5000, 5000, 5000];
/** close codes of the room server */
const FULL = 4000,
  OPENED_AGAIN = 4001;
const CLOCK_SAMPLES = 14,
  MAX_QUEUE = 400;

/** one key per tab: the room recognises a player who comes back after a dropped connection */
function tabKey() {
  const name = 'f1-web-racer.key';
  try {
    const saved = sessionStorage.getItem(name);
    if (saved) return saved;
  } catch {
    /* private mode */
  }
  const key = Array.from(crypto.getRandomValues(new Uint32Array(4)), (v) => v.toString(36)).join('');
  try {
    sessionStorage.setItem(name, key);
  } catch {
    /* private mode */
  }
  return key;
}

/** The server's clock as seen from here. */
class SharedClock {
  private samples: { trip: number; offset: number }[] = [];
  private offset = 0;
  private askedAt = 0;

  /** a ping left at `sent` and came back now with the server's time */
  add(sent: number, server: number, settled: boolean) {
    const now = performance.now(),
      trip = now - sent;
    this.samples.push({ trip, offset: server + trip / 2 - now });
    if (this.samples.length > CLOCK_SAMPLES) this.samples.shift();
    if (!settled || this.samples.length === 1 || Math.abs(this.best - this.offset) > 400) this.offset = this.best;
  }
  restart() {
    this.samples = [];
  }
  /** the quickest round trip gives the truest clock */
  private get best() {
    return this.samples.reduce((a, b) => (b.trip < a.trip ? b : a)).offset;
  }
  /** corrections are fed in slowly so the race never jumps */
  now() {
    const p = performance.now(),
      step = Math.min(1000, p - this.askedAt) * 0.02;
    this.askedAt = p;
    if (this.samples.length) this.offset += Math.max(-step, Math.min(step, this.best - this.offset));
    return p + this.offset;
  }
}

/** The connection to a room: who is in it, the shared clock, and packets with other cars waiting for their moment. */
export class Online {
  me = 0;
  players: Player[] = [];
  status: Status = 'connecting';
  grid: Slot[] = [];
  /** server time of tick 0 of the race, 0 while waiting for the start */ t0 = 0;
  inRace = false;
  onRoom: () => void = () => {};
  onStart: (m: StartMessage) => void = () => {};
  onFinish: (m: FinishMessage) => void = () => {};

  private ws: WebSocket | null = null;
  private closed = false;
  private tries = 0;
  private retryTimer = 0;
  private pings = 0;
  private pingTimer = 0;
  private readonly clock = new SharedClock();
  private queue: { tick: number; data: ArrayBuffer }[] = [];
  /** finishes I reported in this race: told again after a dropped connection */
  private reported: FinishMessage[] = [];

  constructor(
    readonly code: string,
    private name: string,
    private team: number,
    public cfg: Cfg,
  ) {
    this.connect();
  }

  // ---------------------------------------------------------------- connection
  private connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws',
      ws = new WebSocket(`${scheme}://${location.host}/api/room/${this.code}`);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      this.pings = 0;
      this.clock.restart();
      this.send({
        t: 'hello',
        key: tabKey(),
        name: this.name,
        team: this.team,
        cfg: this.cfg,
        racing: this.inRace,
      });
      this.ping();
    };
    ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      if (typeof e.data === 'string') this.message(JSON.parse(e.data) as ToClient);
      else this.packet(e.data);
    };
    ws.onclose = (e) => {
      if (this.ws === ws && !this.closed) this.dropped(e.code);
    };
  }
  private dropped(code: number) {
    clearTimeout(this.pingTimer);
    if (code === FULL) this.status = 'full';
    else if (code === OPENED_AGAIN) this.status = 'elsewhere';
    else if (this.tries >= RETRY.length) this.status = 'lost';
    else {
      this.status = 'connecting';
      this.retryTimer = window.setTimeout(() => this.connect(), RETRY[this.tries++]);
    }
    this.onRoom();
  }
  private ping() {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.send({ t: 'ping', c: performance.now() });
    this.pingTimer = window.setTimeout(() => this.ping(), ++this.pings < 8 ? 200 : 2000);
  }
  send(m: ToServer) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
  close() {
    this.closed = true;
    clearTimeout(this.pingTimer);
    clearTimeout(this.retryTimer);
    this.ws?.close(1000);
    this.ws = null;
  }

  // ---------------------------------------------------------------- messages
  private message(m: ToClient) {
    switch (m.t) {
      case 'you':
        this.me = m.id;
        this.status = 'open';
        this.tries = 0;
        if (this.inRace) for (const f of this.reported) this.send(f);
        break;
      case 'room': {
        this.players = m.players;
        this.cfg = m.cfg;
        const p = this.mine;
        if (p) {
          this.name = p.name;
          this.team = p.team;
        }
        this.onRoom();
        break;
      }
      case 'start':
        this.grid = m.grid;
        this.t0 = 0;
        this.queue = [];
        this.reported = [];
        this.inRace = true;
        this.onStart(m);
        break;
      case 'go':
        if (this.inRace) this.t0 = m.at;
        break;
      case 'fin':
        this.onFinish(m);
        break;
      case 'pong':
        this.clock.add(m.c, m.s, this.t0 > 0);
    }
  }
  private packet(data: ArrayBuffer) {
    if (!this.inRace || !this.t0 || data.byteLength <= HEAD) return;
    this.queue.push({ tick: new DataView(data).getUint32(2), data });
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, MAX_QUEUE / 2);
  }

  // ---------------------------------------------------------------- race
  /** server time */
  now() {
    return this.clock.now();
  }
  /** my cars, straight to the others; skipped when the line is jammed */
  state(b: ArrayBuffer) {
    if (this.ws?.readyState === WebSocket.OPEN && this.ws.bufferedAmount < 4000) this.ws.send(b);
  }
  /** packets whose moment has come */
  take(tick: number): ArrayBuffer[] {
    const due: ArrayBuffer[] = [];
    this.queue = this.queue.filter((q) => {
      if (q.tick > tick) return true;
      due.push(q.data);
      return false;
    });
    return due;
  }
  finished(m: FinishMessage) {
    this.reported.push(m);
    this.send(m);
  }
  leaveRace() {
    this.inRace = false;
    this.t0 = 0;
    this.queue = [];
    this.send({ t: 'lobby' });
  }

  // ---------------------------------------------------------------- people
  get mine() {
    return this.players.find((p) => p.id === this.me);
  }
  get host() {
    return this.players.find((p) => p.host);
  }
  get isHost() {
    return !!this.mine?.host;
  }
  /** a new race waits for these */
  get stillRacing() {
    return this.players.filter((p) => p.racing && !p.done);
  }
  private here(id: number) {
    return id > 0 && this.players.some((p) => p.id === id && p.racing);
  }
  /** bots, and cars whose player has left, are driven by the first player still in the race */
  drives(e: Entry) {
    if (this.status === 'lost' || this.status === 'elsewhere') return true; // nobody else will
    const owner = this.grid[e.id]?.owner ?? 0;
    if (owner === this.me) return true;
    return !this.here(owner) && (this.players.find((p) => p.racing)?.id ?? this.me) === this.me;
  }
  trusts(e: Entry, from: number) {
    const owner = this.grid[e.id]?.owner ?? 0;
    return owner === from || !this.here(owner);
  }
}
