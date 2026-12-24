/** Messages between the game and the room server. Shared by both sides. */
export const MAX_CARS = 10,
  SEND_EVERY = 3,
  NAME_MAX = 14;
export interface Cfg {
  track: string;
  laps: number;
  level: number;
  bots: boolean;
}
export interface Player {
  id: number;
  name: string;
  team: number;
  host: boolean;
  racing: boolean;
  /** crossed the line, may still look at the results */ done: boolean;
}
/** one place on the starting grid; owner 0 is a bot, driven by the host */
export interface Slot {
  owner: number;
  name: string;
  team: number;
}
export type ToServer =
  | {
      t: 'hello';
      key: string;
      name: string;
      team: number;
      cfg: Cfg;
      /** still in the middle of a race after a dropped connection */ racing: boolean;
    }
  | { t: 'me'; name?: string; team?: number }
  | { t: 'cfg'; cfg: Partial<Cfg> }
  | { t: 'start' }
  | { t: 'ready' }
  | { t: 'lobby' }
  | { t: 'ping'; c: number }
  | { t: 'fin'; car: number; time: number; best: number; pen: number };
export type ToClient =
  | { t: 'you'; id: number }
  | { t: 'room'; players: Player[]; cfg: Cfg }
  | { t: 'full' }
  | { t: 'start'; seed: number; grid: Slot[]; cfg: Cfg }
  | { t: 'go'; at: number }
  | { t: 'pong'; c: number; s: number }
  | { t: 'fin'; car: number; time: number; best: number; pen: number };
/** what is left of a name after everything that is not plain text is taken out */
export const cleanName = (s: unknown) =>
  String(s ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e<>&"'`\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX);
export const LAPS = [3, 5, 10];
export const newCode = () => {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ',
    b = crypto.getRandomValues(new Uint32Array(5));
  return Array.from(b, (v) => a[v % a.length]).join('');
};
export const isCode = (s: string | null): s is string => !!s && /^[A-Z]{5}$/.test(s);
