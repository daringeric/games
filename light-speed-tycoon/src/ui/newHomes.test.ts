import { describe, expect, it } from 'vitest';
import { newGame } from '../sim/game';
import type { GameState } from '../sim/types';
import { NEW_HOMES_DAYS, newHomesAreas, planForArea, townSoon } from './newHomes';
import { isEmpty, totalsOf, worthOf } from './planDraft';

const SEEDS = [1, 11, 12345];
const at = (seed: number, day: number): GameState => ({ ...newGame(seed), day });
const homesComing = (state: GameState, segment: number) =>
  state.city.parcels.filter((p) => p.segment === segment && p.appearsDay > state.day && p.appearsDay <= state.day + NEW_HOMES_DAYS).reduce((n, p) => n + p.units, 0);

describe('areas with new homes', () => {
  it('gathers neighboring streets into a few circles, none in two of them', () => {
    const state = at(12345, 400);
    const areas = newHomesAreas(state);
    expect(areas.length).toBeGreaterThan(1);
    expect(areas.length).toBeLessThanOrEqual(5);
    const streets = areas.flatMap((a) => a.segments);
    expect(new Set(streets).size).toBe(streets.length);
    // Six streets side by side are one place, not six notices.
    expect(areas[0]!.segments.length).toBeGreaterThanOrEqual(6);
    expect(areas.map((a) => a.homes)).toEqual(areas.map((a) => a.homes).sort((a, b) => b - a));
    for (const a of areas) {
      expect(a.homes).toBe(a.segments.reduce((n, id) => n + homesComing(state, id), 0));
      for (const id of a.segments) {
        const s = state.city.segments[id]!;
        for (const n of [s.a, s.b]) expect(Math.hypot(state.city.nodes[n]!.x - a.x, state.city.nodes[n]!.y - a.y)).toBeLessThan(a.radius);
      }
    }
  });

  it('leaves out streets with cable and days too far off', () => {
    const state = at(12345, 400);
    const [first] = newHomesAreas(state);
    state.network.spans = first!.segments.map((segment) => ({ segment }) as (typeof state.network.spans)[number]);
    expect(newHomesAreas(state).flatMap((a) => a.segments)).not.toContain(first!.segments[0]);
    expect(newHomesAreas(at(12345, 1800))).toEqual([]);
  });

  it('plans every area so that nearly all its new homes are lit, counted before they stand', () => {
    for (const seed of SEEDS) {
      const state = at(seed, 400);
      const before = JSON.stringify(state);
      for (const area of newHomesAreas(state)) {
        const draft = planForArea(state, area, 0)!;
        expect(draft).not.toBeNull();
        expect(isEmpty(draft)).toBe(false);
        const soon = townSoon(state, state.day + NEW_HOMES_DAYS);
        const { lit, homes } = worthOf(soon, draft);
        const reached = area.segments.filter((id) => lit.includes(id)).reduce((n, id) => n + homesComing(state, id), 0);
        expect(reached / area.homes).toBeGreaterThan(0.8);
        expect(homes).toBeGreaterThan(worthOf(state, draft).homes);
        const { loose, noPoles } = totalsOf(soon, draft);
        expect([loose.segments, loose.cabinets, noPoles]).toEqual([[], [], []]);
      }
      expect(JSON.stringify(state)).toBe(before);
    }
  });
});
