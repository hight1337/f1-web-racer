import { DurableObject } from 'cloudflare:workers';
import { cleanName, isCode, LAPS, MAX_CARS, type Cfg, type Player, type Slot, type ToClient, type ToServer } from '../src/net/proto';

interface Env { ROOM: DurableObjectNamespace<Room> }
const TEAMS = 10, LOAD_LIMIT = 20_000;
/** kept on the socket itself, so a sleeping room wakes up with its players */
interface Seat { id: number; key: string; name: string; team: number; seq: number; ready: boolean; racing: boolean }
interface Meta { cfg: Cfg; owners: number[]; seq: number }

const cleanCfg = (c: Partial<Cfg> | undefined, d: Cfg): Cfg => ({
  track: typeof c?.track === 'string' && /^[a-z]{2,20}$/.test(c.track) ? c.track : d.track, laps: LAPS.includes(c?.laps as number) ? c!.laps! : d.laps,
  level: [0, 1, 2, 3].includes(c?.level as number) ? c!.level! : d.level, bots: typeof c?.bots === 'boolean' ? c.bots : d.bots,
});
const FIRST: Meta = { cfg: { track: 'monza', laps: 3, level: 1, bots: true }, owners: [], seq: 0 };

/** One race room. It keeps the player list and the clock and passes car states on; the cars are simulated by the players. */
export class Room extends DurableObject<Env> {
  private meta: Meta = structuredClone(FIRST); private waiting: ReturnType<typeof setTimeout> | null = null; private rate = new WeakMap<WebSocket, { t: number; n: number }>();
  constructor(ctx: DurableObjectState, env: Env) { super(ctx, env); void ctx.blockConcurrencyWhile(async () => { this.meta = (await ctx.storage.get<Meta>('meta')) ?? structuredClone(FIRST); }); }

  override async fetch(): Promise<Response> { const [client, server] = Object.values(new WebSocketPair()); this.ctx.acceptWebSocket(server); return new Response(null, { status: 101, webSocket: client }); }

  private seats(): [WebSocket, Seat][] { return this.ctx.getWebSockets().filter((w) => w.readyState === WebSocket.OPEN).map((w) => [w, w.deserializeAttachment() as Seat | null] as const).filter((x): x is [WebSocket, Seat] => !!x[1]).sort((a, b) => a[1].seq - b[1].seq); }
  private send(w: WebSocket, m: ToClient) { try { w.send(JSON.stringify(m)); } catch { /* already gone */ } }
  private all(m: ToClient) { for (const [w] of this.seats()) this.send(w, m); }
  private save() { void this.ctx.storage.put('meta', this.meta); }
  /** the longest-standing player is the host */
  private room() { const s = this.seats(), players: Player[] = s.map(([, p], i) => ({ id: p.id, name: p.name, team: p.team, host: i === 0, racing: p.racing })); this.all({ t: 'room', players, cfg: this.meta.cfg }); }
  private team(want: number, self: number) { const used = new Set(this.seats().filter(([, p]) => p.id !== self).map(([, p]) => p.team)), w = Number.isInteger(want) ? ((want % TEAMS) + TEAMS) % TEAMS : 0; for (let k = 0; k < TEAMS; k++) if (!used.has((w + k) % TEAMS)) return (w + k) % TEAMS; return w; }

  override webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const now = Date.now(), q = this.rate.get(ws) ?? { t: now, n: 0 }; if (now - q.t > 1000) { q.t = now; q.n = 0; } this.rate.set(ws, q); if (++q.n > 90) return;
    const me = ws.deserializeAttachment() as Seat | null;
    if (typeof raw !== 'string') { // car states: only from the seat they claim to come from
      if (!me?.racing || raw.byteLength > 600 || raw.byteLength < 6) return; const b = new Uint8Array(raw, 0, 2); if (b[0] !== 1 || b[1] !== me.id) return;
      for (const [w, p] of this.seats()) if (w !== ws && p.racing) try { w.send(raw); } catch { /* already gone */ } return;
    }
    if (raw.length > 600) return; let m: ToServer; try { m = JSON.parse(raw) as ToServer; } catch { return; } if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') { this.send(ws, { t: 'pong', c: Number(m.c) || 0, s: now }); return; }
    if (m.t === 'hello') { if (!me) this.join(ws, m); return; } if (!me) return;
    const all = this.seats(), host = all[0]?.[1].id === me.id, lead = all.find(([, p]) => p.racing)?.[1].id === me.id;
    switch (m.t) {
      case 'me': if (m.name !== undefined) me.name = cleanName(m.name) || me.name; if (m.team !== undefined) me.team = this.team(m.team, me.id); ws.serializeAttachment(me); this.room(); break;
      case 'cfg': if (host) { this.meta.cfg = cleanCfg(m.cfg, this.meta.cfg); this.save(); this.room(); } break;
      case 'start': if (host) this.start(); break;
      case 'ready': me.ready = true; ws.serializeAttachment(me); if (this.waiting) this.goIfReady(); break;
      case 'lobby': me.racing = me.ready = false; ws.serializeAttachment(me); this.room(); if (this.waiting) this.goIfReady(); break;
      case 'fin': { const own = this.meta.owners[m.car]; if (own === undefined || !Number.isFinite(m.time) || (own !== me.id && !(lead && (own === 0 || !all.some(([, p]) => p.id === own && p.racing))))) return; for (const [w] of this.seats()) if (w !== ws) this.send(w, { t: 'fin', car: m.car, time: m.time, best: Number(m.best) || 0, pen: Number(m.pen) || 0 }); }
    }
  }
  private join(ws: WebSocket, m: Extract<ToServer, { t: 'hello' }>) {
    const key = String(m.key).slice(0, 40), seats = this.seats(), old = seats.find(([, p]) => p.key === key); let seat: Seat;
    if (old) { seat = old[1]; seat.racing &&= m.racing === true; old[0].serializeAttachment(null); try { old[0].close(4001, 'opened again'); } catch { /* already gone */ } }   // the same player after a dropped connection
    else {
      if (seats.length >= MAX_CARS) { this.send(ws, { t: 'full' }); ws.close(4000, 'full'); return; }
      if (!seats.length) this.meta = { ...structuredClone(FIRST), cfg: cleanCfg(m.cfg, FIRST.cfg), owners: this.meta.owners, seq: this.meta.seq };
      // a player who dropped out of a running race gets the same number back, and with it the same car
      const back = this.gone.get(key), taken = new Set([...seats.map(([, p]) => p.id), ...this.meta.owners]); let id = 1; while (taken.has(id)) id++; seat = { id: back?.id ?? id, key, name: cleanName(m.name) || 'Racer', team: 0, seq: back?.seq ?? ++this.meta.seq, ready: !!back, racing: !!back?.racing && m.racing === true }; seat.team = this.team(back?.team ?? m.team, seat.id); this.gone.delete(key); this.save();
    }
    ws.serializeAttachment(seat); this.send(ws, { t: 'you', id: seat.id }); this.room();
  }
  private gone = new Map<string, Seat>();
  private start() {
    const s = this.seats(), n = s.length, cars = this.meta.cfg.bots ? MAX_CARS : n, people = s.map(([, p]) => p); for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [people[i], people[j]] = [people[j], people[i]]; }
    // friends start side by side in the middle of the field
    const first = Math.floor((cars - n) / 2), used = new Set(people.map((p) => p.team)), free = Array.from({ length: TEAMS }, (_, i) => i).filter((i) => !used.has(i)), grid: Slot[] = Array.from({ length: cars }, (_, i) => { const p = people[i - first]; return p ? { owner: p.id, name: p.name, team: p.team } : { owner: 0, name: '', team: free.shift() ?? 0 }; });
    for (const [w, p] of s) { p.ready = false; p.racing = true; w.serializeAttachment(p); } this.gone.clear(); this.meta.owners = grid.map((g) => g.owner); this.save(); this.all({ t: 'start', seed: Math.floor(Math.random() * 1e9), grid, cfg: this.meta.cfg }); this.room();
    if (this.waiting) clearTimeout(this.waiting); this.waiting = setTimeout(() => this.go(), LOAD_LIMIT);
  }
  private goIfReady() { if (this.seats().every(([, p]) => p.ready || !p.racing)) this.go(); }
  private go() { if (this.waiting) clearTimeout(this.waiting); this.waiting = null; this.all({ t: 'go', at: Date.now() + 500 }); }
  override webSocketClose(ws: WebSocket, code: number) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* already closed */ } this.left(ws); }
  override webSocketError(ws: WebSocket) { this.left(ws); }
  private left(ws: WebSocket) {
    const p = ws.deserializeAttachment() as Seat | null; if (p) { ws.serializeAttachment(null); if (p.racing) this.gone.set(p.key, p); }
    if (!this.seats().length) { if (this.waiting) clearTimeout(this.waiting); this.waiting = null; if (!this.gone.size) { this.meta = structuredClone(FIRST); void this.ctx.storage.deleteAll(); } return; } if (p) { this.room(); if (this.waiting) this.goIfReady(); }
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), m = /^\/api\/room\/([A-Z]{5})$/.exec(url.pathname); if (!m || !isCode(m[1])) return new Response('Not found', { status: 404 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 }); const from = req.headers.get('Origin'); if (from && new URL(from).host !== url.host) return new Response('Forbidden', { status: 403 });
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(req);
  },
} satisfies ExportedHandler<Env>;
