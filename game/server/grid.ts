import { MAX_CARS, type Slot } from '../src/net/proto';

export const TEAMS = 10;
interface Driver {
  id: number;
  name: string;
  team: number;
}
/** friends start side by side in the middle of the field, in random order; bots get the teams that are left */
export function startingGrid(drivers: Driver[], bots: boolean, random: () => number = Math.random): Slot[] {
  const people = [...drivers],
    cars = bots ? MAX_CARS : people.length,
    first = Math.floor((cars - people.length) / 2);
  for (let i = people.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [people[i], people[j]] = [people[j], people[i]];
  }
  const taken = new Set(people.map((p) => p.team)),
    free = Array.from({ length: TEAMS }, (_, i) => i).filter((t) => !taken.has(t));
  return Array.from({ length: cars }, (_, i) => {
    const p = people[i - first];
    return p ? { owner: p.id, name: p.name, team: p.team } : { owner: 0, name: '', team: free.shift() ?? 0 };
  });
}
/** the wanted team, or the next one nobody has */
export function freeTeam(want: unknown, taken: ReadonlySet<number>) {
  const from = Number.isInteger(want) ? (((want as number) % TEAMS) + TEAMS) % TEAMS : 0;
  for (let k = 0; k < TEAMS; k++) if (!taken.has((from + k) % TEAMS)) return (from + k) % TEAMS;
  return from;
}
