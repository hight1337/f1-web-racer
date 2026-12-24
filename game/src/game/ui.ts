import type { Nav } from './input';
import { LAPS, NAME_MAX, type Cfg } from '../net/proto';
import type { Online } from '../net/online';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export interface LobbyActs { copy(): Promise<boolean>; cfg(c: Partial<Cfg>): void; team(d: number): void; name(n: string): void; start(): void; leave(): void }
import { TEAMS } from '../data/teams'; import { TRACKS } from '../data/tracks'; import type { Entry, Race } from '../sim/race'; import type { Track } from '../sim/track';
export interface Settings { track: string; team: number; mode: 'race' | 'time'; laps: number; level: number; guide: number; gfx: 0 | 1 | 2; volume: number }
export const LEVELS = /** name, share of the car's limit, how much the field waits for the player */ [['Rookie', 0.76, 1], ['Amateur', 0.86, 0.9], ['Pro', 0.94, 0.55], ['Ace', 1.0, 0.2]] as const;
const el = <K extends keyof HTMLElementTagNameMap>(t: K, cls = '', html = '') => { const e = document.createElement(t); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
export const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
export const fmt = (t: number) => { if (!isFinite(t) || t <= 0) return '–:––.–––'; const ms = Math.round(t * 1000), m = Math.floor(ms / 60000); return `${m}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; };
export const place = (n: number) => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
function outline(pts: { x: number; z: number }[], w: number, h: number, pad: number) { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const p of pts) { a = Math.min(a, p.x); b = Math.max(b, p.x); c = Math.min(c, p.z); d = Math.max(d, p.z); } const k = Math.min((w - 2 * pad) / (b - a), (h - 2 * pad) / (d - c)), ox = (w - (b - a) * k) / 2, oy = (h - (d - c) * k) / 2, f = (x: number, z: number) => [ox + (x - a) * k, oy + (z - c) * k] as const; return { f, d: 'M' + pts.map((p) => f(p.x, p.z).map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z' }; }
/** ink that reads on a team colour */
const teamInk = (n: number) => { const r = n >> 16, g = (n >> 8) & 255, b = n & 255; return r * 0.3 + g * 0.59 + b * 0.11 > 150 ? '#111' : '#fff'; };
/** the menu accent: the team's main colour, or its accent when the main one is too dark to see */
const accent = (i: number) => { const t = TEAMS[i], l = (n: number) => (n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11; return l(t.main) < 45 ? t.accent : t.main; };

export class UI {
  readonly root = document.getElementById('ui')!; private menuEl: HTMLElement | null = null; private hud: HTMLElement | null = null; private overEl: HTMLElement | null = null; private q: Record<string, HTMLElement> = {}; private rows: { r: HTMLElement; c: HTMLElement[] }[] = []; private revs: HTMLElement[] = []; private dots: SVGCircleElement[] = []; private mapf: ((x: number, z: number) => readonly [number, number]) | null = null; private loadEl: HTMLElement; private lightEls: HTMLElement[] = [];
  constructor() { this.loadEl = el('div', 'load', 'Preparing the track<div><i></i></div>'); this.root.append(this.loadEl); }
  loading(k: number) { this.loadEl.style.opacity = k >= 1 ? '0' : '1'; (this.loadEl.querySelector('i') as HTMLElement).style.transform = `scaleX(${Math.max(0.05, k)})`; if (k >= 1) setTimeout(() => { if (this.loadEl.style.opacity === '0') this.loadEl.hidden = true; }, 500); else this.loadEl.hidden = false; }
  theme(team: number) { const a = accent(team); document.documentElement.style.setProperty('--team', hex(a)); document.documentElement.style.setProperty('--on', teamInk(a)); }
  /** main screen: one track, one team, start. Everything else lives in the settings */
  menu(s: Settings, best: Record<string, number>, change: (k: keyof Settings, v: number | string) => void, go: () => void, friends: () => void) {
    this.clear(); const m = (this.menuEl = el('div', 'menu')), ids = Object.keys(TRACKS); this.root.append(m);
    const arrow = (dir: number, name: string, f: () => void) => { const b = el('button', 'arr', `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${dir < 0 ? 'M15 4 7 12l8 8' : 'M9 4l8 8-8 8'}"/></svg>`); b.setAttribute('aria-label', name); b.onclick = f; return b; };
    const pick = (label: string, step: (d: number) => void) => { const w = el('div', 'pick'), v = el('div', 'val'); v.setAttribute('aria-live', 'polite'); w.append(arrow(-1, `Previous ${label}`, () => step(-1)), v, arrow(1, `Next ${label}`, () => step(1))); return { w, v }; };
    const home = () => {
      m.className = 'menu'; m.replaceChildren(el('h1', '', 'F1 Web Racer'));
      const tr = pick('track', (d) => { s.track = ids[(ids.indexOf(s.track) + d + ids.length) % ids.length]; change('track', s.track); show(); }), te = pick('team', (d) => { s.team = (s.team + d + TEAMS.length) % TEAMS.length; change('team', s.team); show(); });
      const goB = el('button', 'go', 'Start race'), sub = el('div', 'sub'), tt = el('button', 'link', 'Time trial'), st = el('button', 'link', 'Settings'); goB.onclick = () => { change('mode', 'race'); go(); }; tt.onclick = () => { change('mode', 'time'); go(); }; st.onclick = options;
      const show = () => { const t = TRACKS[s.track], o = outline(t.data.points.filter((_, i) => i % 3 === 0).map((p) => ({ x: p[0], z: -p[1] })), 150, 110, 5), c = TEAMS[s.team]; tr.v.innerHTML = `<svg class="shape" viewBox="0 0 150 110" aria-hidden="true"><path d="${o.d}"/></svg><b>${t.title}</b><span class="num">${best[s.track] ? 'Best lap ' + fmt(best[s.track]) : t.place}</span>`; te.v.innerHTML = `<b>${c.name}</b><i style="background:linear-gradient(90deg, ${hex(c.main)} 60%, ${hex(c.second)} 60% 82%, ${hex(c.accent)} 82%)"></i>`; };
      const fr = el('button', 'go second', 'Play with friends'); fr.onclick = friends; show(); sub.append(tt, st); m.append(tr.w, te.w, goB, fr, sub);
    };
    const options = () => {
      m.className = 'menu opts'; const back = el('button', 'go cancel', 'Done'); back.onclick = home; m.replaceChildren(el('h1', '', 'Settings'));
      const row = <T extends number>(name: string, k: keyof Settings, items: [string, T][]) => { const p = pick(name.toLowerCase(), (d) => { const i = Math.max(0, items.findIndex((q) => q[1] === s[k])), n = items[(i + d + items.length) % items.length][1]; (s as unknown as Record<string, number>)[k] = n; change(k, n); show(); }), show = () => { p.v.innerHTML = `<b>${(items.find((q) => q[1] === s[k]) ?? items[0])[0]}</b>`; }; show(); const r = el('div', 'opt'); r.append(el('span', '', name), p.w); m.append(r); };
      row('Laps', 'laps', [['3', 3], ['5', 5], ['10', 10]]); row('Opponents', 'level', LEVELS.map(([n], i) => [n, i])); row('Racing line', 'guide', [['Off', 0], ['Braking only', 2], ['Full', 1]]); row('Graphics', 'gfx', [['Low', 0], ['Medium', 1], ['High', 2]]); row('Sound', 'volume', [['Off', 0], ['Quiet', 0.35], ['Loud', 0.75]]);
      m.append(back, el('div', 'keys', this.padOn ? '<b>Left stick</b> steers, <b>RT</b> gas, <b>LT</b> brake<br><b>A</b> opens DRS<br><b>Y</b> camera, <b>B</b> look back<br><b>View</b> back to the track' : '<b>Arrows</b> or <b>WASD</b> drive<br><b>E</b> opens DRS<br><b>C</b> camera, <b>B</b> look back<br><b>R</b> back to the track')); m.scrollTop = 0;
    };
    home(); this.light();
  }
  private lob: ((n: Online) => void) | null = null;
  /** the room: invite link, who is here, what we race. Only the host sees arrows that change the race */
  lobby(n: Online, a: LobbyActs) {
    this.clear(); const m = (this.menuEl = el('div', 'menu lobby')), ids = Object.keys(TRACKS); this.root.append(m); const arrow = (d: number, name: string, f: () => void) => { const b = el('button', 'arr', `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d < 0 ? 'M15 4 7 12l8 8' : 'M9 4l8 8-8 8'}"/></svg>`); b.setAttribute('aria-label', name); b.onclick = f; return b; };
    const pick = (label: string, step: (d: number) => void) => { const w = el('div', 'pick'), v = el('div', 'val'); w.append(arrow(-1, `Previous ${label}`, () => step(-1)), v, arrow(1, `Next ${label}`, () => step(1))); return { w, v }; }, row = (name: string, step: (d: number) => void) => { const p = pick(name.toLowerCase(), step), r = el('div', 'opt'); r.append(el('span', '', name), p.w); return { r, v: p.v }; };
    const turn = <T,>(list: T[], now: T, d: number) => list[(Math.max(0, list.indexOf(now)) + d + list.length) % list.length];
    const copy = el('button', 'go second', 'Copy invite link'), list = el('div', 'people'), name = el('input') as HTMLInputElement, tr = pick('track', (d) => a.cfg({ track: turn(ids, n.cfg.track, d) })), te = pick('team', a.team), laps = row('Laps', (d) => a.cfg({ laps: turn(LAPS, n.cfg.laps, d) })), bots = row('Bots', (d) => { const all: (number | -1)[] = [-1, 0, 1, 2, 3], v = turn(all, n.cfg.bots ? n.cfg.level : -1, d); a.cfg(v < 0 ? { bots: false } : { bots: true, level: v }); }), goB = el('button', 'go', 'Start race') as HTMLButtonElement, note = el('div', 'note'), sub = el('div', 'sub'), leave = el('button', 'link cancel', 'Leave');
    name.maxLength = NAME_MAX; name.spellcheck = false; name.autocomplete = 'off'; name.setAttribute('aria-label', 'Your name'); const done = () => { const v = name.value.trim(); if (v && v !== n.mine?.name) a.name(v); else if (n.mine) name.value = n.mine.name; }; name.onblur = done; name.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') name.blur(); };
    copy.onclick = async () => { copy.textContent = (await a.copy()) ? 'Link copied' : 'Copy the address of this page'; setTimeout(() => { copy.textContent = 'Copy invite link'; }, 2200); }; goB.onclick = () => a.start(); leave.onclick = () => a.leave(); sub.append(leave); m.append(el('h1', '', 'Your room'), copy, list, te.w, tr.w, laps.r, bots.r, goB, note, sub);
    this.lob = () => {
      const c = n.cfg, t = TRACKS[c.track] ?? TRACKS.monza, mine = n.mine, host = n.isHost, open = n.status === 'open' && !!mine; for (const w of [tr.w, laps.r, bots.r]) w.classList.toggle('fixed', !host);
      tr.v.innerHTML = `<b>${t.title}</b>`; laps.v.innerHTML = `<b>${c.laps}</b>`; bots.v.innerHTML = `<b>${c.bots ? LEVELS[c.level][0] : 'Off'}</b>`; const tm = TEAMS[mine?.team ?? 0]; te.v.innerHTML = `<b>${tm.name}</b><i style="background:linear-gradient(90deg, ${hex(tm.main)} 60%, ${hex(tm.second)} 60% 82%, ${hex(tm.accent)} 82%)"></i>`;
      const had = document.activeElement === name; list.replaceChildren(...n.players.map((p) => { const r = el('div', 'man'), x = TEAMS[p.team], i = el('i'); i.style.background = `linear-gradient(${hex(x.main)} 55%, ${hex(x.accent)} 55%)`; r.append(i); if (p.id === n.me) { if (!had) name.value = p.name; r.append(name); } else { const b = el('b'); b.textContent = p.name; r.append(b); } r.append(el('em', '', p.racing ? 'racing' : p.host ? 'host' : '')); return r; })); if (had) name.focus();
      const h = n.host?.name ?? 'the host'; goB.hidden = open && !host; goB.disabled = !open; note.textContent = n.status === 'full' ? 'This room is full. Ask for a new link or open your own room.' : n.status === 'elsewhere' ? 'This room is open in another tab.' : n.status === 'lost' ? 'No connection to the room. Leave and try again.' : !open ? 'Connecting...' : !host ? `${h} starts the race` : n.players.length < 2 ? 'Send the link to a friend, they join from the browser' : '';
    }; this.lob(n); this.light();
  }
  /** wider list for players' names */
  named() { this.root.querySelector('.tower')?.classList.add('named'); }
  refreshLobby(n: Online) { if (this.menuEl?.classList.contains('lobby')) this.lob?.(n); }
  race(tr: Track, race: Race, showHint: boolean) {
    this.clear(); const h = (this.hud = el('div', 'hud')), time = race.cfg.mode === 'time'; this.rows = []; this.revs = []; this.dots = [];
    const tw = el('div', 'tower num', time ? '<div class="pos"><b></b></div>' : '<div class="pos"><strong></strong><b></b></div>'); this.q.lap = tw.querySelector('b')!; if (!time) { this.q.pos = tw.querySelector('strong')!; for (let k = 0; k < 3; k++) { const r = el('div', 'row', '<span></span><i></i><b></b><em></em>'); tw.append(r); this.rows.push({ r, c: [...r.children] as HTMLElement[] }); } } h.append(tw);
    const ti = el('div', 'times num', '<b class="cur"></b><div><span>Best</span><b></b></div><p class="delta" hidden></p>'); this.q.delta = ti.querySelector('.delta')!; h.append(ti); this.q.curBox = this.q.cur = ti.querySelector('.cur')!; this.q.best = ti.querySelector(':scope > div b')!; this.q.bestBox = ti.querySelector(':scope > div')!;
    const da = el('div', 'dash num', `<div class="rev">${'<i></i>'.repeat(15)}</div><div class="sp"><div class="v"><span></span><small>km/h</small></div><div class="g"></div></div><span class="drs">DRS</span>`); h.append(da); this.revs = [...da.querySelectorAll<HTMLElement>('.rev i')]; this.q.v = da.querySelector('.v span')!; this.q.g = da.querySelector('.g')!; this.q.drs = da.querySelector('.drs')!;
    const pts = Array.from({ length: Math.ceil(tr.n / 6) }, (_, i) => ({ x: tr.x[i * 6], z: tr.z[i * 6] })), o = outline(pts, 214, 176, 9); this.mapf = o.f; const mp = el('div', 'map', `<svg viewBox="0 0 214 176" width="100%" height="100%"><path d="${o.d}" stroke="rgba(8,10,13,.75)" stroke-width="8"/><path d="${o.d}" stroke="#eef1f5" stroke-width="3"/></svg>`); h.append(mp); const sv = mp.querySelector('svg')!; for (const e of [...race.entries].reverse()) { const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle'), me = e === race.me; c.setAttribute('r', me ? '6.5' : '4.6'); c.setAttribute('fill', hex(accent(e.team))); c.setAttribute('stroke', me ? '#fff' : '#0b0d11'); c.setAttribute('stroke-width', me ? '2.2' : '1.2'); sv.append(c); this.dots[e.id] = c; }
    this.q.toast = el('div', 'toast'); this.q.lights = el('div', 'lights', '<i></i>'.repeat(5)); this.lightEls = [...this.q.lights.children] as HTMLElement[]; this.q.lights.hidden = time; this.q.wrong = el('div', 'wrong', 'Wrong way'); this.q.wrong.hidden = true; for (const k of ['l', 'r']) { const d = (this.q['near' + k] = el('div', 'near ' + k, `<svg viewBox="0 0 24 60" aria-hidden="true"><path d="${k === 'l' ? 'M20 4 6 30l14 26' : 'M4 4l14 26L4 56'}"/></svg>`)); d.hidden = true; h.append(d); } h.append(this.q.toast, this.q.lights, this.q.wrong); this.q.hint = el('div', 'hint', this.padOn ? '<b>RT LT</b> gas and brake <b>A</b> DRS <b>View</b> back to track <b>Menu</b> pause' : '<b>Arrows</b> drive <b>E</b> DRS <b>R</b> back to track <b>Esc</b> pause'); this.q.hint.hidden = !showHint; h.append(this.q.hint); this.root.append(h);
  }
  lights(n: number) { this.lightEls.forEach((l, i) => { l.className = i < n ? 'r' : ''; }); } lightsOff() { this.lights(0); setTimeout(() => { if (this.q.lights) this.q.lights.hidden = true; }, 700); setTimeout(() => { if (this.q.hint) this.q.hint.hidden = true; }, 7000); }
  hush() { this.q.toast?.replaceChildren(); }
  toast(t: string, cls = '', ms = 2600) { const b = this.q.toast; if (!b) return; while (b.children.length > 1) b.firstChild!.remove(); const d = el('div', cls + ' num'); d.textContent = t; b.append(d); setTimeout(() => d.remove(), ms); }
  /** a car hides beside me, out of the camera's sight */
  sides(l: boolean, r: boolean) { const q = this.q; if (!q.nearl) return; q.nearl.hidden = !l; q.nearr.hidden = !r; }
  /** time against the ghost */
  delta(v: number | null) { const e = this.q.delta; if (!e) return; e.hidden = v === null; if (v !== null) { e.textContent = (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(2); e.className = v <= 0 ? 'delta up' : 'delta down'; } }
  /** cheap things every frame */
  dash(c: { kmh: number; gear: number; rpm: number }, drs: 0 | 1 | 2 | 3, rev: boolean) { const q = this.q; if (!q.v) return; const v = String(Math.round(c.kmh)), g = rev ? 'R' : String(c.gear); if (q.v.textContent !== v) q.v.textContent = v; if (q.g.textContent !== g) q.g.textContent = g; const n = Math.round(((c.rpm - 5200) / 6500) * 15); this.revs.forEach((r, i) => { const k = i < n ? (i < 6 ? 'a' : i < 11 ? 'b' : 'c') : ''; if (r.className !== k) r.className = k; }); const d = ['drs', 'drs ok', 'drs use', 'drs open'][drs]; if (q.drs.className !== d) { q.drs.className = d; } }
  /** text that changes slowly */
  slow(r: Race, codes: string[], alert: string) {
    const me = r.me!, q = this.q, set = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; }; if (!q.lap) return; const race = r.cfg.mode === 'race'; set(q.lap, race ? `Lap ${Math.max(1, Math.min(me.lap + 1, r.cfg.laps))} of ${r.cfg.laps}` : `Lap ${Math.max(1, me.lap + 1)}`); set(q.cur, me.lap < 0 ? '0:00.0' : fmt(r.time - me.lapStart).slice(0, -2)); q.curBox.className = me.valid ? 'cur' : 'cur bad'; q.bestBox.hidden = !isFinite(me.best); set(q.best, fmt(me.best)); q.wrong.hidden = !alert; if (alert) set(q.wrong, alert);
    // only the cars that matter right now: the one ahead, you, the one behind
    if (race) { const now = place(me.pos), was = q.pos.textContent; if (was !== now) { q.pos.className = !was || !r.started ? '' : parseInt(was) > me.pos ? 'up' : 'down'; q.pos.replaceWith((q.pos = q.pos.cloneNode() as HTMLElement)); q.pos.textContent = now; } const top = Math.max(0, Math.min(r.order.length - 3, me.pos - 2)); this.rows.forEach((w, k) => { const e = r.order[top + k], c = e === me ? 'row me' : 'row'; if (w.r.className !== c) w.r.className = c; set(w.c[0], String(top + k + 1)); const t = TEAMS[e.team], col = `linear-gradient(${hex(t.main)} 55%, ${hex(t.accent)} 55%)`; if (w.c[1].dataset.c !== col) { w.c[1].dataset.c = col; w.c[1].style.background = col; } set(w.c[2], codes[e.id]); set(w.c[3], e === me || !r.started ? '' : e.pos < me.pos ? '-' + r.gapTo(me, e).toFixed(1) : '+' + r.gapTo(e, me).toFixed(1)); }); }
    for (const e of r.entries) { const [x, y] = this.mapf!(e.car.x, e.car.z), d = this.dots[e.id]; d.setAttribute('cx', x.toFixed(1)); d.setAttribute('cy', y.toFixed(1)); }
  }
  pause(a: { resume(): void; restart(): void; exit(): void }, online = false) { this.closeOver(); const o = (this.overEl = el('div', 'over')), b = el('div', 'box', `<h2>${online ? 'Race menu' : 'Paused'}</h2>`), mk = (t: string, f: () => void, c = '') => { const x = el('button', c, t); x.onclick = f; b.append(x); return x; }; const first = mk('Resume', a.resume, 'pri cancel'); if (!online) mk('Restart', a.restart); mk(online ? 'Leave race' : 'Main menu', a.exit); o.append(b); this.root.append(o); first.focus({ preventScroll: true }); this.light(); }
  private resKey = ''; private level = -1;
  results(r: Race, names: string[], a: { restart(): void; exit(): void }, online = false, level = -1) {
    this.level = level;
    this.closeOver(); if (this.hud) this.hud.hidden = true; const o = (this.overEl = el('div', 'over')), b = el('div', 'box wide'), bt = el('div', 'bt'), x = el('button', 'pri', online ? 'Back to the room' : 'Race again'), y = el('button', '', 'Main menu'); this.resKey = '';
    b.innerHTML = '<h2></h2><p class="tip" hidden></p><table class="num"><thead><tr><th></th><th>Driver</th><th>Team</th><th>Time</th><th>Best lap</th></tr></thead><tbody></tbody></table>'; x.onclick = a.restart; y.onclick = a.exit; bt.append(x, y); b.append(bt); o.append(b); this.root.append(o); this.refreshResults(r, names); x.focus({ preventScroll: true }); this.light();
  }
  /** the rest of the field keeps arriving while the table is open */
  refreshResults(r: Race, names: string[]) {
    const body = this.overEl?.querySelector('tbody'), key = r.order.map((e) => e.id + (e.done ? 'f' : '')).join(); if (!body || key === this.resKey) return; this.resKey = key; const me = r.me!, l = r.order[0]; this.overEl!.querySelector('h2')!.textContent = me.pos === 1 ? 'You won!' : `You finished ${place(me.pos)}`;
    // a race that was no contest: say where to change that
    const tip = this.overEl!.querySelector<HTMLElement>('.tip')!, lv = this.level, two = r.order[1], easy = lv >= 0 && lv < 3 && me.pos === 1 && !!two && r.time - me.done > 5 && (!two.done || two.done - me.done > 5), hard = lv > 0 && me.pos >= r.entries.length - 1 && r.entries.length > 3; tip.hidden = !easy && !hard; tip.textContent = easy ? `Too easy? Choose ${LEVELS[lv + 1][0]} opponents in Settings` : hard ? `Too fast? Choose ${LEVELS[lv - 1][0]} opponents in Settings` : '';
    body.innerHTML = r.order.map((e, i) => `<tr class="${e === me ? 'me' : ''}"><td>${i + 1}</td><td>${esc(names[e.id])}</td><td>${TEAMS[e.team].name}</td><td>${!e.done ? 'on track' : i === 0 ? fmt(e.done + e.penalty) : '+' + (e.done + e.penalty - l.done - l.penalty).toFixed(3)}${e.penalty ? ` (${e.penalty} s penalty)` : ''}</td><td>${fmt(e.best)}</td></tr>`).join('');
  }
  private sel: HTMLElement | null = null; /** a gamepad is plugged in: show its buttons in the hints */ padOn = false;
  private select(e: HTMLElement | null) { this.sel?.classList.remove('sel'); this.sel = e; if (e) { e.classList.add('sel'); e.scrollIntoView({ block: 'nearest' }); } }
  /** with a gamepad in hand the first button is lit as soon as a screen opens */
  private light() { if (this.padOn) this.navigate('up'); }
  unselect() { if (this.sel) this.select(null); }
  /** gamepad moves on whatever screen is open; a value with arrows on both sides is one stop */
  navigate(n: Nav) {
    const box = this.overEl ?? this.menuEl; if (!box) return; const stops = [...box.querySelectorAll<HTMLElement>('.pick, button:not(.arr)')].filter((q) => q.offsetParent && !q.closest('.fixed') && !(q as HTMLButtonElement).disabled), home = () => this.select(box.querySelector<HTMLElement>('.opt .pick') ?? box.querySelector<HTMLElement>('.go, .pri'));
    if (n === 'cancel') { const b = box.querySelector<HTMLElement>('.cancel'); if (b) { b.click(); if (this.menuEl?.isConnected && !this.overEl) this.navigate('up'); } return; }
    if (!this.sel || !box.contains(this.sel)) { home(); if (n !== 'ok' || !this.sel) return; } const s = this.sel!, i = stops.indexOf(s), pair = (a?: HTMLElement) => !!a && a.parentElement === s.parentElement && /^(sub|bt)$/.test(s.parentElement!.className);
    if (n === 'ok') { if (s.classList.contains('pick')) return; s.click(); if (!s.isConnected && box.isConnected) home(); }
    else if (n === 'left' || n === 'right') { if (s.classList.contains('pick')) s.querySelectorAll<HTMLElement>('.arr')[n === 'left' ? 0 : 1].click(); else { const t = stops[i + (n === 'left' ? -1 : 1)]; if (pair(t)) this.select(t); } }
    else { const step = n === 'up' ? -1 : 1; let j = i + step; while (pair(stops[j])) j += step; if (stops[j]) this.select(stops[j]); }
  }
  closeOver() { this.overEl?.remove(); this.overEl = null; }
  clear() { this.closeOver(); this.menuEl?.remove(); this.menuEl = null; this.hud?.remove(); this.hud = null; this.q = {}; }
}
export type { Entry };
