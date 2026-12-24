import type { Entry } from '../sim/race';
import { HEAD } from './sync';
import type { Cfg, Player, Slot, ToClient, ToServer } from './proto';

type Start = Extract<ToClient, { t: 'start' }>;
export type Status = 'connecting' | 'open' | 'lost' | 'full' | 'elsewhere';
const RETRY = [300, 700, 1500, 3000, 5000, 5000, 5000];
/** one key per tab: the room recognises a player who comes back after a dropped connection */
const tabKey = () => { let k = ''; try { k = sessionStorage.getItem('f1-web-racer.key') ?? ''; } catch { /* private mode */ } if (!k) { k = Array.from(crypto.getRandomValues(new Uint32Array(4)), (v) => v.toString(36)).join(''); try { sessionStorage.setItem('f1-web-racer.key', k); } catch { /* private mode */ } } return k; };

/** The connection to a room: who is in it, the shared clock, and packets with other cars waiting for their moment. */
export class Online {
  me = 0; players: Player[] = []; cfg: Cfg; status: Status = 'connecting'; grid: Slot[] = []; /** server time of tick 0 of the race */ t0 = 0; inRace = false; rtt = 0;
  onRoom: () => void = () => {}; onStart: (m: Start) => void = () => {}; onFinish: (m: Extract<ToClient, { t: 'fin' }>) => void = () => {};
  private ws: WebSocket | null = null; private tries = 0; private closed = false; private samples: { rtt: number; off: number }[] = []; private off = 0; private offAt = 0; private queue: { tick: number; data: ArrayBuffer }[] = []; private pings = 0; private timer = 0;
  constructor(readonly code: string, private name: string, private team: number, cfg: Cfg) { this.cfg = cfg; this.connect(); }

  private connect() {
    const ws = (this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/room/${this.code}`)); ws.binaryType = 'arraybuffer';
    ws.onopen = () => { this.tries = 0; this.pings = 0; this.samples = []; this.send({ t: 'hello', key: tabKey(), name: this.name, team: this.team, cfg: this.cfg, racing: this.inRace }); this.ping(); };
    ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => { if (typeof e.data === 'string') this.message(JSON.parse(e.data) as ToClient); else if (this.inRace && this.t0 && e.data.byteLength > HEAD) { this.queue.push({ tick: new DataView(e.data).getUint32(2), data: e.data }); if (this.queue.length > 400) this.queue.splice(0, 200); } };
    ws.onclose = (e) => { if (this.ws !== ws || this.closed) return; clearTimeout(this.timer); if (e.code === 4000 || e.code === 4001) { this.status = e.code === 4000 ? 'full' : 'elsewhere'; this.onRoom(); return; } if (this.tries >= RETRY.length) { this.status = 'lost'; this.onRoom(); return; } this.status = 'connecting'; this.onRoom(); setTimeout(() => { if (!this.closed) this.connect(); }, RETRY[this.tries++]); };
  }
  private message(m: ToClient) {
    switch (m.t) {
      case 'you': this.me = m.id; this.status = 'open'; break;
      case 'room': { this.players = m.players; this.cfg = m.cfg; const p = this.mine; if (p) { this.name = p.name; this.team = p.team; } this.onRoom(); break; }
      case 'start': this.grid = m.grid; this.t0 = 0; this.queue = []; this.inRace = true; this.onStart(m); break;
      case 'go': if (this.inRace) this.t0 = m.at; break;
      case 'fin': this.onFinish(m); break;
      case 'pong': { const now = performance.now(), rtt = now - m.c; this.samples.push({ rtt, off: m.s + rtt / 2 - now }); if (this.samples.length > 14) this.samples.shift(); this.rtt = Math.min(...this.samples.map((s) => s.rtt)); if (!this.t0 || this.samples.length === 1 || Math.abs(this.best - this.off) > 400) this.off = this.best; break; }
      case 'full': this.status = 'full'; this.onRoom();
    }
  }
  private ping() { if (this.ws?.readyState !== WebSocket.OPEN) return; this.send({ t: 'ping', c: performance.now() }); this.timer = window.setTimeout(() => this.ping(), ++this.pings < 8 ? 200 : 2000); }
  /** the quickest round trip gives the truest clock */
  private get best() { return this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).off; }
  /** server time; corrections are fed in slowly so the race never jumps */
  now() { const p = performance.now(), dt = Math.min(1000, p - this.offAt); this.offAt = p; if (this.samples.length) this.off += Math.max(-dt * 0.02, Math.min(dt * 0.02, this.best - this.off)); return p + this.off; }
  send(m: ToServer) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  state(b: ArrayBuffer) { const w = this.ws; if (w?.readyState === WebSocket.OPEN && w.bufferedAmount < 4000) w.send(b); }
  /** packets whose moment has come */
  take(tick: number): ArrayBuffer[] { const out: ArrayBuffer[] = []; this.queue = this.queue.filter((q) => { if (q.tick > tick) return true; out.push(q.data); return false; }); return out; }
  get mine() { return this.players.find((p) => p.id === this.me); }
  get host() { return this.players.find((p) => p.host); }
  get isHost() { return !!this.mine?.host; }
  private here(id: number) { return id > 0 && this.players.some((p) => p.id === id && p.racing); }
  /** bots, and cars whose player has left, are driven by the first player still in the race */
  drives(e: Entry) { const o = this.grid[e.id]?.owner ?? 0; if (o === this.me) return true; return !this.here(o) && (this.players.find((p) => p.racing)?.id ?? this.me) === this.me; }
  trusts(e: Entry, from: number) { const o = this.grid[e.id]?.owner ?? 0; return o === from || !this.here(o); }
  leaveRace() { this.inRace = false; this.t0 = 0; this.queue = []; this.send({ t: 'lobby' }); }
  close() { this.closed = true; clearTimeout(this.timer); this.ws?.close(1000); this.ws = null; }
}
