// The planning table's draft: cable and cabinets penciled in on the map,
// nothing ordered. A draft is plain data (which street gets which method, and
// which corners get a cabinet); everything about it is worked out by the sim
// on a copy of the network with the draft penciled in, so its price, homes
// and days are what the orders will really cost and light. When the cash does
// not cover it, `nextStage` picks the part to build first: a cabinet, its
// cable to the CO and the cheapest homes around it. Pure: no DOM, and the game
// itself is never changed here.

import { buildTrough, planCustomers } from '../sim/advisor';
import { CABINET_REACH_FT, CABINET_START_SPLITTERS, OLT_CARD_COST, OLT_MAX_CARDS, OLT_PORTS_PER_CARD } from '../sim/balance';
import { cppBand } from '../sim/metrics';
import { orderFees, plannedService, ponPortsUsed, quoteCabinet, quoteCable, spanCharges } from '../sim/network';
import { isNodeId, isSegmentId, otherEnd, segmentsAtNode, segmentsWithin } from '../sim/streets';
import type { Cabinet, CableMethod, CableSpan, City, Command, CppBand, GameState, NodeId, SegmentId, StreetSegment } from '../sim/types';
import { unitsOn } from './ideas';
import type { Idea } from './ideas';

/** What is penciled in. Never changed in place: every edit makes a new one, so undo is the one before. */
export interface Draft {
  readonly cable: ReadonlyMap<SegmentId, CableMethod>;
  readonly cabinets: readonly NodeId[];
}

export const EMPTY_DRAFT: Draft = { cable: new Map(), cabinets: [] };

export const isEmpty = (draft: Draft): boolean => draft.cable.size === 0 && draft.cabinets.length === 0;

/** A change to a draft: streets to lay (or to switch to the other method), streets to erase, cabinets to add and to take away. */
export interface Edit {
  lay?: readonly (readonly [SegmentId, CableMethod])[];
  erase?: readonly SegmentId[];
  place?: readonly NodeId[];
  take?: readonly NodeId[];
}

export function edited(draft: Draft, { lay = [], erase = [], place = [], take = [] }: Edit): Draft {
  const cable = new Map(draft.cable);
  for (const id of erase) cable.delete(id);
  for (const [id, method] of lay) cable.set(id, method);
  const cabinets = draft.cabinets.filter((n) => !take.includes(n));
  for (const node of place) if (!cabinets.includes(node)) cabinets.push(node);
  return { cable, cabinets };
}

/** The draft without what the town has by now (or never had). The same draft when there is nothing to drop. */
export function pruned(state: GameState, draft: Draft): Draft {
  const { city, network } = state;
  const cabled = new Set(network.spans.map((s) => s.segment));
  const standing = new Set(network.cabinets.map((c) => c.node));
  const erase = [...draft.cable.keys()].filter((id) => cabled.has(id) || !isSegmentId(city, id));
  const take = draft.cabinets.filter((n) => standing.has(n) || !isNodeId(city, n));
  return erase.length + take.length === 0 ? draft : edited(draft, { erase, take });
}

/** Juno's plan as a draft, to change by hand. */
export function draftOf(idea: Pick<Idea, 'aerial' | 'underground' | 'cabinets'>): Draft {
  return edited(EMPTY_DRAFT, {
    lay: [...idea.aerial.map((id) => [id, 'aerial'] as const), ...idea.underground.map((id) => [id, 'underground'] as const)],
    place: idea.cabinets,
  });
}

const streetsBy = (draft: Draft, method: CableMethod): SegmentId[] => [...draft.cable].filter(([, m]) => m === method).map(([id]) => id).sort((a, b) => a - b);

/** Line cards the CO needs first to feed `cabinets` more, and whether it can hold that many. */
function cardsFor(state: GameState, cabinets: number): { cards: number; full: boolean } {
  const { olt } = state.network;
  const missing = ponPortsUsed(state) + cabinets * CABINET_START_SPLITTERS - olt.ponPorts;
  const wanted = cabinets === 0 ? 0 : Math.max(0, Math.ceil(missing / OLT_PORTS_PER_CARD));
  const room = Math.max(0, OLT_MAX_CARDS - olt.cards);
  return { cards: Math.min(wanted, room), full: wanted > room };
}

/** The orders that build the draft, in order: line cards, cabinets, then one cable order for each method. */
export function commandsOf(state: GameState, draft: Draft): Command[] {
  const orders: Command[] = Array.from({ length: cardsFor(state, draft.cabinets.length).cards }, () => ({ type: 'addOltCard' }));
  for (const node of draft.cabinets) orders.push({ type: 'placeCabinet', node });
  for (const method of ['aerial', 'underground'] as const) {
    const segments = streetsBy(draft, method);
    if (segments.length > 0) orders.push({ type: 'layCable', segments, method });
  }
  return orders;
}

// ---------------------------------------------------------------------------
// The town with the draft penciled in
// ---------------------------------------------------------------------------

/** Ids of penciled-in cable and cabinets are below zero, so no real one is ever taken for them. */
export const ghostId = (id: number): number => -1 - id;
export const fromGhost = (id: number): number | null => (id < 0 ? -1 - id : null);

const ghostSpan = (state: GameState, segment: SegmentId, method: CableMethod): CableSpan => ({
  id: ghostId(segment),
  segment,
  method,
  stage: 'permitting',
  stageDaysLeft: 0,
  constructDays: 0,
  cost: 0,
  refundable: 0,
  orderedDay: state.day,
  liveDay: null,
  outage: null,
  conversion: null,
});

const ghostCabinet = (state: GameState, node: NodeId): Cabinet => ({
  id: ghostId(node),
  node,
  splitters: CABINET_START_SPLITTERS,
  stage: 'permitting',
  stageDaysLeft: 0,
  cost: 0,
  orderedDay: state.day,
  liveDay: null,
});

/** More than any plan costs: a draft may be bigger than the cash. */
const PLENTY = 1e12;

/**
 * The game as it would stand with the draft ordered, for quotes and coverage
 * only: it shares everything else with `state`, which is not changed.
 * `alone`: with nothing but the draft (what the eraser may touch).
 */
export function penciledIn(state: GameState, draft: Draft, alone = false): GameState {
  const { network, finance } = state;
  const { olt } = network;
  // Room for one cabinet more, so the next can be drawn too.
  const { cards } = cardsFor(state, draft.cabinets.length + 1);
  return {
    ...state,
    finance: { ...finance, cash: PLENTY },
    network: {
      ...network,
      spans: [...(alone ? [] : network.spans), ...[...draft.cable].map(([id, method]) => ghostSpan(state, id, method))],
      cabinets: [...(alone ? [] : network.cabinets), ...draft.cabinets.map((node) => ghostCabinet(state, node))],
      olt: { ...olt, cards: olt.cards + cards, ponPorts: olt.ponPorts + cards * OLT_PORTS_PER_CARD },
    },
  };
}

/** What the draft costs, and the streets it lights that nothing standing or ordered does. */
export interface Worth {
  cost: number;
  homes: number;
  lit: SegmentId[];
}

export function worthOf(state: GameState, draft: Draft): Worth {
  let cost = cardsFor(state, draft.cabinets.length).cards * OLT_CARD_COST;
  for (const node of draft.cabinets) cost += quoteCabinet(state, node).cost;
  const used = new Set<CableMethod>();
  for (const [id, method] of draft.cable) {
    cost += spanCharges(state.city.segments[id] as StreetSegment, method).total + (used.has(method) ? 0 : orderFees(method));
    used.add(method);
  }
  const before = plannedService(state).servingCabinet;
  const lit = [...plannedService(penciledIn(state, draft)).servingCabinet.keys()].filter((id) => !before.has(id));
  return { cost, homes: lit.reduce((n, id) => n + unitsOn(state, id), 0), lit };
}

export interface PlanTotals extends Worth {
  /** Dollars per home passed; null while it passes none. */
  cpp: number | null;
  band: CppBand | null;
  customers: number;
  /** Days at most until all of it is lit, permits included. */
  days: number;
  cards: number;
  cashAfter: number;
  /** The cash to have left afterwards, to hook up homes and pay the bills until they pay for it. */
  keep: number;
  /** Penciled-in streets with homes that no cabinet would light, and pieces with no way to the CO. */
  dark: SegmentId[];
  loose: { segments: SegmentId[]; cabinets: NodeId[] };
  /** The CO holds no more line cards. */
  full: boolean;
  /** A street in the draft cannot be built as drawn: no poles to hang it on. */
  noPoles: SegmentId[];
}

export function totalsOf(state: GameState, draft: Draft): PlanTotals {
  const worth = worthOf(state, draft);
  const { city, finance } = state;
  const planned = plannedService(penciledIn(state, draft));
  const cabinet = draft.cabinets[0];
  const quote = cabinet === undefined ? null : quoteCabinet(state, cabinet);
  const days = [quote ? quote.permitDays + quote.constructDays : 0];
  for (const method of ['aerial', 'underground'] as const) {
    const streets = streetsBy(draft, method);
    if (streets.length === 0) continue;
    const q = quoteCable(state, streets, method);
    days.push(q.permitDaysMax + q.constructDays);
  }
  const reached = (node: NodeId) => node === city.coNode || segmentsAtNode(city, node).some((id) => planned.connectedSegments.has(id));
  const cpp = worth.homes > 0 ? worth.cost / worth.homes : null;
  const { cards, full } = cardsFor(state, draft.cabinets.length);
  return {
    ...worth,
    cpp,
    band: cpp === null ? null : cppBand(cpp),
    customers: Math.round(planCustomers(state, { node: cabinet ?? city.coNode, lit: worth.lit })),
    days: Math.max(...days),
    cards,
    full,
    cashAfter: finance.cash - worth.cost,
    keep: worth.homes > 0 ? keepFor(state, draft, worth) : 0,
    dark: [...draft.cable.keys()].filter((id) => !planned.servingCabinet.has(id) && unitsOn(state, id) > 0),
    loose: { segments: [...draft.cable.keys()].filter((id) => !planned.connectedSegments.has(id)), cabinets: draft.cabinets.filter((n) => !reached(n)) },
    noPoles: streetsBy(draft, 'aerial').filter((id) => !city.segments[id]?.hasPoles),
  };
}

function keepFor(state: GameState, draft: Draft, { cost, homes, lit }: Worth): number {
  const node = draft.cabinets[0] ?? state.city.coNode;
  return buildTrough(state, { node, feeder: [], reach: [], aerial: streetsBy(draft, 'aerial'), underground: streetsBy(draft, 'underground'), commands: commandsOf(state, draft), cost, passings: homes, cpp: cost / homes, lit });
}

// ---------------------------------------------------------------------------
// Building it in stages
// ---------------------------------------------------------------------------

export interface Stage extends Worth {
  draft: Draft;
}

/** The nearest way from `node` to every corner along the streets `allowed`: the street each corner is reached by. */
function waysFrom(city: City, node: NodeId, allowed: (id: SegmentId) => boolean, price: (id: SegmentId) => number): Map<NodeId, SegmentId | null> {
  const far = new Map<NodeId, number>([[node, 0]]);
  const by = new Map<NodeId, SegmentId | null>([[node, null]]);
  const open = new Set<NodeId>([node]);
  while (open.size > 0) {
    let at = -1;
    for (const n of open) if (at < 0 || far.get(n)! < far.get(at)!) at = n;
    open.delete(at);
    for (const id of segmentsAtNode(city, at)) {
      if (!allowed(id)) continue;
      const next = otherEnd(city.segments[id] as StreetSegment, at);
      const d = far.get(at)! + price(id);
      if (d >= (far.get(next) ?? Number.POSITIVE_INFINITY)) continue;
      far.set(next, d);
      by.set(next, id);
      open.add(next);
    }
  }
  return by;
}

/** The streets of the way to `corner`, from the far end back. */
function wayTo(city: City, ways: ReadonlyMap<NodeId, SegmentId | null>, corner: NodeId): SegmentId[] | null {
  if (!ways.has(corner)) return null;
  const way: SegmentId[] = [];
  for (let at = corner, id = ways.get(at) ?? null; id !== null; id = ways.get(at) ?? null) {
    way.push(id);
    at = otherEnd(city.segments[id] as StreetSegment, at);
  }
  return way;
}

/**
 * As much of the draft as `budget` builds: streets off cabinets that stand
 * already, then cabinet after cabinet, the best value first, each with its
 * cable to the CO and then the streets with the cheapest homes. Null when no
 * part of it that lights a home fits.
 */
export function stageFor(state: GameState, draft: Draft, budget: number): Stage | null {
  const { city, network } = state;
  const standing = new Set(network.spans.map((s) => s.segment));
  const usable = (id: SegmentId) => standing.has(id) || draft.cable.has(id);
  const priceIn = (part: Draft) => (id: SegmentId) =>
    standing.has(id) || part.cable.has(id) ? (city.segments[id] as StreetSegment).lengthFt / 1e6 : spanCharges(city.segments[id] as StreetSegment, draft.cable.get(id)!).total;
  const lay = (ids: readonly SegmentId[]) => ids.filter((id) => !standing.has(id)).map((id) => [id, draft.cable.get(id)!] as const);
  const feet = (id: SegmentId) => (city.segments[id] as StreetSegment).lengthFt;

  /** `part` with the streets around `node` that light homes, the cheapest homes first, while they fit. */
  const filled = (part: Draft, node: NodeId): Draft => {
    const near = waysFrom(city, node, usable, feet);
    const fromCo = waysFrom(city, city.coNode, usable, priceIn(part));
    let now = part;
    let worth = worthOf(state, now);
    const wanted = segmentsWithin(city, node, CABINET_REACH_FT, (s) => usable(s.id))
      .map((s) => s.segment)
      .filter((id) => usable(id) && unitsOn(state, id) > 0);
    for (;;) {
      const lit = new Set(worth.lit);
      let best: { draft: Draft; each: number } | null = null;
      for (const id of wanted) {
        if (lit.has(id) || now.cable.has(id)) continue;
        const { a, b } = city.segments[id] as StreetSegment;
        const ways = [a, b].flatMap((end) => [wayTo(city, near, end), node === city.coNode ? null : wayTo(city, fromCo, end)]).filter((w): w is SegmentId[] => w !== null);
        for (const way of ways) {
          const fresh = [...way, id].filter((s) => !standing.has(s) && !now.cable.has(s));
          let cost = 0;
          const used = new Set(now.cable.values());
          for (const s of new Set(fresh)) {
            const method = draft.cable.get(s)!;
            cost += spanCharges(city.segments[s] as StreetSegment, method).total + (used.has(method) ? 0 : orderFees(method));
            used.add(method);
          }
          if (worth.cost + cost > budget) continue;
          const homes = [...new Set(fresh)].reduce((n, s) => n + unitsOn(state, s), 0);
          const each = cost / Math.max(1, homes);
          if (!best || each < best.each) best = { draft: edited(now, { lay: lay(fresh) }), each };
        }
      }
      if (!best) return now;
      const next = worthOf(state, best.draft);
      if (next.homes <= worth.homes) return now;
      now = best.draft;
      worth = next;
    }
  };

  let stage = EMPTY_DRAFT;
  for (const { node } of network.cabinets) stage = filled(stage, node);
  const left = new Set(draft.cabinets);
  while (left.size > 0) {
    let best: { node: NodeId; draft: Draft; worth: Worth; each: number } | null = null;
    const now = worthOf(state, stage);
    const ways = waysFrom(city, city.coNode, usable, priceIn(stage));
    for (const node of left) {
      const way = wayTo(city, ways, node);
      if (!way) continue;
      const core = edited(stage, { lay: lay(way), place: [node] });
      if (cardsFor(state, core.cabinets.length).full || worthOf(state, core).cost > budget) continue;
      const tried = filled(core, node);
      const worth = worthOf(state, tried);
      if (worth.homes <= now.homes) continue;
      const each = (worth.cost - now.cost) / (worth.homes - now.homes);
      if (!best || each < best.each) best = { node, draft: tried, worth, each };
    }
    if (!best) break;
    left.delete(best.node);
    stage = best.draft;
  }
  const worth = worthOf(state, stage);
  return worth.homes > 0 && worth.cost <= budget ? { draft: stage, ...worth } : null;
}

/**
 * What to build first when all of it is too much for the cash: a stage that
 * leaves enough to live on until it pays, or else whatever the cash covers.
 * Null when the whole plan is fine as it is, or no part of it fits.
 */
export function nextStage(state: GameState, draft: Draft, totals: PlanTotals): Stage | null {
  const { cash } = state.finance;
  if (totals.homes === 0 || (totals.cashAfter >= totals.keep && !totals.full)) return null;
  const most = stageFor(state, draft, cash);
  if (!most) return null;
  const careful = stageFor(state, draft, cash - keepFor(state, most.draft, most));
  const stage = careful ?? most;
  return stage.cost < totals.cost ? stage : null;
}
