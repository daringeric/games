// Which toy stands on each lot, and where: pure placement (world px), so the
// buildings, the drops to them, the tool marks at their doors and clicking on
// them all agree. A building always faces the one street that serves it
// (Parcel.segment): its front walk runs out to that curb.

import type { City, Parcel } from '../sim/types';
import { frontageSide, hashInt, lotFrame, lotRect, streetLattice, vary } from './geometry';
import type { Rect, Side, StreetLattice } from './geometry';
import { PX_PER_M } from './plant';
import type { Theme } from './theme';

export type BuildingId = 'cottage' | 'ranch' | 'two-story' | 'farmhouse' | 'corner-shop' | 'diner' | 'office' | 'walk-up' | 'mid-rise' | 'tower';

/** Each model's extent on the ground (metres, street side +z), its door's x, its height and where a drop lands. */
export const FOOTPRINT: Record<BuildingId, { x0: number; x1: number; z0: number; z1: number; door: number; height: number; eave: number }> = {
  cottage: { x0: -4.6, x1: 4.6, z0: -5.1, z1: 3.4, door: 0, height: 6.3, eave: 3 },
  ranch: { x0: -6.6, x1: 6.3, z0: -4.9, z1: 2.6, door: -2.2, height: 4.7, eave: 2.7 },
  'two-story': { x0: -5.4, x1: 6, z0: -5.3, z1: 2.8, door: -1.6, height: 8.4, eave: 5.4 },
  farmhouse: { x0: -7.4, x1: 7.9, z0: -6.4, z1: 2.8, door: -3.6, height: 6.8, eave: 3.1 },
  'corner-shop': { x0: -4.7, x1: 4.7, z0: -5.1, z1: 3.8, door: 0.6, height: 5.8, eave: 4 },
  diner: { x0: -6.3, x1: 6.3, z0: -4.8, z1: 1.3, door: 0, height: 6.7, eave: 3.5 },
  office: { x0: -5.2, x1: 5.2, z0: -5.8, z1: 3.7, door: 0, height: 11, eave: 6 },
  'walk-up': { x0: -7.6, x1: 7.6, z0: -6.7, z1: 3.2, door: 0, height: 8.2, eave: 5 },
  'mid-rise': { x0: -6.2, x1: 6.2, z0: -6.8, z1: 3.6, door: -2, height: 17.5, eave: 6 },
  tower: { x0: -6.7, x1: 6.7, z0: -7, z1: 5.3, door: 0, height: 33, eave: 6 },
};

export interface BuildingPlan {
  id: BuildingId;
  /** The lot, and the building's ground rect inside it (world px). */
  lot: Rect;
  box: Rect;
  /** The model's origin, turn and px per metre. */
  x: number;
  y: number;
  turn: number;
  scale: number;
  /** Building height, world px. */
  height: number;
  /** Where the front walk meets the serving street's curb. */
  curb: { x: number; y: number };
  /** The front walk (or driveway apron), curb to door. */
  walk: Rect;
  /** Where a drop from the pole lands, and how high. */
  eave: { x: number; y: number; h: number };
  side: Side;
}

/** Turn that points a model's street side (+z) at each side of its lot, and which way its +x then runs along the frontage. */
const FACING: Record<Side, { turn: number; along: 1 | -1 }> = {
  bottom: { turn: 0, along: 1 },
  top: { turn: Math.PI, along: -1 },
  left: { turn: -Math.PI / 2, along: 1 },
  right: { turn: Math.PI / 2, along: -1 },
};

/** Largest model scale per kind of lot, in multiples of true size: buildings grow a little to fill a big lot. */
const MAX_GROW = { home: 1.5, smb: 1.9, mdu: 2.1 } as const;

function pickModel(parcel: Parcel, front: number, depth: number, hash: number): BuildingId {
  if (parcel.kind === 'mdu') return parcel.units <= 15 ? 'walk-up' : parcel.units <= 30 ? 'mid-rise' : 'tower';
  if (parcel.kind === 'smb') {
    if (front < 30) return 'corner-shop';
    return (['corner-shop', 'diner', 'office', 'corner-shop', 'office'] as const)[hash % 5] ?? 'corner-shop';
  }
  if (front >= 58 && depth >= 34) return 'farmhouse';
  if (front < 31) return hash % 3 === 0 ? 'two-story' : 'cottage';
  return (['cottage', 'ranch', 'two-story', 'cottage', 'two-story'] as const)[hash % 5] ?? 'cottage';
}

/** The building on a lot, or null when streets leave the lot no room to show one. */
export function planBuilding(city: City, lattice: StreetLattice, parcel: Parcel, theme: Theme): BuildingPlan | null {
  const lot = lotRect(lattice, parcel, theme);
  if (lot.w <= 2 || lot.h <= 2) return null;
  const side = frontageSide(city, parcel);
  const f = lotFrame(lot, side);
  const hash = hashInt(parcel.id);
  const id = pickModel(parcel, f.front, f.depth, hash);
  const m = FOOTPRINT[id];
  const setback = parcel.kind === 'home' ? Math.min(6, Math.max(2, f.depth * 0.13)) : Math.min(14, Math.max(2, f.depth * 0.12));
  const width = m.x1 - m.x0;
  const deep = m.z1 - m.z0;
  const scale = Math.min(MAX_GROW[parcel.kind] * PX_PER_M, (f.front - 2) / width, (f.depth - setback - 1.5) / deep);
  const { turn, along } = FACING[side];
  // Slide the house along its lot a little, so rows don't look stamped.
  const room = Math.max(0, f.front - width * scale - 2);
  const left = 1 + room * (0.3 + 0.4 * vary(hash, 16));
  // The model's origin along the frontage (u) and into the lot (v).
  const u = left + (along > 0 ? -m.x0 : m.x1) * scale;
  const v = setback + m.z1 * scale;
  const origin = f.point(u, v);
  const doorU = u + along * m.door * scale;
  const walkW = (parcel.kind === 'home' ? 1.3 : 2.2) * PX_PER_M;
  return {
    id,
    lot,
    box: f.toWorld(left, setback, width * scale, deep * scale),
    x: origin.x,
    y: origin.y,
    turn,
    scale,
    height: m.height * scale,
    curb: f.point(doorU, -theme.lot.curbGap),
    walk: f.toWorld(doorU - walkW / 2, -theme.lot.curbGap, walkW, setback + theme.lot.curbGap + m.z1 * scale * 0.5),
    eave: { ...f.point(doorU + along * scale * 1.6, v - scale * 1.2), h: m.eave * scale },
    side,
  };
}

const cache = new WeakMap<City, (BuildingPlan | null)[]>();

/** Every parcel's building plan, by parcel id. */
export function buildingPlans(city: City, theme: Theme): readonly (BuildingPlan | null)[] {
  let plans = cache.get(city);
  if (!plans) {
    const lattice = streetLattice(city);
    plans = city.parcels.map((p) => planBuilding(city, lattice, p, theme));
    cache.set(city, plans);
  }
  return plans;
}
