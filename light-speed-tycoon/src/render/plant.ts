// Where outside plant stands: which curb the poles are on, which curb a bore
// runs under, and where a corner's vault and cabinet go. Pure geometry (world
// px), shared by the layers that draw cable, the tool previews and the crews,
// so a planned run shows on exactly the poles it will be built on.
//
// The view looks north, so whatever is on the ground by a south curb hides
// behind the houses there, while a cable up on poles shows over them. So
// poles line the south curb of east-west streets and the east curb of
// north-south ones, and the two lines meet at every crossing's south-east
// corner on one shared pole. Underground runs keep to the north and west
// curbs and meet in a vault on the north-west corner. A cabinet stands on the
// north-east corner. A street with n poles to rent (streets.polesOnSegment)
// has them evenly along it: its corner pole and n - 1 between the corners.
//
// The central office stands in the middle of its crossing, on an island, so
// there the corner pole, vault and cabinet move out past its walls.

import { polesOnSegment, segmentsAtNode } from '../sim/streets';
import type { City, NodeId, SegmentId } from '../sim/types';
import { mapExit, streetLattice } from './geometry';
import type { Theme } from './theme';

export interface Spot {
  x: number;
  y: number;
}

/** World px per metre: a map cell is 60 ft. The kit's models are built in metres. */
export const PX_PER_M = 40 / (60 * 0.3048);
/** Height of the fiber on a pole (world px), and of the pole itself. */
export const FIBER_H = 6.7 * PX_PER_M;
export const POLE_H = 10.4 * PX_PER_M;
/** From the road's edge to the pole line, and to the bore (world px). */
const POLE_OFF = 1.7;
const VAULT_OFF = 1.7;
/** From the road's edges to a cabinet's middle. */
const CABINET_OFF = 3.6;
/** How far the fiber hangs off the pole's middle, toward the street. */
const ARM = 0.62 * PX_PER_M;
/** The central office: px per metre of its model, and how far from the crossing's middle its corner plant stands. */
export const CO_SCALE = 1.1 * PX_PER_M;
export const CO_CLEAR = { x: 21, y: 13 } as const;

export interface Plant {
  /** Each node's corner pole. */
  corner: Spot[];
  /** Each node's vault (handhole), where underground runs meet. */
  vault: Spot[];
  /** Where a cabinet at each node stands. */
  cabinet: Spot[];
}

const cache = new WeakMap<City, Plant>();

export function plantOf(city: City, theme: Theme): Plant {
  const cached = cache.get(city);
  if (cached) return cached;
  const c = theme.cell;
  const lattice = streetLattice(city);
  const plant: Plant = { corner: [], vault: [], cabinet: [] };
  for (const n of city.nodes) {
    // Half-widths of the widest east-west and north-south streets here.
    let across = 0;
    let along = 0;
    let away: Spot | null = null;
    for (const id of segmentsAtNode(city, n.id)) {
      const seg = city.segments[id];
      const a = seg && city.nodes[seg.a];
      const b = seg && city.nodes[seg.b];
      if (!seg || !a || !b) continue;
      const half = theme.road.width[seg.streetClass] / 2;
      if (a.y === b.y) across = Math.max(across, half);
      else along = Math.max(along, half);
      const other = a.id === n.id ? b : a;
      away = { x: Math.sign(other.x - n.x), y: Math.sign(other.y - n.y) };
    }
    const x = n.x * c;
    const y = n.y * c;
    // A dead end widens into a turnaround bulb: stop short of it.
    let bx = 0;
    let by = 0;
    if (lattice.degree[n.id] === 1 && away && !mapExit(city, lattice, n.id)) {
      const bulb = Math.max(across, along) * theme.road.culDeSac;
      bx = away.x * bulb;
      by = away.y * bulb;
    }
    if (n.id === city.coNode) {
      plant.corner.push({ x: x + CO_CLEAR.x, y: y + CO_CLEAR.y });
      plant.vault.push({ x: x - CO_CLEAR.x, y: y - CO_CLEAR.y });
      plant.cabinet.push({ x: x + CO_CLEAR.x + 3, y: y - CO_CLEAR.y - 1 });
      continue;
    }
    const off = (half: number, gap: number) => (half > 0 ? half + gap : 0);
    plant.corner.push({ x: x + bx + off(along, POLE_OFF), y: y + by + off(across, POLE_OFF) });
    plant.vault.push({ x: x + bx - off(along, VAULT_OFF), y: y + by - off(across, VAULT_OFF) });
    plant.cabinet.push({ x: x + bx + Math.max(along, 4) + CABINET_OFF, y: y + by - Math.max(across, 4) - CABINET_OFF });
  }
  cache.set(city, plant);
  return plant;
}

const lerp = (a: Spot, b: Spot, t: number): Spot => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** The poles along a street, corner to corner (both ends included); just the two ends' places on a street without poles. */
export function polesAlong(city: City, segment: SegmentId, theme: Theme): Spot[] {
  const seg = city.segments[segment];
  if (!seg) return [];
  const { corner } = plantOf(city, theme);
  const a = corner[seg.a];
  const b = corner[seg.b];
  if (!a || !b) return [];
  const n = Math.max(1, polesOnSegment(seg));
  return Array.from({ length: n + 1 }, (_, k) => lerp(a, b, k / n));
}

/** The two ends of a street's underground run. */
export function boreLine(city: City, segment: SegmentId, theme: Theme): [Spot, Spot] | null {
  const seg = city.segments[segment];
  if (!seg) return null;
  const { vault } = plantOf(city, theme);
  const a = vault[seg.a];
  const b = vault[seg.b];
  return a && b ? [a, b] : null;
}

/** Where the fiber hangs at each pole along a street (street side of the pole), corner to corner. */
export function fiberAlong(city: City, segment: SegmentId, theme: Theme): Spot[] {
  const seg = city.segments[segment];
  const eastWest = seg !== undefined && city.nodes[seg.a]?.y === city.nodes[seg.b]?.y;
  const poles = polesAlong(city, segment, theme);
  return poles.map((p, k) =>
    // At a corner both streets' cables hang from the same clamp, facing the crossing.
    k === 0 || k === poles.length - 1
      ? { x: p.x - ARM * 0.7, y: p.y - ARM * 0.7 }
      : eastWest
        ? { x: p.x, y: p.y - ARM }
        : { x: p.x - ARM, y: p.y },
  );
}

/** Where the cabinet at a node stands. */
export function cabinetSpot(city: City, node: NodeId, theme: Theme): Spot {
  return plantOf(city, theme).cabinet[node] ?? { x: 0, y: 0 };
}

/** Every town pole once: where it stands, and whether its street runs east-west. */
export function townPoles(city: City, theme: Theme): { x: number; y: number; eastWest: boolean }[] {
  const poles: { x: number; y: number; eastWest: boolean }[] = [];
  const corners = new Map<NodeId, number>();
  for (const seg of city.segments) {
    if (!seg.hasPoles) continue;
    const eastWest = city.nodes[seg.a]?.y === city.nodes[seg.b]?.y;
    const spots = polesAlong(city, seg.id, theme);
    spots.forEach((p, k) => {
      const node = k === 0 ? seg.a : k === spots.length - 1 ? seg.b : null;
      if (node !== null) {
        const seen = corners.get(node);
        if (seen !== undefined) {
          const pole = poles[seen];
          if (pole && eastWest) pole.eastWest = true;
          return;
        }
        corners.set(node, poles.length);
      }
      poles.push({ ...p, eastWest });
    });
  }
  return poles;
}
