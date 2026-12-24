import { DRIVERS } from '../data/drivers';
import { TEAMS } from '../data/teams';
import type { Slot } from '../net/proto';

export interface Starter {
  team: number;
  name: string;
  /** what fits into the narrow list during the race */ code: string;
  human: boolean;
}
export interface Grid {
  cars: Starter[];
  /** my place on it */ player: number;
}
/** where the player starts against the computer */
const PLAYER_SLOT = 6;

const you = (team: number): Starter => ({ team, name: 'You', code: 'YOU', human: true });
const bot = (team: number): Starter => ({ team, name: DRIVERS[team][0], code: DRIVERS[team][1], human: false });

export const loneGrid = (team: number): Grid => ({ cars: [you(team)], player: 0 });

/** everyone else drives for the teams that are left; `lead` puts my car first, as behind the menu */
export function soloGrid(team: number, lead: boolean): Grid {
  const player = lead ? 0 : PLAYER_SLOT,
    others = TEAMS.map((_, i) => i).filter((i) => i !== team);
  return { player, cars: TEAMS.map((_, i) => (i === player ? you(team) : bot(others.shift()!))) };
}

export function onlineGrid(slots: Slot[], me: number): Grid {
  return {
    player: slots.findIndex((s) => s.owner === me),
    cars: slots.map((s) => {
      if (s.owner === me) return you(s.team);
      return s.owner ? { team: s.team, name: s.name, code: s.name, human: true } : bot(s.team);
    }),
  };
}
