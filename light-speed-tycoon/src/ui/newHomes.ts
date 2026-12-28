// New homes on the way: the streets with no cable where homes are going up,
// gathered into areas for Juno's one notice about them, and a plan for each.
// The planning table (planner.ts) circles the areas on the map; picking one
// zooms in and puts its plan on the table. Homes that are not up yet count in
// that plan, so it is worked out on the town as it will be (townSoon). Pure.

import { applyCommand } from '../sim/game';
import { CABINET_REACH_FT } from '../sim/balance';
import { cornerName, segmentsWithin } from '../sim/streets';
import type { City, GameState, NodeId, SegmentId } from '../sim/types';
import { areaIdea } from './ideas';
import { EMPTY_DRAFT, edited } from './planDraft';
import type { Draft } from './planDraft';

/** Days ahead Juno looks, and how many homes in one area are worth a word. */
export const NEW_HOMES_DAYS = 120;
const AREA_MIN = 6;
/** The most areas shown at once: the biggest. */
const AREAS_MAX = 5;
/** Streets whose middles are nearer than this belong together, in grid units (a block is 2 to 5). */
const NEAR = 6;
/** Room between the streets and the circle around them, grid units. */
const RING_ROOM = 1.5;
/** The most cabinets one area's plan has. */
const CABINETS_MAX = 5;

export interface NewHomesArea {
  /** The streets without cable, the ones with the most new homes first. */
  segments: SegmentId[];
  homes: number;
  /** The day the first of them is up. */
  day: number;
  /** "Elm St & 4th St", about in the middle. */
  name: string;
  /** The circle around it, in grid units. */
  x: number;
  y: number;
  radius: number;
}

const middleOf = (city: City, id: SegmentId) => {
  const s = city.segments[id]!;
  const [a, b] = [city.nodes[s.a]!, city.nodes[s.b]!];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

/** Homes going up in the next NEW_HOMES_DAYS on streets with no cable, by street: how many, and from when. */
function comingBy(state: GameState): Map<SegmentId, { homes: number; day: number }> {
  const wired = new Set(state.network.spans.map((s) => s.segment));
  const coming = new Map<SegmentId, { homes: number; day: number }>();
  for (const p of state.city.parcels) {
    if (p.appearsDay <= state.day || p.appearsDay > state.day + NEW_HOMES_DAYS || wired.has(p.segment)) continue;
    const had = coming.get(p.segment);
    coming.set(p.segment, { homes: (had?.homes ?? 0) + p.units, day: Math.min(had?.day ?? Infinity, p.appearsDay) });
  }
  return coming;
}

/** The areas where new homes are on the way, the biggest first. */
export function newHomesAreas(state: GameState): NewHomesArea[] {
  const { city } = state;
  const coming = comingBy(state);
  const groups: SegmentId[][] = [];
  for (const id of [...coming.keys()].sort((a, b) => a - b)) {
    const at = middleOf(city, id);
    const near = (other: SegmentId) => {
      const m = middleOf(city, other);
      return Math.hypot(m.x - at.x, m.y - at.y) <= NEAR;
    };
    // This street may join groups that were apart until now.
    const touched = groups.filter((g) => g.some(near));
    for (const g of touched) groups.splice(groups.indexOf(g), 1);
    groups.push([...touched.flat(), id]);
  }
  return groups
    .map((group): NewHomesArea => {
      const segments = group.sort((a, b) => coming.get(b)!.homes - coming.get(a)!.homes || a - b);
      const ends = [...new Set(segments.flatMap((id) => [city.segments[id]!.a, city.segments[id]!.b]))].map((n) => city.nodes[n]!);
      const [xs, ys] = [ends.map((n) => n.x), ends.map((n) => n.y)];
      const x = (Math.min(...xs) + Math.max(...xs)) / 2;
      const y = (Math.min(...ys) + Math.max(...ys)) / 2;
      const far = (n: { x: number; y: number }) => Math.hypot(n.x - x, n.y - y);
      const middle = ends.reduce((a, b) => (far(b) < far(a) ? b : a));
      return {
        segments,
        homes: segments.reduce((n, id) => n + coming.get(id)!.homes, 0),
        day: Math.min(...segments.map((id) => coming.get(id)!.day)),
        name: cornerName(city, middle.id),
        x,
        y,
        radius: Math.max(...ends.map(far)) + RING_ROOM,
      };
    })
    .filter((a) => a.homes >= AREA_MIN)
    .sort((a, b) => b.homes - a.homes || a.segments[0]! - b.segments[0]!)
    .slice(0, AREAS_MAX);
}

const soon = new WeakMap<City, { until: number; city: City }>();

/** The town with the homes that are up by day `until` standing already. */
export function townSoon(state: GameState, until: number): GameState {
  if (until <= state.day) return state;
  let known = soon.get(state.city);
  if (known?.until !== until) soon.set(state.city, (known = { until, city: { ...state.city, parcels: state.city.parcels.map((p) => (p.appearsDay > 0 && p.appearsDay <= until ? { ...p, appearsDay: 0 } : p)) } }));
  return { ...state, city: known!.city };
}

/** The corner whose cabinet reaches the most of `homes` still without one; a cabinet that stands wins a tie. */
function bestCorner(state: GameState, left: ReadonlyMap<SegmentId, number>, tried: ReadonlySet<NodeId>): NodeId | null {
  const { city, network } = state;
  const corners = [...network.cabinets.map((c) => c.node), ...[...left.keys()].flatMap((id) => [city.segments[id]!.a, city.segments[id]!.b])];
  let best: { node: NodeId; homes: number } | null = null;
  for (const node of new Set(corners)) {
    if (tried.has(node)) continue;
    const homes = segmentsWithin(city, node, CABINET_REACH_FT).reduce((n, { segment }) => n + (left.get(segment) ?? 0), 0);
    if (homes > (best?.homes ?? 0)) best = { node, homes };
  }
  return best?.node ?? null;
}

/**
 * Juno's plan for `area`: cabinets and cable for the streets with new homes,
 * whatever they cost (the table says when it is too much), then the good
 * streets next to them while `budget` lasts. Null when nothing can be lit.
 */
export function planForArea(state: GameState, area: NewHomesArea, budget: number): Draft | null {
  const town = townSoon(state, state.day + NEW_HOMES_DAYS);
  const { city, ...rest } = town;
  // Every part is priced with the ones before it ordered.
  const after: GameState = { ...structuredClone(rest), city };
  after.finance.cash = 1e12;
  const coming = comingBy(state);
  const left = new Map(area.segments.map((id) => [id, coming.get(id)?.homes ?? 0]));
  const tried = new Set<NodeId>();
  let draft = EMPTY_DRAFT;
  let spent = 0;
  const add = (node: NodeId, most: number, only?: ReadonlySet<SegmentId>): void => {
    const idea = areaIdea(after, node, most, only);
    if (!idea) return;
    for (const command of idea.commands) if (!applyCommand(after, command).ok) return;
    draft = edited(draft, { lay: [...idea.aerial.map((id) => [id, 'aerial'] as const), ...idea.underground.map((id) => [id, 'underground'] as const)], place: idea.cabinets });
    spent += idea.cost;
    for (const id of idea.lit) left.delete(id);
  };
  while (tried.size < CABINETS_MAX && left.size > 0) {
    const node = bestCorner(after, left, tried);
    if (node === null) break;
    tried.add(node);
    add(node, Infinity, new Set(left.keys()));
  }
  for (const node of tried) if (budget > spent) add(node, budget - spent);
  return draft === EMPTY_DRAFT ? null : draft;
}
