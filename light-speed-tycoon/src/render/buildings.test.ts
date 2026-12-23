import { describe, expect, it } from 'vitest';
import { newGame } from '../sim/game';
import { makeGridCity } from '../sim/testing/fixtures';
import type { City, Parcel } from '../sim/types';
import { buildingPlans, planBuilding } from './buildings';
import { frontageSide, lotRect, streetLattice } from './geometry';
import { toyTown } from './theme';

const gap = toyTown.lot.curbGap;

function plan(city: City, p: Parcel) {
  return planBuilding(city, streetLattice(city), p, toyTown)!;
}

describe('building placement', () => {
  it('faces every building at the street that serves it, its walk ending at that curb', () => {
    const city = makeGridCity({ parcelKinds: () => ({ kind: 'mdu', units: 12 }) });
    const lattice = streetLattice(city);
    // Fronts 1st St above it, and its neighbor behind fronts 2nd St below.
    const north = city.parcels.find((p) => p.x === 1 && p.y === 0)!;
    const south = city.parcels.find((p) => p.x === 1 && p.y === 1)!;
    const lot = lotRect(lattice, north, toyTown);
    expect(plan(city, north)).toMatchObject({ side: 'top', id: 'walk-up' });
    expect(plan(city, north).curb.y).toBeCloseTo(lot.y - gap);
    // The curb is the edge of the serving street's pavement.
    expect(plan(city, north).curb.y).toBeCloseTo(north.y * toyTown.cell + toyTown.road.width.local / 2);
    const southLot = lotRect(lattice, south, toyTown);
    expect(plan(city, south).side).toBe('bottom');
    expect(plan(city, south).curb.y).toBeCloseTo(southLot.y + southLot.h + gap);
  });

  it('follows the serving street round a corner lot, never just the nearest street', () => {
    const city = makeGridCity({});
    // The corner lot at (0, 0) touches 1st St (top) and A Ave (left); serve it from A Ave.
    const corner = city.parcels.find((p) => p.x === 0 && p.y === 0)!;
    corner.segment = 9;
    const lot = lotRect(streetLattice(city), corner, toyTown);
    expect(plan(city, corner).side).toBe('left');
    expect(plan(city, corner).curb.x).toBeCloseTo(lot.x - gap);
  });

  it('picks a bigger building for more apartments', () => {
    const of = (units: number) => {
      const city = makeGridCity({ parcelKinds: () => ({ kind: 'mdu', units }) });
      return plan(city, city.parcels[0]!).id;
    };
    expect([of(8), of(24), of(40)]).toEqual(['walk-up', 'mid-rise', 'tower']);
  });

  it('keeps every building of a generated town on its own lot, on its serving side', () => {
    const { city } = newGame(12345);
    const plans = buildingPlans(city, toyTown);
    expect(plans.filter((p) => p !== null).length).toBeGreaterThan(city.parcels.length * 0.95);
    for (const p of city.parcels) {
      const b = plans[p.id];
      if (!b) continue;
      expect(b.side).toBe(frontageSide(city, p));
      expect(b.scale).toBeGreaterThan(0);
      expect(b.box.x).toBeGreaterThanOrEqual(b.lot.x - 0.01);
      expect(b.box.y).toBeGreaterThanOrEqual(b.lot.y - 0.01);
      expect(b.box.x + b.box.w).toBeLessThanOrEqual(b.lot.x + b.lot.w + 0.01);
      expect(b.box.y + b.box.h).toBeLessThanOrEqual(b.lot.y + b.lot.h + 0.01);
    }
  });
});
