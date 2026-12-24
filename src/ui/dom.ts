import { TEAMS } from '../data/teams';

/** small helpers shared by every screen */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}
export function button(cls: string, text: string, click: () => void) {
  const b = el('button', cls, text);
  b.onclick = click;
  return b;
}
/** touches the page only when the text really changes */
export function setText(e: Element, text: string) {
  if (e.textContent !== text) e.textContent = text;
}
export function setClass(e: Element, cls: string) {
  if (e.className !== cls) e.className = cls;
}
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------------------------------------------------------------- text
export function formatTime(t: number) {
  if (!isFinite(t) || t <= 0) return '–:––.–––';
  const ms = Math.round(t * 1000),
    pad = (v: number, n: number) => String(v).padStart(n, '0');
  return `${Math.floor(ms / 60000)}:${pad(Math.floor(ms / 1000) % 60, 2)}.${pad(ms % 1000, 3)}`;
}
export const ordinal = (n: number) => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');

// ---------------------------------------------------------------- team colours
export const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
const brightness = (n: number) => (n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11;
/** the team's main colour, or its accent when the main one is too dark to see */
export const accent = (team: number) => {
  const t = TEAMS[team];
  return brightness(t.main) < 45 ? t.accent : t.main;
};
/** ink that reads on a colour */
export const inkOn = (colour: number) => (brightness(colour) > 150 ? '#111' : '#fff');
/** the narrow two-colour mark next to a driver's name */
export const teamMark = (team: number) =>
  `linear-gradient(${hex(TEAMS[team].main)} 55%, ${hex(TEAMS[team].accent)} 55%)`;
/** the team's name over a bar in its three colours */
export function teamLabel(team: number) {
  const t = TEAMS[team];
  return `<b>${t.name}</b><i style="background:linear-gradient(90deg, ${hex(t.main)} 60%, ${hex(t.second)} 60% 82%, ${hex(t.accent)} 82%)"></i>`;
}

// ---------------------------------------------------------------- pickers
/** the item `step` places after `now`, going round at the ends */
export const cycle = <T>(list: readonly T[], now: T, step: number) =>
  list[(Math.max(0, list.indexOf(now)) + step + list.length) % list.length];

function arrow(dir: -1 | 1, label: string, click: () => void) {
  const b = button(
    'arr',
    `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${dir < 0 ? 'M15 4 7 12l8 8' : 'M9 4l8 8-8 8'}"/></svg>`,
    click,
  );
  b.setAttribute('aria-label', label);
  return b;
}
export interface Picker {
  root: HTMLElement;
  value: HTMLElement;
}
/** a value with an arrow on each side */
export function picker(label: string, step: (dir: -1 | 1) => void): Picker {
  const root = el('div', 'pick'),
    value = el('div', 'val');
  value.setAttribute('aria-live', 'polite');
  root.append(
    arrow(-1, `Previous ${label}`, () => step(-1)),
    value,
    arrow(1, `Next ${label}`, () => step(1)),
  );
  return { root, value };
}
/** the same in one line with its name on the left */
export function pickerRow(name: string, step: (dir: -1 | 1) => void): Picker {
  const p = picker(name.toLowerCase(), step),
    root = el('div', 'opt');
  root.append(el('span', '', name), p.root);
  return { root, value: p.value };
}

// ---------------------------------------------------------------- track shapes
/** fits a closed line into a box; `map` places any other point on the same drawing */
export function outline(points: { x: number; z: number }[], width: number, height: number, pad: number) {
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    z0 = Math.min(z0, p.z);
    z1 = Math.max(z1, p.z);
  }
  const k = Math.min((width - 2 * pad) / (x1 - x0), (height - 2 * pad) / (z1 - z0)),
    ox = (width - (x1 - x0) * k) / 2,
    oy = (height - (z1 - z0) * k) / 2,
    map = (x: number, z: number) => [ox + (x - x0) * k, oy + (z - z0) * k] as const,
    path = points.map((p) => {
      const [x, y] = map(p.x, p.z);
      return `${x.toFixed(1)} ${y.toFixed(1)}`;
    });
  return { map, path: `M${path.join('L')}Z` };
}
