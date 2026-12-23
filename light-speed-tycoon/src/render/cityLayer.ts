// The town's ground, built once per city: the board it all stands on, roads and
// their markings, and grit on rocky streets; plus the street overlays (the
// stronger rock texture while planning underground runs, the $/ft cost overlay
// and the storm-exposure overlay). Builders return plain geometry; Scene owns
// the meshes.

import type { BufferGeometry } from 'three';
import {
  AERIAL_COST_PER_FT,
  MAKE_READY_COST_PER_POLE,
  POLE_SPACING_FT,
  UNDERGROUND_COST_PER_FT,
  UNDERGROUND_ROCK_SURCHARGE_PER_FT,
} from '../sim/balance';
import { segmentCostPerFt } from '../sim/network';
import type { CableMethod, City, CppBand, ExposureBand, SegmentId, StreetSegment } from '../sim/types';
import { cityExposure, exposureBand } from '../sim/weather';
import type { Bounds } from './camera';
import { hashInt, mapExit, straightRuns, streetLattice } from './geometry';
import { Soup, roundRectPoints } from './soup';
import type { Line } from './soup';
import type { Theme } from './theme';

/** Heights of the flat layers above the grass (world px), low to high, far enough apart not to flicker. */
export const LEVEL = {
  curb: 0.1,
  lot: 0.14,
  walk: 0.24,
  road: 0.26,
  marking: 0.36,
  grit: 0.46,
  bore: 0.6,
  overlay: 0.75,
  rock: 0.85,
  shade: 1,
  plan: 1.3,
  mark: 1.7,
} as const;

/** The two ends of a street on its centre line (world px). */
export function segmentLine(city: City, segment: SegmentId | StreetSegment, theme: Theme): Line {
  const seg = typeof segment === 'number' ? (city.segments[segment] as StreetSegment) : segment;
  const a = city.nodes[seg.a];
  const b = city.nodes[seg.b];
  const c = theme.cell;
  return { ax: (a?.x ?? 0) * c, ay: (a?.y ?? 0) * c, bx: (b?.x ?? 0) * c, by: (b?.y ?? 0) * c };
}

/** World rect of the board: the map plus a grass margin. */
export function boardBounds(city: City, theme: Theme): Bounds {
  const c = theme.cell;
  const m = theme.board.margin * c;
  return { x: -m, y: -m, w: city.width * c + 2 * m, h: city.height * c + 2 * m };
}

/**
 * World rect around the built-up town: the middle 90% of day-0 lots plus a
 * margin, so the opening view frames houses rather than empty countryside.
 */
export function townBounds(city: City, theme: Theme): Bounds {
  const lots = city.parcels.filter((p) => p.appearsDay === 0);
  if (lots.length === 0) return boardBounds(city, theme);
  const xs = lots.map((p) => p.x + p.w / 2).sort((a, b) => a - b);
  const ys = lots.map((p) => p.y + p.h / 2).sort((a, b) => a - b);
  const pick = (v: number[], q: number) => v[Math.min(v.length - 1, Math.floor(q * v.length))] ?? 0;
  const pad = 2;
  const c = theme.cell;
  const x0 = Math.max(0, pick(xs, 0.05) - pad);
  const y0 = Math.max(0, pick(ys, 0.05) - pad);
  const x1 = Math.min(city.width, pick(xs, 0.95) + pad);
  const y1 = Math.min(city.height, pick(ys, 0.95) + pad);
  return { x: x0 * c, y: y0 * c, w: (x1 - x0) * c, h: (y1 - y0) * c };
}

/** The board: a thick slab of lawn and soil with rounded corners, and its soft shadow. */
function addBoard(soup: Soup, city: City, theme: Theme): void {
  const b = boardBounds(city, theme);
  const { radius, shadow, grass, rim, soil, thickness } = theme.board;
  const edge = roundRectPoints(b, radius, 6);
  const drop = { x: b.x + 26, y: b.y + 40, w: b.w, h: b.h };
  soup.roundRect(drop, radius, -thickness - 6, shadow, 1, 6);
  soup.poly(edge, 0, grass);
  const skirt = (from: number, to: number, color: string) => {
    edge.forEach((p, i) => {
      const q = edge[(i + 1) % edge.length] as [number, number];
      soup.quad([q[0], to, q[1]], [p[0], to, p[1]], [p[0], from, p[1]], [q[0], from, q[1]], color);
    });
  };
  skirt(0, -thickness * 0.3, rim);
  skirt(-thickness * 0.3, -thickness, soil);
}

/**
 * Roads as plain rectangles (streets are axis-aligned) plus a disc at every
 * node for the rounded junctions, over a slightly wider curb. Streets that run
 * off the map carry on to the board edge instead of ending in a turnaround
 * bulb. Busy crossings get zebra stripes.
 */
function addRoads(soup: Soup, city: City, theme: Theme): void {
  const { road } = theme;
  const c = theme.cell;
  const lattice = streetLattice(city);
  const margin = theme.board.margin * c;
  // Widest road meeting each node sizes its junction disc and stops centre dashes short of it.
  const nodeHalf = new Float32Array(city.nodes.length);
  for (const seg of city.segments) {
    const half = road.width[seg.streetClass] / 2;
    nodeHalf[seg.a] = Math.max(nodeHalf[seg.a] ?? 0, half);
    nodeHalf[seg.b] = Math.max(nodeHalf[seg.b] ?? 0, half);
  }
  const exits = city.nodes.map((n) => mapExit(city, lattice, n.id));
  // Dead ends widen into a turnaround bulb; map exits have no junction at all.
  const junction = (id: number) => (exits[id] ? 0 : (nodeHalf[id] ?? 0) * (lattice.degree[id] === 1 ? road.culDeSac : 1));

  const pave = (grow: number, level: number, color: string) => {
    const strip = (l: Line, half: number) => soup.line(l, 2 * half, level, color);
    for (const seg of city.segments) {
      const half = road.width[seg.streetClass] / 2 + grow;
      strip(segmentLine(city, seg, theme), half);
      for (const id of [seg.a, seg.b]) {
        const out = exits[id];
        const n = city.nodes[id];
        if (out && n) strip({ ax: n.x * c, ay: n.y * c, bx: n.x * c + out.dx * margin, by: n.y * c + out.dy * margin }, half);
      }
    }
    for (const n of city.nodes) {
      if ((nodeHalf[n.id] ?? 0) === 0 || exits[n.id]) continue;
      soup.disc(n.x * c, n.y * c, junction(n.id) + grow, level, color, 1, lattice.degree[n.id] === 1 ? 28 : 16);
    }
  };
  pave(road.edgeWidth, LEVEL.curb, road.edge);
  pave(0, LEVEL.road, road.fill);

  // Centre dashes follow whole straight runs so they don't break where citygen
  // splits a long street, and stop short of junctions and bulbs.
  for (const run of straightRuns(city, lattice)) {
    const a = city.nodes[run.a];
    const b = city.nodes[run.b];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y) * c;
    const ux = ((b.x - a.x) * c) / len;
    const uy = ((b.y - a.y) * c) / len;
    // Positive trims pull an end in from its junction; a map exit instead extends to the board edge.
    const trim = (id: number) => (exits[id] ? -margin : junction(id) + road.gap);
    const ta = trim(run.a);
    const tb = trim(run.b);
    const line: Line = { ax: a.x * c + ux * ta, ay: a.y * c + uy * ta, bx: b.x * c - ux * tb, by: b.y * c - uy * tb };
    soup.dashes(line, road.centerLineWidth, road.dash, road.gap, LEVEL.marking, road.centerLine);
  }

  // Zebra stripes where a main road meets others.
  for (const seg of city.segments) {
    if (seg.streetClass === 'local') continue;
    const l = segmentLine(city, seg, theme);
    const len = Math.hypot(l.bx - l.ax, l.by - l.ay);
    const ux = (l.bx - l.ax) / len;
    const uy = (l.by - l.ay) / len;
    const half = road.width[seg.streetClass] / 2;
    for (const [id, x, y, dir] of [
      [seg.a, l.ax, l.ay, 1],
      [seg.b, l.bx, l.by, -1],
    ] as const) {
      if ((lattice.degree[id] ?? 0) < 3) continue;
      const near = (nodeHalf[id] ?? 0) + 1.4;
      for (let across = -half + 1.6; across <= half - 1.2; across += 2.4) {
        const cx = x - uy * across;
        const cy = y + ux * across;
        soup.line(
          { ax: cx + ux * dir * near, ay: cy + uy * dir * near, bx: cx + ux * dir * (near + 3.4), by: cy + uy * dir * (near + 3.4) },
          1.1,
          LEVEL.marking,
          road.crossing,
        );
      }
    }
  }
}

/**
 * Grit on rocky streets (StreetSegment.rock): a subtle scatter across the
 * road, or (`strong`) a denser, darker one for while the underground tool is
 * active. Deterministic per segment. Returns the number of rock segments.
 */
export function addRock(soup: Soup, city: City, theme: Theme, strong: boolean): number {
  const { road, rock } = theme;
  const step = strong ? 6 : 8;
  const size = strong ? 2.3 : 1.7;
  const rows = strong ? [-0.66, -0.22, 0.22, 0.66] : [-0.5, 0.05, 0.55];
  let count = 0;
  for (const seg of city.segments) {
    if (!seg.rock) continue;
    count++;
    const l = segmentLine(city, seg, theme);
    const len = Math.hypot(l.bx - l.ax, l.by - l.ay);
    if (len <= 0) continue;
    const ux = (l.bx - l.ax) / len;
    const uy = (l.by - l.ay) / len;
    const half = road.width[seg.streetClass] / 2;
    let i = 0;
    for (let t = step / 2; t < len; t += step, i++) {
      rows.forEach((row, k) => {
        const h = hashInt(seg.id * 7919 + i * 31 + k);
        // Staggered rows, nudged a little so the grit doesn't read as a grid.
        const along = t + ((i + k) % 2 === 0 ? 0 : step / 2) + (((h & 0xff) / 255) - 0.5) * step * 0.5;
        if (along <= 0 || along >= len) return;
        const across = (row + ((((h >>> 8) & 0xff) / 255) - 0.5) * 0.18) * half;
        const x = l.ax + ux * along - uy * across;
        const y = l.ay + uy * along + ux * across;
        soup.rect({ x: x - size / 2, y: y - size / 2, w: size, h: size }, strong ? LEVEL.rock : LEVEL.grit, strong ? rock.strong : rock.stipple);
      });
    }
  }
  return count;
}

/** Everything flat and permanent: board, roads, markings, grit. */
export function buildGround(city: City, theme: Theme): BufferGeometry {
  const soup = new Soup();
  addBoard(soup, city, theme);
  addRoads(soup, city, theme);
  addRock(soup, city, theme, false);
  return soup.geometry();
}

/** What the $/ft overlay prices: one method, or per street the cheaper method it can be built with. */
export type CostOverlayMode = CableMethod | 'cheapest';

/**
 * All-in $/ft for cabling `seg` under an overlay mode (network.segmentCostPerFt,
 * before per-order fees); null where the method can't be built (aerial
 * without poles).
 */
export function overlayCostPerFt(seg: StreetSegment, mode: CostOverlayMode): number | null {
  if (mode !== 'cheapest') return segmentCostPerFt(seg, mode);
  const under = segmentCostPerFt(seg, 'underground');
  const aerial = segmentCostPerFt(seg, 'aerial');
  if (aerial === null) return under;
  if (under === null) return aerial;
  return Math.min(aerial, under);
}

/**
 * Where the overlay's colors change, in $/ft, from the build rates: green up
 * to halfway between typical aerial (strand plus make-ready at the usual pole
 * spacing) and an underground bore in soil, amber up to halfway between soil
 * and rock, red above. So aerial streets read green, soil bores amber and rock
 * red, in every mode, whatever the tuned rates are. (A single cost-per-passing
 * threshold would paint every underground street the same red.)
 */
export function costOverlayThresholds(): { green: number; amber: number } {
  const aerial = AERIAL_COST_PER_FT + MAKE_READY_COST_PER_POLE / POLE_SPACING_FT;
  const soil = UNDERGROUND_COST_PER_FT;
  const rock = UNDERGROUND_COST_PER_FT + UNDERGROUND_ROCK_SURCHARGE_PER_FT;
  return { green: (aerial + soil) / 2, amber: (soil + rock) / 2 };
}

/** The overlay's color band for a street's all-in $/ft (see costOverlayThresholds); null where it can't be built. */
export function overlayBand(seg: StreetSegment, mode: CostOverlayMode): CppBand | null {
  const perFt = overlayCostPerFt(seg, mode);
  if (perFt === null) return null;
  const { green, amber } = costOverlayThresholds();
  return perFt <= green ? 'green' : perFt <= amber ? 'amber' : 'red';
}

/** Every street colored by its $/ft band (theme.cpp), or the "can't build" color. */
export function addCostOverlay(soup: Soup, city: City, theme: Theme, mode: CostOverlayMode): void {
  const buckets: Record<CppBand | 'none', Line[]> = { green: [], amber: [], red: [], none: [] };
  for (const seg of city.segments) buckets[overlayBand(seg, mode) ?? 'none'].push(segmentLine(city, seg, theme));
  const { costOverlay } = theme;
  // A hair higher per band, so the pricier color wins where streets meet.
  (['none', 'green', 'amber', 'red'] as const).forEach((band, i) => {
    const color = band === 'none' ? costOverlay.none : theme.cpp[band];
    for (const l of buckets[band]) soup.line(l, costOverlay.width, LEVEL.overlay + i * 0.05, color, costOverlay.alpha, true);
  });
}

/** The storm-exposure overlay's bands, least to most exposed (drawn in this order, so exposed streets sit on top). */
export const EXPOSURE_BANDS: readonly ExposureBand[] = ['sheltered', 'moderate', 'exposed'];

/** Every street's storm-exposure band (weather.exposureBand of weather.cityExposure), by segment id. */
export function exposureBands(city: City): ExposureBand[] {
  const exposure = cityExposure(city);
  return city.segments.map((seg) => exposureBand(exposure[seg.id] ?? 1));
}

/**
 * Every street colored by its storm-exposure band (theme.exposureOverlay).
 * Returns how many streets it drew in each band.
 */
export function addExposureOverlay(soup: Soup, city: City, theme: Theme): Record<ExposureBand, number> {
  const buckets: Record<ExposureBand, Line[]> = { sheltered: [], moderate: [], exposed: [] };
  const bands = exposureBands(city);
  for (const seg of city.segments) buckets[bands[seg.id] ?? 'moderate'].push(segmentLine(city, seg, theme));
  const { exposureOverlay } = theme;
  EXPOSURE_BANDS.forEach((band, i) => {
    for (const l of buckets[band]) soup.line(l, exposureOverlay.width, LEVEL.overlay + i * 0.05, exposureOverlay.band[band], exposureOverlay.alpha, true);
  });
  return { sheltered: buckets.sheltered.length, moderate: buckets.moderate.length, exposed: buckets.exposed.length };
}
