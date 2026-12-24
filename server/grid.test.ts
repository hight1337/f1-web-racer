import { describe, expect, it } from 'vitest';
import { freeTeam, startingGrid, TEAMS } from './grid';

const people = [
  { id: 4, name: 'Ann', team: 2 },
  { id: 9, name: 'Bob', team: 7 },
];
describe('starting grid of a room', () => {
  it('puts friends next to each other in the middle, everybody in a team of their own', () => {
    const grid = startingGrid(people, true);
    expect(grid).toHaveLength(10);
    expect(new Set(grid.map((g) => g.team)).size).toBe(TEAMS);
    expect(grid.flatMap((g, i) => (g.owner ? [i] : []))).toEqual([4, 5]);
    for (const p of people) expect(grid.find((g) => g.owner === p.id)).toMatchObject({ name: p.name, team: p.team });
  });
  it('has nobody but the friends when bots are off', () => {
    expect(
      startingGrid(people, false)
        .map((g) => g.owner)
        .sort(),
    ).toEqual([4, 9]);
  });
  it('shuffles who starts in front', () => {
    const first = (r: number) => startingGrid(people, false, () => r)[0].owner;
    expect(first(0)).not.toBe(first(0.99));
  });
});
describe('team of a newcomer', () => {
  it('is the wanted one when free, the next free one otherwise', () => {
    expect(freeTeam(3, new Set())).toBe(3);
    expect(freeTeam(9, new Set([9, 0]))).toBe(1);
  });
  it('survives nonsense', () => {
    for (const bad of [undefined, null, 'x', 1.5, NaN, -3, 1e9]) {
      const t = freeTeam(bad, new Set());
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(TEAMS);
    }
  });
});
