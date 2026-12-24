import { DurableObject } from 'cloudflare:workers';
import { cleanName, LAPS, MAX_CARS, type Cfg, type ToClient, type ToServer } from '../src/net/proto';
import { freeTeam, startingGrid } from './grid';

/** how long the start waits for the slowest computer, ms */
const LOAD_LIMIT = 20_000;
/** a room everybody has left is remembered this long, ms */
const KEEP_EMPTY = 10 * 60_000;
const MAX_SOCKETS = 30,
  MAX_MESSAGES_PER_SECOND = 90,
  MAX_BYTES = 600;
/** close codes the game knows */
const FULL = 4000,
  OPENED_AGAIN = 4001;

/** kept on the socket itself, so a sleeping room wakes up with its players */
interface Seat {
  id: number;
  key: string;
  name: string;
  team: number;
  /** order of arrival: the first one is the host */ seq: number;
  ready: boolean;
  racing: boolean;
  done: boolean;
}
type Member = [WebSocket, Seat];
interface Meta {
  cfg: Cfg;
  /** who drives each car of the running race, 0 for bots */ owners: number[];
  seq: number;
  /** the start still waits for players to load */ waiting: boolean;
  /** server time of the first tick, for those who come back after it was announced */ goAt: number;
  /** players who dropped out of the running race and may return */ gone: Seat[];
}
const FIRST: Meta = {
  cfg: { track: 'monza', laps: 3, level: 1, bots: true },
  owners: [],
  seq: 0,
  waiting: false,
  goAt: 0,
  gone: [],
};

const cleanCfg = (c: Partial<Cfg> | undefined, d: Cfg): Cfg => ({
  track: typeof c?.track === 'string' && /^[a-z]{2,20}$/.test(c.track) ? c.track : d.track,
  laps: LAPS.includes(c?.laps as number) ? c!.laps! : d.laps,
  level: [0, 1, 2, 3].includes(c?.level as number) ? c!.level! : d.level,
  bots: typeof c?.bots === 'boolean' ? c.bots : d.bots,
});
const seatOf = (ws: WebSocket) => ws.deserializeAttachment() as Seat | null;

/** One race room. It keeps the player list and the clock and passes car states on; the cars are simulated by the players. */
export class Room extends DurableObject {
  private meta: Meta = structuredClone(FIRST);
  private readonly rate = new WeakMap<WebSocket, { since: number; count: number }>();

  constructor(ctx: DurableObjectState, env: object) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.meta = { ...structuredClone(FIRST), ...(await ctx.storage.get<Meta>('meta')) };
    });
  }

  override async fetch(): Promise<Response> {
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('Too many connections', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }
  /** the slowest player had enough time, or an empty room is forgotten */
  override async alarm() {
    if (this.meta.waiting) this.go();
    else if (!this.members().length) await this.forget();
  }

  // ---------------------------------------------------------------- people
  private members(): Member[] {
    const all: Member[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const seat = ws.readyState === WebSocket.OPEN ? seatOf(ws) : null;
      if (seat) all.push([ws, seat]);
    }
    return all.sort((a, b) => a[1].seq - b[1].seq);
  }
  private takenTeams(except: number) {
    return new Set(this.members().flatMap(([, p]) => (p.id === except ? [] : [p.team])));
  }
  private send(ws: WebSocket, m: ToClient | ArrayBuffer) {
    try {
      ws.send(m instanceof ArrayBuffer ? m : JSON.stringify(m));
    } catch {
      /* already gone */
    }
  }
  private sendAll(m: ToClient, except?: WebSocket) {
    for (const [ws] of this.members()) if (ws !== except) this.send(ws, m);
  }
  private announce() {
    const players = this.members().map(([, p], i) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      host: i === 0,
      racing: p.racing,
      done: p.done,
    }));
    this.sendAll({ t: 'room', players, cfg: this.meta.cfg });
  }
  private save() {
    void this.ctx.storage.put('meta', this.meta);
  }
  private async forget() {
    this.meta = structuredClone(FIRST);
    await this.ctx.storage.deleteAll();
  }

  // ---------------------------------------------------------------- messages
  override webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (this.tooFast(ws) || (typeof raw === 'string' ? raw.length : raw.byteLength) > MAX_BYTES) return;
    const me = seatOf(ws);
    if (typeof raw !== 'string') {
      if (me) this.relay(ws, me, raw);
      return;
    }
    const m = parse(raw);
    if (!m) return;
    if (m.t === 'ping') this.send(ws, { t: 'pong', c: Number(m.c) || 0, s: Date.now() });
    else if (m.t === 'hello') {
      if (!me) this.join(ws, m);
    } else if (me) this.command(ws, me, m);
  }
  private tooFast(ws: WebSocket) {
    const now = Date.now(),
      r = this.rate.get(ws) ?? { since: now, count: 0 };
    if (now - r.since > 1000) {
      r.since = now;
      r.count = 0;
    }
    this.rate.set(ws, r);
    return ++r.count > MAX_MESSAGES_PER_SECOND;
  }
  /** car states: only from the seat they claim to come from */
  private relay(ws: WebSocket, me: Seat, raw: ArrayBuffer) {
    if (!me.racing || raw.byteLength < 6) return;
    const [kind, sender] = new Uint8Array(raw, 0, 2);
    if (kind !== 1 || sender !== me.id) return;
    for (const [other, p] of this.members()) if (other !== ws && p.racing) this.send(other, raw);
  }
  private command(ws: WebSocket, me: Seat, m: Exclude<ToServer, { t: 'hello' | 'ping' }>) {
    const isHost = this.members()[0]?.[1].id === me.id,
      update = () => ws.serializeAttachment(me);
    switch (m.t) {
      case 'me':
        if (m.name !== undefined) me.name = cleanName(m.name) || me.name;
        if (m.team !== undefined) me.team = freeTeam(m.team, this.takenTeams(me.id));
        update();
        this.announce();
        break;
      case 'cfg':
        if (!isHost) return;
        this.meta.cfg = cleanCfg(m.cfg, this.meta.cfg);
        this.save();
        this.announce();
        break;
      case 'start':
        if (isHost) this.start();
        break;
      case 'ready':
        me.ready = true;
        update();
        this.goIfReady();
        break;
      case 'lobby':
        me.racing = me.ready = me.done = false;
        update();
        this.announce();
        this.goIfReady();
        break;
      case 'fin':
        this.finished(ws, me, m);
    }
  }

  // ---------------------------------------------------------------- coming and going
  private join(ws: WebSocket, m: Extract<ToServer, { t: 'hello' }>) {
    const key = String(m.key).slice(0, 40),
      members = this.members(),
      twin = members.find(([, p]) => p.key === key),
      racing = m.racing === true;
    let seat: Seat;
    if (twin) {
      // the same player after a dropped connection the server has not noticed yet
      seat = twin[1];
      seat.racing &&= racing;
      twin[0].serializeAttachment(null);
      try {
        twin[0].close(OPENED_AGAIN, 'opened again');
      } catch {
        /* already gone */
      }
    } else if (members.length >= MAX_CARS) {
      this.send(ws, { t: 'full' });
      ws.close(FULL, 'full');
      return;
    } else seat = this.newSeat(key, m, racing, members);
    ws.serializeAttachment(seat);
    this.send(ws, { t: 'you', id: seat.id });
    // the start signal may have been missed
    if (seat.racing && !this.meta.waiting && this.meta.goAt) this.send(ws, { t: 'go', at: this.meta.goAt });
    this.announce();
  }
  private newSeat(key: string, m: Extract<ToServer, { t: 'hello' }>, racing: boolean, members: Member[]): Seat {
    const { meta } = this,
      back = meta.gone.find((p) => p.key === key);
    // the first one in decides what is raced
    if (!members.length && !back) meta.cfg = cleanCfg(m.cfg, FIRST.cfg);
    meta.gone = meta.gone.filter((p) => p !== back);
    // a player who dropped out of a running race gets the same number back, and with it the same car
    const taken = new Set([...members.map(([, p]) => p.id), ...meta.gone.map((p) => p.id), ...meta.owners]);
    let id = back?.id ?? 1;
    while (!back && taken.has(id)) id++;
    const seat: Seat = {
      id,
      key,
      name: cleanName(m.name) || 'Racer',
      team: freeTeam(back?.team ?? m.team, this.takenTeams(id)),
      seq: back?.seq ?? ++meta.seq,
      ready: !!back,
      racing: !!back?.racing && racing,
      done: !!back?.done && racing,
    };
    this.save();
    return seat;
  }
  override webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      /* already closed */
    }
    this.left(ws);
  }
  override webSocketError(ws: WebSocket) {
    this.left(ws);
  }
  private left(ws: WebSocket) {
    const p = seatOf(ws);
    if (!p) return;
    ws.serializeAttachment(null);
    if (p.racing) {
      this.meta.gone = [...this.meta.gone, p].slice(-MAX_CARS);
      this.save();
    }
    if (this.members().length) {
      this.announce();
      this.goIfReady();
    } else if (!this.meta.waiting) void this.ctx.storage.setAlarm(Date.now() + KEEP_EMPTY);
  }

  // ---------------------------------------------------------------- race
  private start() {
    const members = this.members(),
      { meta } = this;
    if (members.some(([, p]) => p.racing && !p.done)) return; // nobody is pulled out of a running race
    const grid = startingGrid(
      members.map(([, p]) => p),
      meta.cfg.bots,
    );
    for (const [ws, p] of members) {
      p.ready = p.done = false;
      p.racing = true;
      ws.serializeAttachment(p);
    }
    Object.assign(meta, { owners: grid.map((g) => g.owner), gone: [], goAt: 0, waiting: true });
    this.save();
    void this.ctx.storage.setAlarm(Date.now() + LOAD_LIMIT);
    this.sendAll({ t: 'start', seed: Math.floor(Math.random() * 1e9), grid, cfg: meta.cfg });
    this.announce();
  }
  private goIfReady() {
    if (this.meta.waiting && this.members().every(([, p]) => p.ready || !p.racing)) this.go();
  }
  private go() {
    this.meta.waiting = false;
    this.meta.goAt = Date.now() + 500;
    this.save();
    // the same alarm later clears the room if everybody is gone by then
    void this.ctx.storage.setAlarm(Date.now() + KEEP_EMPTY);
    this.sendAll({ t: 'go', at: this.meta.goAt });
  }
  /** players report their own cars; the first one in the race also reports bots and cars nobody drives */
  private finished(ws: WebSocket, me: Seat, m: Extract<ToServer, { t: 'fin' }>) {
    const owner = Number.isInteger(m.car) ? this.meta.owners[m.car] : undefined,
      members = this.members();
    if (owner === undefined || !me.racing || !Number.isFinite(m.time)) return;
    const mine = owner === me.id,
      lead = members.find(([, p]) => p.racing)?.[1].id === me.id,
      orphan = !members.some(([, p]) => p.id === owner && p.racing);
    if (!mine && !(lead && orphan)) return;
    this.sendAll({ t: 'fin', car: m.car, time: m.time, best: Number(m.best) || 0, pen: Number(m.pen) || 0 }, ws);
    if (!mine || me.done) return;
    me.done = true;
    ws.serializeAttachment(me);
    this.announce();
  }
}

function parse(raw: string): ToServer | null {
  try {
    const m = JSON.parse(raw) as ToServer | null;
    return m && typeof m === 'object' ? m : null;
  } catch {
    return null;
  }
}
