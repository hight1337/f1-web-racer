import { TEAMS } from '../data/teams';
import { TRACKS } from '../data/tracks';
import { LAPS } from '../net/proto';
import { read, write } from './storage';

export interface Settings {
  track: string;
  team: number;
  mode: 'race' | 'time';
  laps: number;
  level: number;
  /** racing line: 0 off, 1 full, 2 braking zones only */
  guide: number;
  gfx: 0 | 1 | 2;
  volume: number;
}
export type Change = <K extends keyof Settings>(key: K, value: Settings[K]) => void;

/** opponents: skill is a share of the car's limit, care is how much the field waits for the player */
export const LEVELS = [
  { name: 'Rookie', skill: 0.76, care: 1 },
  { name: 'Amateur', skill: 0.86, care: 0.9 },
  { name: 'Pro', skill: 0.94, care: 0.55 },
  { name: 'Ace', skill: 1.0, care: 0.2 },
] as const;

const DEFAULTS: Settings = {
  track: 'monza',
  team: 1,
  mode: 'race',
  laps: 3,
  level: 0,
  guide: 1,
  gfx: 2,
  volume: 0.35,
};

export function loadSettings(): Settings {
  const s = read('.set', DEFAULTS);
  const index = (v: unknown, count: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < count;
  if (!Object.hasOwn(TRACKS, s.track)) s.track = DEFAULTS.track;
  if (!LAPS.includes(s.laps)) s.laps = DEFAULTS.laps;
  if (!index(s.team, TEAMS.length)) s.team = DEFAULTS.team;
  if (!index(s.level, LEVELS.length)) s.level = DEFAULTS.level;
  if (!index(s.guide, 3)) s.guide = DEFAULTS.guide;
  if (!index(s.gfx, 3)) s.gfx = DEFAULTS.gfx;
  if (!Number.isFinite(s.volume)) s.volume = DEFAULTS.volume;
  return s;
}
export const saveSettings = (s: Settings) => write('.set', s);
