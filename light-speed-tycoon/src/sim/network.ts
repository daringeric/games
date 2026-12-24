// Player-built plant: quoting, ordering and removing cable, cabinets, splitters
// and OLT line cards, the daily build pipeline, and which homes the network
// passes. See types.ts for every field's units and invariants.
//
// Rules:
// - layCable: one span per segment; segments that already have a span are
//   skipped and never charged; duplicate ids in the request are ignored.
//   Aerial requires hasPoles on every new segment (else reject, naming the
//   streets). Reject if cash can't cover the whole order.
// - Cost model (spanCharges): per new segment, construction = round(lengthFt x
//   method rate); underground on rock adds round(lengthFt x
//   UNDERGROUND_ROCK_SURCHARGE_PER_FT); aerial adds polesOnSegment x
//   MAKE_READY_COST_PER_POLE. Per order (one layCable): ENGINEERING_FEE +
//   PERMIT_FEE_AERIAL or PERMIT_FEE_UNDERGROUND. quoteCable itemizes these as
//   QuoteLines summing exactly to cost; span.cost = its own charges + its share
//   of the order fees (by length, floor, the remainder on the order's last new
//   span); span.refundable = construction + rock. Ledger: one 'construction'
//   entry per order.
// - Permitting: aerial = make-ready (MAKE_READY_* incl. the long-delay chance),
//   underground = PERMIT_DAYS_*. A new span on (segment, method) with an
//   unexpired MakeReadyMemo (state.day < drawnDay + MAKE_READY_MEMORY_DAYS) gets
//   stageDaysLeft = memo.days; the other new spans share one fresh draw, which
//   is drawn only if at least one new span lacks a memo (so an order made
//   entirely of remembered segments consumes no RNG). Every fresh span writes a
//   memo { days, drawnDay: state.day }; reuse never moves drawnDay. layCable
//   prunes expired memos and keeps network.makeReady sorted. Each span's
//   construct days = max(1, ceil(lengthFt / ft-per-day)).
// - removeSpan: permitting -> refund round(span.refundable x
//   PERMITTING_CANCEL_REFUND) (memo says what was not refundable); later -> 0.
//   Memos stay, so cancel-and-reorder cannot re-roll a long make-ready.
// - placeCabinet: on a street node, at most one per node, starts with
//   CABINET_START_SPLITTERS splitters; total splitters across all cabinets may
//   not exceed olt.ponPorts. Cost = CABINET_COST + splitters x SPLITTER_COST.
// - addSplitter / removeCabinet / addOltCard: see their docs below. A
//   successful placeCabinet or addSplitter that leaves no free PON port posts
//   an 'oltFull' notice. Rejected commands never change anything (RNG, memos,
//   notices, ledger, capex).
// - Capex: every spend/refund here also updates finance.capex (osp for cable,
//   cabinets, splitters; co for OLT cards) by the same amount as its ledger entry.
// - Every successful order/removal posts to the ledger and bumps network.version.
// - Coverage (computeService): a connected segment is lit when it is within
//   CABINET_REACH_FT of an active cabinet along connected cable (cabinet node to
//   the segment's nearer endpoint, strictly less); each lit segment is served by
//   its nearest active cabinet (ties -> lower id). Parcels are passed only via
//   their own Parcel.segment (never via another street they touch).
// - cableRoute caps aerial detours at AERIAL_DETOUR_MAX_RATIO x the shortest route.
// - Round 4: a live span with an outage (weather.ts) carries no light. The
//   snapshot runs the coverage rule again without the out spans (same
//   cabinets): a cabinet that no longer reaches a lit segment is cut off
//   from it (cutOffCabinets), and lit segments no cabinet reaches any more
//   are interrupted. A subscriber whose own cabinet is cut off is served
//   meanwhile by another cabinet that still reaches its street with a port
//   free, else has no service (outageService: the service rule on the
//   working view, without dropping anyone). litSegments, passings and
//   everything else stay outage-agnostic (scorecards ignore outages, accounts are never dropped
//   for one). convertSpan rebuilds a live aerial span underground in place
//   (its own permit and construction; the aerial cable serves until then).

import {
  AERIAL_COST_PER_FT,
  AERIAL_DETOUR_MAX_RATIO,
  AERIAL_FT_PER_DAY,
  CABINET_CANCEL_REFUND,
  CABINET_CONSTRUCT_DAYS,
  CABINET_COST,
  CABINET_PERMIT_DAYS,
  CABINET_REACH_FT,
  CABINET_START_SPLITTERS,
  ENGINEERING_FEE,
  MAKE_READY_COST_PER_POLE,
  MAKE_READY_DAYS_MAX,
  MAKE_READY_DAYS_MIN,
  MAKE_READY_LONG_CHANCE,
  MAKE_READY_LONG_DAYS_MAX,
  MAKE_READY_LONG_DAYS_MIN,
  MAKE_READY_MEMORY_DAYS,
  MAX_SPLITTERS_PER_CABINET,
  OLT_CARD_COST,
  OLT_MAX_CARDS,
  OLT_PORTS_PER_CARD,
  PERMIT_DAYS_MAX,
  PERMIT_DAYS_MIN,
  PERMIT_FEE_AERIAL,
  PERMIT_FEE_UNDERGROUND,
  PERMITTING_CANCEL_REFUND,
  POLE_RENT_PER_POLE_PER_MONTH,
  SPLIT_RATIO,
  SPLITTER_COST,
  UNDERGROUND_COST_PER_FT,
  UNDERGROUND_FT_PER_DAY,
  UNDERGROUND_ROCK_SURCHARGE_PER_FT,
} from './balance';
import { canAfford, formatMoney, groupThousands, postEntry } from './finance';
import { cppBand } from './metrics';
import { postNotice } from './notices';
import type { Rng } from './rng';
import { accountPorts, accountUnits, cabinetPortCapacity, cabinetPortsUsed, serviceChanges } from './sales';
import type { ServiceView } from './sales';
import {
  cornerName,
  isNodeId,
  isSegmentId,
  otherEnd,
  parcelsServedBy,
  parcelsTouchingSegment,
  polesOnSegment,
  segmentsAtNode,
  segmentsWithin,
  shortestPath,
} from './streets';
import { exposureBand, segmentExposure, stormRisk } from './weather';
import type {
  BuryQuote,
  Cabinet,
  CabinetCoverage,
  CabinetId,
  CabinetQuote,
  CableMethod,
  CableQuote,
  CableStormRisk,
  CableSpan,
  City,
  CommandResult,
  ConvertQuote,
  ExposureBand,
  GameState,
  MakeReadyMemo,
  Network,
  NodeId,
  OltCardQuote,
  ParcelId,
  QuoteLine,
  RemoveCabinetQuote,
  RemoveSpanQuote,
  SegmentId,
  ServiceSnapshot,
  SpanId,
  SplitterQuote,
  StreetSegment,
} from './types';

const CABLE: Record<CableMethod, { costPerFt: number; ftPerDay: number; permitFee: number }> = {
  aerial: { costPerFt: AERIAL_COST_PER_FT, ftPerDay: AERIAL_FT_PER_DAY, permitFee: PERMIT_FEE_AERIAL },
  underground: {
    costPerFt: UNDERGROUND_COST_PER_FT,
    ftPerDay: UNDERGROUND_FT_PER_DAY,
    permitFee: PERMIT_FEE_UNDERGROUND,
  },
};

function isCableMethod(method: unknown): method is CableMethod {
  return method === 'aerial' || method === 'underground';
}

/** Per-segment charges of cabling one segment with one method (excludes per-order fees). */
export interface SpanCharges {
  /** round(lengthFt x AERIAL_COST_PER_FT or UNDERGROUND_COST_PER_FT). */
  construction: number;
  /** Underground on rock: round(lengthFt x UNDERGROUND_ROCK_SURCHARGE_PER_FT); else 0. */
  rock: number;
  /** Aerial: polesOnSegment(segment); else 0. */
  poles: number;
  /** poles x MAKE_READY_COST_PER_POLE. */
  makeReady: number;
  /** construction + rock + makeReady. */
  total: number;
  /** construction + rock (what a permitting cancellation can refund). */
  refundable: number;
}

/**
 * Charges for cabling `segment` with `method`, before per-order fees. Defined
 * for aerial on an unpoled segment too (poles 0), though layCable rejects it.
 */
export function spanCharges(segment: StreetSegment, method: CableMethod): SpanCharges {
  const construction = Math.round(segment.lengthFt * CABLE[method].costPerFt);
  const rock =
    method === 'underground' && segment.rock ? Math.round(segment.lengthFt * UNDERGROUND_ROCK_SURCHARGE_PER_FT) : 0;
  const poles = method === 'aerial' ? polesOnSegment(segment) : 0;
  const makeReady = poles * MAKE_READY_COST_PER_POLE;
  return {
    construction,
    rock,
    poles,
    makeReady,
    total: construction + rock + makeReady,
    refundable: construction + rock,
  };
}

/**
 * All-in dollars per foot for cabling a segment with a method, before per-order
 * fees: spanCharges(segment, method).total / lengthFt. Null for aerial on a
 * segment without poles. For the $/ft overlay, street inspect and the rate card.
 */
export function segmentCostPerFt(segment: StreetSegment, method: CableMethod): number | null {
  if (method === 'aerial' && !segment.hasPoles) return null;
  return segment.lengthFt > 0 ? spanCharges(segment, method).total / segment.lengthFt : 0;
}

/** Whole-dollar price of cabling one segment before per-order fees: spanCharges(segment, method).total. */
export function cableCost(segment: StreetSegment, method: CableMethod): number {
  return spanCharges(segment, method).total;
}

/** Engineering plus the right-of-way application: charged once per cable order with new segments. */
export function orderFees(method: CableMethod): number {
  return ENGINEERING_FEE + CABLE[method].permitFee;
}

function constructDaysFor(segment: StreetSegment, method: CableMethod): number {
  return Math.max(1, Math.ceil(segment.lengthFt / CABLE[method].ftPerDay));
}

/** Full range a permitting draw can land in. */
function permitRange(method: CableMethod): [number, number] {
  if (method === 'underground') return [PERMIT_DAYS_MIN, PERMIT_DAYS_MAX];
  // Quote the long make-ready delay too: the player should plan around it.
  return [MAKE_READY_DAYS_MIN, Math.max(MAKE_READY_DAYS_MAX, MAKE_READY_LONG_DAYS_MAX)];
}

function drawPermitDays(method: CableMethod, rng: Rng): number {
  if (method === 'underground') return rng.int(PERMIT_DAYS_MIN, PERMIT_DAYS_MAX);
  return rng.chance(MAKE_READY_LONG_CHANCE)
    ? rng.int(MAKE_READY_LONG_DAYS_MIN, MAKE_READY_LONG_DAYS_MAX)
    : rng.int(MAKE_READY_DAYS_MIN, MAKE_READY_DAYS_MAX);
}

/** True while a memo still pins its segment's permitting days. */
function memoActive(state: GameState, memo: MakeReadyMemo): boolean {
  return state.day < memo.drawnDay + MAKE_READY_MEMORY_DAYS;
}

/**
 * Remembered permitting days for (segment, method), or null when there is no
 * unexpired MakeReadyMemo for the pair. What a new order for it would get.
 */
export function rememberedPermitDays(state: GameState, segment: SegmentId, method: CableMethod): number | null {
  const memo = state.network.makeReady.find((m) => m.segment === segment && m.method === method);
  return memo && memoActive(state, memo) ? memo.days : null;
}

/** Unexpired memos for one method, by segment. */
function activeMemos(state: GameState, method: CableMethod): Map<SegmentId, number> {
  const out = new Map<SegmentId, number>();
  for (const memo of state.network.makeReady) {
    if (memo.method === method && memoActive(state, memo)) out.set(memo.segment, memo.days);
  }
  return out;
}

/** "a, b, c and 2 more" */
function listWithMore(items: readonly string[], max: number): string {
  const shown = items.slice(0, max).join(', ');
  return items.length > max ? `${shown} and ${items.length - max} more` : shown;
}

/** "a", "a and b", "a, b and c" */
function joinAnd(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] as string}`;
}

function plural(n: number, one: string, many: string): string {
  return `${groupThousands(n)} ${n === 1 ? one : many}`;
}

function streetNames(state: GameState, segments: readonly SegmentId[]): string[] {
  const names: string[] = [];
  for (const id of segments) {
    const name = state.city.segments[id]?.name;
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

function notEnoughCash(state: GameState, cost: number): string {
  return `Not enough cash: need ${formatMoney(cost)}, have ${formatMoney(state.finance.cash)}`;
}

function routeLength(city: City, route: readonly SegmentId[]): number {
  let ft = 0;
  for (const id of route) ft += (city.segments[id] as StreetSegment).lengthFt;
  return ft;
}

/**
 * The street route a cable run between two corners takes, for quoting and
 * ordering. Aerial runs keep to segments they can go on (poled, or already
 * cabled, which an order skips) whenever such a route exists and is at most
 * AERIAL_DETOUR_MAX_RATIO x the plain shortest route's length, even when a
 * shorter one crosses a street without poles. Otherwise (no such route, or a
 * longer detour) they take the plain shortest route, whose quote then names the
 * street without poles. Underground runs take the shortest route. Null when
 * unreachable.
 */
export function cableRoute(state: GameState, from: NodeId, to: NodeId, method: CableMethod): SegmentId[] | null {
  const { city } = state;
  const shortest = shortestPath(city, from, to);
  if (method !== 'aerial' || !shortest) return shortest;
  const cabled = new Set<SegmentId>(state.network.spans.map((s) => s.segment));
  const poled = shortestPath(city, from, to, (seg) => (seg.hasPoles || cabled.has(seg.id) ? seg.lengthFt : Infinity));
  if (poled && routeLength(city, poled) <= AERIAL_DETOUR_MAX_RATIO * routeLength(city, shortest)) return poled;
  return shortest;
}

// ---------------------------------------------------------------------------
// Reach: which segments light passes homes on (shared by service and quotes)
// ---------------------------------------------------------------------------

interface Reach {
  /** Live-cable segments flood-filled from the CO. */
  connected: Set<SegmentId>;
  /** Nodes that flood fill reached (always includes the CO). */
  reached: Set<NodeId>;
  /** Cabinets standing on a reached node, ascending id. */
  active: CabinetId[];
  /** Lit segment -> nearest active cabinet and its cable distance, ascending by segment id. */
  serving: Map<SegmentId, { cabinet: CabinetId; distanceFt: number }>;
  /** Lit segment -> every active cabinet within reach of it, nearest first (ties -> lower id). */
  reachers: Map<SegmentId, CabinetId[]>;
}

/**
 * The coverage rule over an arbitrary set of live segments and live cabinets:
 * CO flood fill along `live`, cabinets on reached nodes are active, and each
 * connected segment within CABINET_REACH_FT (along connected cable, to its
 * nearer endpoint) of an active cabinet is lit by the nearest one (ties ->
 * lower id). computeService runs it on the real network, quoteCable on a
 * hypothetical "everything ordered is live" one.
 */
function computeReach(
  city: City,
  live: ReadonlySet<SegmentId>,
  cabinets: ReadonlyArray<Pick<Cabinet, 'id' | 'node'>>,
): Reach {
  const reached = new Set<NodeId>([city.coNode]);
  const connected = new Set<SegmentId>();
  const queue: NodeId[] = [city.coNode];
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i] as NodeId;
    for (const id of segmentsAtNode(city, node)) {
      if (!live.has(id) || connected.has(id)) continue;
      connected.add(id);
      const next = otherEnd(city.segments[id] as StreetSegment, node);
      if (!reached.has(next)) {
        reached.add(next);
        queue.push(next);
      }
    }
  }

  const active = cabinets
    .filter((c) => reached.has(c.node))
    .map((c) => ({ id: c.id, node: c.node }))
    .sort((a, b) => a.id - b.id);

  const best = new Map<SegmentId, { cabinet: CabinetId; distanceFt: number }>();
  const within = new Map<SegmentId, { cabinet: CabinetId; distanceFt: number }[]>();
  if (connected.size > 0) {
    const onCable = (seg: StreetSegment) => connected.has(seg.id);
    for (const cabinet of active) {
      for (const { segment, distanceFt } of segmentsWithin(city, cabinet.node, CABINET_REACH_FT, onCable)) {
        const current = best.get(segment);
        // Cabinets come in ascending id order, so a tie keeps the lower id.
        if (!current || distanceFt < current.distanceFt) best.set(segment, { cabinet: cabinet.id, distanceFt });
        let list = within.get(segment);
        if (!list) within.set(segment, (list = []));
        list.push({ cabinet: cabinet.id, distanceFt });
      }
    }
  }
  const serving = new Map([...best].sort((a, b) => a[0] - b[0]));
  const reachers = new Map<SegmentId, CabinetId[]>();
  for (const segment of serving.keys()) {
    // Stable sort over ascending ids: equal distances keep the lower id first.
    const list = (within.get(segment) ?? []).sort((a, b) => a.distanceFt - b.distanceFt);
    reachers.set(segment, list.map((r) => r.cabinet));
  }
  return { connected, reached, active: active.map((c) => c.id), serving, reachers };
}

/** What sales.serviceChanges needs from a network's reach. */
function serviceView(reach: Reach): ServiceView {
  return { activeCabinets: new Set(reach.active), segmentCabinets: reach.reachers };
}

// ---------------------------------------------------------------------------
// Cable orders
// ---------------------------------------------------------------------------

/** Estimate a cable order without changing state. */
export function quoteCable(state: GameState, segments: readonly SegmentId[], method: CableMethod): CableQuote {
  const { city, network, day } = state;
  const reasons: string[] = [];
  const quote: CableQuote = {
    ok: false,
    reasons,
    newSegments: [],
    lengthFt: 0,
    cost: 0,
    lines: [],
    refundable: 0,
    costPerFt: 0,
    permitDaysMin: 0,
    permitDaysMax: 0,
    constructDays: 0,
    rememberedPermitDays: null,
    passingsAlong: 0,
    passingsFuture: 0,
    passingsInReach: 0,
    cpp: null,
    cppBand: null,
    wrongSideParcels: [],
    stormRisk: null,
  };
  // Commands can arrive from saves or replays, so check shapes, not just types.
  if (!isCableMethod(method)) {
    reasons.push(`Unknown cable method: ${String(method)}`);
    return quote;
  }
  if (!Array.isArray(segments)) {
    reasons.push('No street segments selected');
    return quote;
  }
  const [freshMin, freshMax] = permitRange(method);
  [quote.permitDaysMin, quote.permitDaysMax] = [freshMin, freshMax];

  // Already-cabled segments and repeats are skipped, never charged.
  const cabled = new Set<SegmentId>(network.spans.map((s) => s.segment));
  const requested = new Set<SegmentId>();
  const invalid: string[] = [];
  const noPoles: SegmentId[] = [];
  let construction = 0;
  let rockFt = 0;
  let rock = 0;
  let poles = 0;
  let makeReady = 0;
  for (const id of segments) {
    if (!isSegmentId(city, id)) {
      invalid.push(String(id));
      continue;
    }
    if (requested.has(id)) continue;
    requested.add(id);
    if (cabled.has(id)) continue;
    const segment = city.segments[id] as StreetSegment;
    const charges = spanCharges(segment, method);
    quote.newSegments.push(id);
    quote.lengthFt += segment.lengthFt;
    construction += charges.construction;
    if (charges.rock > 0) {
      rockFt += segment.lengthFt;
      rock += charges.rock;
    }
    poles += charges.poles;
    makeReady += charges.makeReady;
    quote.constructDays = Math.max(quote.constructDays, constructDaysFor(segment, method));
    if (method === 'aerial' && !segment.hasPoles) noPoles.push(id);
  }

  if (quote.newSegments.length > 0) {
    const lines: QuoteLine[] = [
      {
        kind: 'cable',
        label: method === 'aerial' ? 'Aerial strand' : 'Underground bore',
        quantity: quote.lengthFt,
        unit: 'ft',
        rate: CABLE[method].costPerFt,
        amount: construction,
        refundable: true,
      },
      {
        kind: 'rock',
        label: 'Rock surcharge',
        quantity: rockFt,
        unit: 'ft',
        rate: UNDERGROUND_ROCK_SURCHARGE_PER_FT,
        amount: rock,
        refundable: true,
      },
      {
        kind: 'makeReady',
        label: `Make-ready (${plural(poles, 'pole', 'poles')})`,
        quantity: poles,
        unit: 'pole',
        rate: MAKE_READY_COST_PER_POLE,
        amount: makeReady,
        refundable: false,
      },
      {
        kind: 'engineering',
        label: 'Engineering',
        quantity: 1,
        unit: 'order',
        rate: ENGINEERING_FEE,
        amount: ENGINEERING_FEE,
        refundable: false,
      },
      {
        kind: 'permit',
        label: method === 'aerial' ? 'Pole attachment application' : 'City permit',
        quantity: 1,
        unit: 'order',
        rate: CABLE[method].permitFee,
        amount: CABLE[method].permitFee,
        refundable: false,
      },
    ];
    quote.lines = lines.filter((line) => line.quantity > 0);
    for (const line of quote.lines) {
      quote.cost += line.amount;
      if (line.refundable) quote.refundable += line.amount;
    }
  }

  if (invalid.length > 0) {
    reasons.push(`Unknown street segment${invalid.length > 1 ? 's' : ''}: ${listWithMore(invalid, 5)}`);
  } else if (segments.length === 0) {
    reasons.push('No street segments selected');
  } else if (quote.newSegments.length === 0) {
    reasons.push('Every selected street already has cable');
  }
  if (noPoles.length > 0) {
    reasons.push(`No poles on ${listWithMore(streetNames(state, noPoles), 3)} - lay underground instead`);
  }
  if (quote.newSegments.length > 0 && !canAfford(state, quote.cost)) reasons.push(notEnoughCash(state, quote.cost));
  quote.costPerFt = quote.lengthFt > 0 ? quote.cost / quote.lengthFt : 0;

  // Permitting: remembered draws pin their spans; the rest share one fresh draw.
  const memos = activeMemos(state, method);
  let remembered = 0;
  let memoMax = 0;
  for (const id of quote.newSegments) {
    const days = memos.get(id);
    if (days === undefined) continue;
    remembered++;
    memoMax = Math.max(memoMax, days);
  }
  if (remembered > 0) {
    quote.rememberedPermitDays = memoMax;
    if (remembered === quote.newSegments.length) {
      quote.permitDaysMin = memoMax;
      quote.permitDaysMax = memoMax;
    } else {
      quote.permitDaysMin = Math.max(memoMax, freshMin);
      quote.permitDaysMax = Math.max(memoMax, freshMax);
    }
  }

  // Homes along the new cable (by each parcel's own serving segment).
  const isNew = new Set<SegmentId>(quote.newSegments);
  const alongToday: ParcelId[] = [];
  for (const id of quote.newSegments) {
    for (const pid of parcelsServedBy(city, id)) {
      const parcel = city.parcels[pid];
      if (!parcel) continue;
      if (parcel.appearsDay <= day) {
        alongToday.push(pid);
        quote.passingsAlong += parcel.units;
      } else {
        quote.passingsFuture += parcel.units;
      }
    }
  }
  if (quote.passingsAlong > 0) {
    // Once everything ordered (any stage) and this order are live.
    const live = new Set<SegmentId>(cabled);
    for (const id of quote.newSegments) live.add(id);
    const { serving } = computeReach(city, live, network.cabinets);
    for (const pid of alongToday) {
      const parcel = city.parcels[pid];
      if (parcel && serving.has(parcel.segment)) quote.passingsInReach += parcel.units;
    }
    quote.cpp = quote.cost / quote.passingsAlong;
    quote.cppBand = cppBand(quote.cpp);
  }

  // Buildings the new cable runs past that are served from a street left uncabled.
  const wrongSide = new Set<ParcelId>();
  for (const id of quote.newSegments) {
    for (const pid of parcelsTouchingSegment(city, id)) {
      const parcel = city.parcels[pid];
      if (!parcel || parcel.appearsDay > day || isNew.has(parcel.segment)) continue;
      if (!requested.has(parcel.segment) && !cabled.has(parcel.segment)) wrongSide.add(pid);
    }
  }
  quote.wrongSideParcels = [...wrongSide].sort((a, b) => a - b);
  quote.stormRisk = cableStormRisk(state, quote.newSegments, method);

  quote.ok = reasons.length === 0;
  return quote;
}

/**
 * Round 4b: the storm exposure of new cable on `segments` by `method`
 * (CableQuote.stormRisk): weather.stormRisk summed, the most exposed band
 * (weather.exposureBand of weather.segmentExposure) and the feet in the
 * 'exposed' band; null for no segments. Pure. Implemented by the contract.
 */
export function cableStormRisk(state: GameState, segments: readonly SegmentId[], method: CableMethod): CableStormRisk | null {
  const { city } = state;
  const rank: Record<ExposureBand, number> = { sheltered: 0, moderate: 1, exposed: 2 };
  let risk: CableStormRisk | null = null;
  for (const id of segments) {
    const segment = city.segments[id];
    if (!segment) continue;
    const r = stormRisk(state, segment, method);
    const band = exposureBand(segmentExposure(city, id));
    risk ??= { method, outagesPerYear: 0, repairCostPerYear: 0, outageDaysPerYear: 0, band: 'sheltered', exposedFt: 0 };
    risk.outagesPerYear += r.outagesPerYear;
    risk.repairCostPerYear += r.repairCostPerYear;
    risk.outageDaysPerYear += r.outageDaysPerYear;
    if (rank[band] > rank[risk.band]) risk.band = band;
    if (band === 'exposed') risk.exposedFt += segment.lengthFt;
  }
  return risk;
}

/**
 * Prune expired memos, remember a fresh permitting draw of `days` for each of
 * `segments` (method `method`, drawn today), keep one per pair, sorted by
 * segment then method. layCable and convertSpan share it.
 */
function recordMemos(state: GameState, method: CableMethod, segments: readonly SegmentId[], days: number): void {
  const { network } = state;
  const keyOf = (segment: SegmentId, m: CableMethod) => segment * 2 + (m === 'aerial' ? 0 : 1);
  const kept = new Map<number, MakeReadyMemo>();
  for (const memo of network.makeReady) {
    if (memoActive(state, memo)) kept.set(keyOf(memo.segment, memo.method), memo);
  }
  for (const segment of segments) {
    kept.set(keyOf(segment, method), { segment, method, days, drawnDay: state.day });
  }
  network.makeReady = [...kept].sort((a, b) => a[0] - b[0]).map(([, memo]) => memo);
}

/** Order cable. `rng` is the events stream (used for the permitting draw). */
export function layCable(
  state: GameState,
  segments: readonly SegmentId[],
  method: CableMethod,
  rng: Rng,
): CommandResult {
  const quote = quoteCable(state, segments, method);
  if (!quote.ok) return { ok: false, reason: quote.reasons.join('; ') };
  const { city, network } = state;

  // Remembered segments keep their draw; the rest share one fresh draw, made
  // only when needed so an all-remembered order consumes no RNG.
  const memos = activeMemos(state, method);
  const freshDays = quote.newSegments.some((id) => !memos.has(id)) ? drawPermitDays(method, rng) : 0;
  const freshSegments: SegmentId[] = [];

  // Order fees are spread over the spans by length; the last span takes the remainder.
  const fees = orderFees(method);
  let feesLeft = fees;
  quote.newSegments.forEach((id, i) => {
    const segment = city.segments[id] as StreetSegment;
    const charges = spanCharges(segment, method);
    const last = i === quote.newSegments.length - 1;
    const share = last ? feesLeft : quote.lengthFt > 0 ? Math.floor((fees * segment.lengthFt) / quote.lengthFt) : 0;
    feesLeft -= share;
    const memoDays = memos.get(id);
    if (memoDays === undefined) freshSegments.push(id);
    network.spans.push({
      id: state.nextId++,
      segment: id,
      method,
      stage: 'permitting',
      stageDaysLeft: memoDays ?? freshDays,
      constructDays: constructDaysFor(segment, method),
      cost: charges.total + share,
      refundable: charges.refundable,
      orderedDay: state.day,
      liveDay: null,
      outage: null,
      conversion: null,
    });
  });

  recordMemos(state, method, freshSegments, freshDays);
  network.version++;

  const label = method === 'aerial' ? 'Aerial' : 'Underground';
  const streets = listWithMore(streetNames(state, quote.newSegments), 3);
  state.finance.capex.osp += quote.cost;
  postEntry(state, 'construction', -quote.cost, `${label} cable on ${streets} (${groupThousands(quote.lengthFt)} ft)`);
  return { ok: true, cost: quote.cost };
}

interface RemovalReachCache {
  network: Network;
  version: number;
  span: SpanId;
  reach: Reach;
}

// The last "network without this span" per state: hovering one span is free.
const removalReachCache = new WeakMap<GameState, RemovalReachCache>();

/** The coverage rule on the live network minus one span (memoized per state, network version and span). */
function reachWithoutSpan(state: GameState, span: SpanId): Reach {
  const { network } = state;
  const cached = removalReachCache.get(state);
  if (cached && cached.network === network && cached.version === network.version && cached.span === span) return cached.reach;
  const live = new Set<SegmentId>();
  for (const s of network.spans) if (s.stage === 'live' && s.id !== span) live.add(s.segment);
  const reach = computeReach(state.city, live, network.cabinets.filter((c) => c.stage === 'live'));
  removalReachCache.set(state, { network, version: network.version, span, reach });
  return reach;
}

// The last "network without this cabinet" per state: hovering one cabinet is free.
const cabinetRemovalCache = new WeakMap<GameState, { network: Network; version: number; cabinet: CabinetId; reach: Reach }>();

/** The coverage rule on the live network minus one cabinet (memoized per state, network version and cabinet). */
function reachWithoutCabinet(state: GameState, cabinet: CabinetId): Reach {
  const { network } = state;
  const cached = cabinetRemovalCache.get(state);
  if (cached && cached.network === network && cached.version === network.version && cached.cabinet === cabinet) return cached.reach;
  const live = new Set<SegmentId>();
  for (const s of network.spans) if (s.stage === 'live') live.add(s.segment);
  const reach = computeReach(state.city, live, network.cabinets.filter((c) => c.stage === 'live' && c.id !== cabinet));
  cabinetRemovalCache.set(state, { network, version: network.version, cabinet, reach });
  return reach;
}

/**
 * Estimate removing a span without changing state: the refund (while
 * permitting) and, for a live span, who loses service. Removing live cable
 * can cut off more than its own street: everything beyond it that no longer
 * connects to the CO, or that falls out of every cabinet's reach, goes dark. A
 * subscriber is affected when the next daily step (sales.serviceChanges) would
 * drop them with the span gone but not with it: their street no longer lit,
 * or their cabinet no longer reaching it and no other cabinet in reach with a
 * free port to take them. Only blocker: unknown span ("Unknown cable span: 7").
 */
export function quoteRemoveSpan(state: GameState, span: SpanId): RemoveSpanQuote {
  const target = state.network.spans.find((s) => s.id === span);
  if (!target) {
    return { ok: false, reasons: [`Unknown cable span: ${String(span)}`], refund: 0, subscribersAffected: 0, passingsLost: 0 };
  }
  const quote: RemoveSpanQuote = {
    ok: true,
    reasons: [],
    refund: target.stage === 'permitting' ? Math.round(target.refundable * PERMITTING_CANCEL_REFUND) : 0,
    subscribersAffected: 0,
    passingsLost: 0,
  };
  if (target.stage !== 'live') return quote;

  const { city, day } = state;
  const after = reachWithoutSpan(state, span);
  const service = getService(state);
  quote.subscribersAffected = newlyDroppedUnits(state, service, serviceView(after));
  let passingsAfter = 0;
  for (const pid of service.passedParcels) {
    const parcel = city.parcels[pid];
    if (parcel && parcel.appearsDay <= day && after.serving.has(parcel.segment)) passingsAfter += parcel.units;
  }
  quote.passingsLost = service.passings - passingsAfter;
  return quote;
}

/**
 * Remove a span. Cancelling during permitting refunds its refundable part
 * (construction and rock) x PERMITTING_CANCEL_REFUND; fees and make-ready are
 * kept. Once crews have started there is no refund. Remembered make-ready
 * draws stay. On success `cost` is the net spend (negative for a refund).
 * quoteRemoveSpan previews it.
 */
export function removeSpan(state: GameState, span: SpanId): CommandResult {
  const spans = state.network.spans;
  const index = spans.findIndex((s) => s.id === span);
  const target = spans[index];
  if (!target) return { ok: false, reason: `Unknown cable span: ${String(span)}` };
  const refund = target.stage === 'permitting' ? Math.round(target.refundable * PERMITTING_CANCEL_REFUND) : 0;

  spans.splice(index, 1);
  state.network.version++;

  const segment = state.city.segments[target.segment];
  const where = segment ? `${segment.name} (${groupThousands(segment.lengthFt)} ft)` : `segment ${target.segment}`;
  if (target.stage === 'permitting') {
    let memo = `Refund: canceled ${target.method} cable on ${where}`;
    if (target.cost > refund) {
      const kept: string[] = [];
      if (target.cost > target.refundable) kept.push('fees');
      if (target.cost > target.refundable && target.method === 'aerial') kept.push('make-ready');
      if (target.refundable > refund) kept.push('cancellation charge');
      memo += `; ${formatMoney(target.cost - refund)} of ${joinAnd(kept)} not refundable`;
    }
    state.finance.capex.osp -= refund;
    postEntry(state, 'refund', refund, memo);
    return { ok: true, cost: -refund };
  }
  // Still logged so the player can see where the cable went.
  postEntry(state, 'refund', 0, `Removed ${target.method} cable on ${where} - no refund once construction starts`);
  return { ok: true, cost: 0 };
}

// ---------------------------------------------------------------------------
// Cabinets, splitters and the OLT
// ---------------------------------------------------------------------------

/** OLT PON ports in use: total splitters across all cabinets (any stage). */
export function ponPortsUsed(state: GameState): number {
  return state.network.cabinets.reduce((sum, c) => sum + c.splitters, 0);
}

function noFreePonPorts(state: GameState): string {
  const { olt } = state.network;
  const fix = olt.cards >= OLT_MAX_CARDS ? 'the OLT chassis is full' : 'add a line card at the CO';
  return `No free PON ports on the OLT: ${ponPortsUsed(state)} of ${olt.ponPorts} in use - ${fix}`;
}

/** After a successful placeCabinet/addSplitter: tell the player when the OLT has no PON port left. */
function noticeIfOltFull(state: GameState): void {
  const { olt } = state.network;
  if (ponPortsUsed(state) < olt.ponPorts) return;
  const next =
    olt.cards >= OLT_MAX_CARDS
      ? 'the OLT chassis is full, so no more cabinets or splitters fit'
      : 'add an OLT line card before the next cabinet or splitter';
  postNotice(state, 'oltFull', `All ${groupThousands(olt.ponPorts)} PON ports at the CO are in use: ${next}`);
}

function findCabinet(state: GameState, id: CabinetId): Cabinet | undefined {
  return state.network.cabinets.find((c) => c.id === id);
}

/** Estimate a cabinet without changing state. */
export function quoteCabinet(state: GameState, node: NodeId): CabinetQuote {
  const { city, network } = state;
  const reasons: string[] = [];
  const cost = CABINET_COST + CABINET_START_SPLITTERS * SPLITTER_COST;

  if (!isNodeId(city, node)) {
    reasons.push(`Unknown street corner: ${String(node)}`);
  } else if (network.cabinets.some((c) => c.node === node)) {
    reasons.push(`There is already a cabinet at ${cornerName(city, node)}`);
  }
  // Every splitter feeds from its own OLT PON port.
  const usedPorts = ponPortsUsed(state);
  if (usedPorts + CABINET_START_SPLITTERS > network.olt.ponPorts) reasons.push(noFreePonPorts(state));
  if (!canAfford(state, cost)) reasons.push(notEnoughCash(state, cost));

  return {
    ok: reasons.length === 0,
    reasons,
    cost,
    permitDays: CABINET_PERMIT_DAYS,
    constructDays: CABINET_CONSTRUCT_DAYS,
    splitters: CABINET_START_SPLITTERS,
    ports: CABINET_START_SPLITTERS * SPLIT_RATIO,
  };
}

export function placeCabinet(state: GameState, node: NodeId): CommandResult {
  const quote = quoteCabinet(state, node);
  if (!quote.ok) return { ok: false, reason: quote.reasons.join('; ') };

  state.network.cabinets.push({
    id: state.nextId++,
    node,
    splitters: CABINET_START_SPLITTERS,
    stage: 'permitting',
    stageDaysLeft: quote.permitDays,
    cost: quote.cost,
    orderedDay: state.day,
    liveDay: null,
  });
  state.network.version++;

  const splitters = plural(CABINET_START_SPLITTERS, 'splitter', 'splitters');
  state.finance.capex.osp += quote.cost;
  postEntry(state, 'equipment', -quote.cost, `Cabinet at ${cornerName(state.city, node)} (${splitters})`);
  noticeIfOltFull(state);
  return { ok: true, cost: quote.cost };
}

/**
 * Estimate adding one splitter to a cabinet. Blockers, in order: unknown
 * cabinet ("Unknown cabinet: 7"); already MAX_SPLITTERS_PER_CABINET ("Cabinet at
 * <corner> already has 8 splitters, the most it holds"); no free OLT PON port
 * ("No free PON ports on the OLT: 16 of 16 in use - add a line card at the
 * CO", or "- the OLT chassis is full" when no card slot is left); cash <
 * SPLITTER_COST (the shared "Not enough cash" message). Any stage.
 */
export function quoteSplitter(state: GameState, cabinet: CabinetId): SplitterQuote {
  const { network } = state;
  const reasons: string[] = [];
  const used = ponPortsUsed(state);
  const target = findCabinet(state, cabinet);
  if (!target) {
    reasons.push(`Unknown cabinet: ${String(cabinet)}`);
    return {
      ok: false,
      reasons,
      cost: SPLITTER_COST,
      splittersAfter: 0,
      portsAfter: 0,
      ponPortsUsedAfter: used,
      ponPorts: network.olt.ponPorts,
    };
  }
  if (target.splitters >= MAX_SPLITTERS_PER_CABINET) {
    const has = plural(target.splitters, 'splitter', 'splitters');
    reasons.push(`Cabinet at ${cornerName(state.city, target.node)} already has ${has}, the most it holds`);
  }
  if (used + 1 > network.olt.ponPorts) reasons.push(noFreePonPorts(state));
  if (!canAfford(state, SPLITTER_COST)) reasons.push(notEnoughCash(state, SPLITTER_COST));
  const splittersAfter = target.splitters + 1;
  return {
    ok: reasons.length === 0,
    reasons,
    cost: SPLITTER_COST,
    splittersAfter,
    portsAfter: splittersAfter * SPLIT_RATIO,
    ponPortsUsedAfter: used + 1,
    ponPorts: network.olt.ponPorts,
  };
}

/**
 * addSplitter command: if quoteSplitter is ok, splitters += 1, cabinet.cost +=
 * SPLITTER_COST, capex.osp += SPLITTER_COST, post 'equipment' -SPLITTER_COST
 * ("Splitter added at <corner> (2 x 1:32)"), network.version++, take the
 * cabinet off Sales.fullCabinets, and an 'oltFull' notice if that used the
 * last free PON port. Otherwise reject with the reasons joined by "; " and
 * change nothing.
 */
export function addSplitter(state: GameState, cabinet: CabinetId): CommandResult {
  const quote = quoteSplitter(state, cabinet);
  const target = findCabinet(state, cabinet);
  if (!quote.ok || !target) return { ok: false, reason: quote.reasons.join('; ') };

  target.splitters += 1;
  target.cost += SPLITTER_COST;
  state.network.version++;
  // It has SPLIT_RATIO free ports now: no longer turning signups away (stepSales
  // lists it again, with a new notice, when those run out).
  if (state.sales.fullCabinets.includes(cabinet)) {
    state.sales.fullCabinets = state.sales.fullCabinets.filter((id) => id !== cabinet);
  }
  state.finance.capex.osp += SPLITTER_COST;
  postEntry(
    state,
    'equipment',
    -SPLITTER_COST,
    `Splitter added at ${cornerName(state.city, target.node)} (${target.splitters} x 1:${SPLIT_RATIO})`,
  );
  noticeIfOltFull(state);
  return { ok: true, cost: SPLITTER_COST };
}

/**
 * Units the next daily step would drop on the network `after` that it would
 * not drop on today's (`now`), plus those on `onCabinet` that it drops either
 * way (sales.serviceChanges decides both).
 */
function newlyDroppedUnits(state: GameState, now: ServiceView, after: ServiceView, onCabinet?: CabinetId): number {
  const doomed = new Set(serviceChanges(state, now).drops.map((d) => d.index));
  let units = 0;
  for (const { index } of serviceChanges(state, after).drops) {
    const account = state.sales.accounts[index];
    if (account && (!doomed.has(index) || account.cabinet === onCabinet)) units += accountUnits(account);
  }
  return units;
}

/**
 * Estimate removing a cabinet: refund = round(cost x CABINET_CANCEL_REFUND)
 * while permitting, else 0; ponPortsFreed = its splitters;
 * subscribersAffected = units the next daily step would drop without it
 * (sales.serviceChanges): its subscribers that no other active cabinet in
 * reach of their street has a free port for (the others move there). Only
 * blocker: unknown cabinet ("Unknown cabinet: 7").
 */
export function quoteRemoveCabinet(state: GameState, cabinet: CabinetId): RemoveCabinetQuote {
  const target = findCabinet(state, cabinet);
  if (!target) {
    const reasons = [`Unknown cabinet: ${String(cabinet)}`];
    return { ok: false, reasons, refund: 0, ponPortsFreed: 0, subscribersAffected: 0 };
  }
  const subscribersAffected =
    state.sales.accounts.length > 0 ? newlyDroppedUnits(state, getService(state), serviceView(reachWithoutCabinet(state, target.id)), target.id) : 0;
  return {
    ok: true,
    reasons: [],
    refund: target.stage === 'permitting' ? Math.round(target.cost * CABINET_CANCEL_REFUND) : 0,
    ponPortsFreed: target.splitters,
    subscribersAffected,
  };
}

/**
 * removeCabinet command: splice the cabinet out (freeing its PON ports),
 * network.version++. Permitting: post 'refund' +refund ("Refund: cancelled
 * cabinet at <corner>"), capex.osp -= refund, result cost = -refund. Later
 * stages: post 'refund' 0 ("Removed cabinet at <corner> - no refund once
 * construction starts"), cost 0. Its subscribers lose service at the next
 * daily sales step (sales.stepSales), not here. Unknown id -> reject.
 */
export function removeCabinet(state: GameState, cabinet: CabinetId): CommandResult {
  const quote = quoteRemoveCabinet(state, cabinet);
  const cabinets = state.network.cabinets;
  const index = cabinets.findIndex((c) => c.id === cabinet);
  const target = cabinets[index];
  if (!quote.ok || !target) return { ok: false, reason: quote.reasons.join('; ') };

  cabinets.splice(index, 1);
  state.network.version++;
  const where = cornerName(state.city, target.node);
  if (target.stage === 'permitting') {
    state.finance.capex.osp -= quote.refund;
    postEntry(state, 'refund', quote.refund, `Refund: canceled cabinet at ${where}`);
    return { ok: true, cost: -quote.refund };
  }
  postEntry(state, 'refund', 0, `Removed cabinet at ${where} - no refund once construction starts`);
  return { ok: true, cost: 0 };
}

/**
 * Estimate one more OLT line card. Blockers: olt.cards >= OLT_MAX_CARDS ("The
 * OLT chassis is full: 8 of 8 line cards"); cash < OLT_CARD_COST.
 */
export function quoteOltCard(state: GameState): OltCardQuote {
  const { olt } = state.network;
  const reasons: string[] = [];
  if (olt.cards >= OLT_MAX_CARDS) reasons.push(`The OLT chassis is full: ${olt.cards} of ${OLT_MAX_CARDS} line cards`);
  if (!canAfford(state, OLT_CARD_COST)) reasons.push(notEnoughCash(state, OLT_CARD_COST));
  return {
    ok: reasons.length === 0,
    reasons,
    cost: OLT_CARD_COST,
    cardsAfter: olt.cards + 1,
    ponPortsAfter: olt.ponPorts + OLT_PORTS_PER_CARD,
  };
}

/**
 * addOltCard command: cards += 1, ponPorts += OLT_PORTS_PER_CARD, capex.co +=
 * OLT_CARD_COST, post 'equipment' -OLT_CARD_COST ("OLT line card 2 of 8 at the
 * CO (+16 PON ports)"), network.version++. Installed instantly.
 */
export function addOltCard(state: GameState): CommandResult {
  const quote = quoteOltCard(state);
  if (!quote.ok) return { ok: false, reason: quote.reasons.join('; ') };
  const { olt } = state.network;
  olt.cards += 1;
  olt.ponPorts += OLT_PORTS_PER_CARD;
  state.network.version++;
  state.finance.capex.co += OLT_CARD_COST;
  postEntry(
    state,
    'equipment',
    -OLT_CARD_COST,
    `OLT line card ${olt.cards} of ${OLT_MAX_CARDS} at the CO (+${OLT_PORTS_PER_CARD} PON ports)`,
  );
  return { ok: true, cost: OLT_CARD_COST };
}

// ---------------------------------------------------------------------------
// Build pipeline
// ---------------------------------------------------------------------------

type Buildable = Pick<CableSpan, 'stage' | 'stageDaysLeft' | 'liveDay'>;

/** One day of progress; true when the stage changed. */
function advanceOne(asset: Buildable, constructDays: number, day: number): boolean {
  if (asset.stage === 'live') return false;
  asset.stageDaysLeft--;
  if (asset.stageDaysLeft > 0) return false;
  if (asset.stage === 'permitting') {
    asset.stage = 'constructing';
    asset.stageDaysLeft = constructDays;
  } else {
    asset.stage = 'live';
    asset.stageDaysLeft = 0;
    asset.liveDay = day;
  }
  return true;
}

/**
 * One day of an aerial span's rebuild underground; true when its stage
 * changed. permitting -> constructing (stageDaysLeft = constructDays) ->
 * done: method 'underground', conversion null, any outage cleared (the new
 * cable is in service). A stage left at 0 days (a hand-edited save) moves on
 * the next day.
 */
function advanceConversion(span: CableSpan): boolean {
  const conversion = span.conversion;
  if (conversion === null) return false;
  if (span.stage !== 'live' || span.method !== 'aerial') {
    // Only live aerial plant is rebuilt (save validation holds it); never leave one stuck.
    span.conversion = null;
    return true;
  }
  conversion.stageDaysLeft--;
  if (conversion.stageDaysLeft > 0) return false;
  if (conversion.stage === 'permitting') {
    conversion.stage = 'constructing';
    conversion.stageDaysLeft = Math.max(1, conversion.constructDays);
    return true;
  }
  span.method = 'underground';
  span.conversion = null;
  span.outage = null;
  return true;
}

/**
 * Advance every span and cabinet by one day: decrement stageDaysLeft; at 0,
 * permitting -> constructing (stageDaysLeft = constructDays for spans,
 * CABINET_CONSTRUCT_DAYS for cabinets), constructing -> live (liveDay = state.day).
 * Round 4: a live span's underground rebuild (CableSpan.conversion) moves
 * the same way, permitting -> constructing -> done, when the span becomes
 * underground (conversion null, any outage cleared): pole rent stops at the
 * next close and storms use the underground chances from then on. An outage
 * does not hold the rebuild up. Bumps network.version if any stage changed.
 * Called by tick() after state.day has been incremented.
 */
export function advanceNetwork(state: GameState): void {
  let changed = false;
  for (const span of state.network.spans) {
    changed = advanceOne(span, span.constructDays, state.day) || changed;
    changed = advanceConversion(span) || changed;
  }
  for (const cabinet of state.network.cabinets) {
    changed = advanceOne(cabinet, CABINET_CONSTRUCT_DAYS, state.day) || changed;
  }
  if (changed) state.network.version++;
}

// ---------------------------------------------------------------------------
// Service: who the network passes
// ---------------------------------------------------------------------------

/**
 * Recompute service from scratch (see ServiceSnapshot). Connected segments are
 * live spans flood-filled from the CO through live spans. A cabinet is active
 * when live and its node is the CO node or touches a CO-connected live span.
 * A connected segment is lit when its nearer endpoint is strictly less than
 * CABINET_REACH_FT from an active cabinet along connected cable (a segment
 * touching the cabinet's node is at distance 0 however long it is); it is
 * served by the nearest such cabinet (ties -> lower id). A parcel is passed when
 * it exists and its own Parcel.segment is lit.
 */
export function computeService(state: GameState): ServiceSnapshot {
  return snapshotFrom(state, liveReach(state));
}

/** A network's reach today and what its outages cut off (all day-independent). */
interface LiveReach {
  reach: Reach;
  interrupted: Set<SegmentId>;
  cutOff: Map<SegmentId, ReadonlySet<CabinetId>>;
}

/**
 * The cabinets of `reach` that reach each lit segment but no longer do in
 * `working` (the same network with fewer live spans), per segment that has
 * any, ascending by segment; and the segments no cabinet reaches in
 * `working` at all.
 */
function cutOffBy(reach: Reach, working: Reach): { interrupted: Set<SegmentId>; cutOff: Map<SegmentId, ReadonlySet<CabinetId>> } {
  const interrupted = new Set<SegmentId>();
  const cutOff = new Map<SegmentId, ReadonlySet<CabinetId>>();
  // reach.serving is ascending by segment, so both come out ascending.
  for (const segment of reach.serving.keys()) {
    const still = working.reachers.get(segment) ?? [];
    if (still.length === 0) interrupted.add(segment);
    const lost = (reach.reachers.get(segment) ?? []).filter((c) => !still.includes(c));
    if (lost.length > 0) cutOff.set(segment, new Set(lost));
  }
  return { interrupted, cutOff };
}

/**
 * The coverage rule on the network as it stands: live spans and live
 * cabinets. Round 4: when any live span is out (CableSpan.outage), the rule
 * runs again on the live spans minus those, with the same cabinets; a
 * cabinet that reaches a lit segment in the first run but not in the second
 * is cut off from it (its subscribers there are served by another or have no
 * service: outageService), and a segment no cabinet reaches in the second
 * run is interrupted.
 */
function liveReach(state: GameState): LiveReach {
  const { city, network } = state;
  const liveSegments = new Set<SegmentId>();
  const workingSegments = new Set<SegmentId>();
  for (const span of network.spans) {
    if (span.stage !== 'live') continue;
    liveSegments.add(span.segment);
    if (span.outage === null) workingSegments.add(span.segment);
  }
  const cabinets = network.cabinets.filter((c) => c.stage === 'live');
  const reach = computeReach(city, liveSegments, cabinets);
  if (workingSegments.size === liveSegments.size) return { reach, interrupted: new Set(), cutOff: new Map() };
  return { reach, ...cutOffBy(reach, computeReach(city, workingSegments, cabinets)) };
}

/**
 * Round 4c/4d fix: the day each segment lit today first lit with the plant it
 * has now, ascending by segment. Pure. The earliest day D on which the
 * coverage rule over the spans and cabinets live today whose liveDay <= D
 * (no liveDay: day 0) lights it; lit-ness only grows as plant goes live, so a
 * binary search over the plant's live days finds it. Plant since removed,
 * rebuilt or out of service is not remembered: it is what the plant says
 * today, at most state.day. For saves from before round 4c/4d, whose
 * customers state has no streets yet (customers.seedStreets).
 */
export function litSinceDays(state: GameState): Map<SegmentId, number> {
  const { city, network } = state;
  const spans = network.spans.filter((s) => s.stage === 'live').map((s) => ({ segment: s.segment, day: Math.min(state.day, Math.max(0, s.liveDay ?? 0)) }));
  const cabinets = network.cabinets.filter((c) => c.stage === 'live').map((c) => ({ cabinet: c, day: Math.min(state.day, Math.max(0, c.liveDay ?? 0)) }));
  const today = computeReach(city, new Set(spans.map((s) => s.segment)), cabinets.map((c) => c.cabinet));
  const days = [...new Set([...spans.map((s) => s.day), ...cabinets.map((c) => c.day)])].sort((a, b) => a - b);
  const litAt = new Map<number, ReadonlySet<SegmentId>>();
  const lit = (i: number): ReadonlySet<SegmentId> => {
    let found = litAt.get(i);
    if (!found) {
      const day = days[i] as number;
      const live = new Set(spans.filter((s) => s.day <= day).map((s) => s.segment));
      found = new Set(computeReach(city, live, cabinets.filter((c) => c.day <= day).map((c) => c.cabinet)).serving.keys());
      litAt.set(i, found);
    }
    return found;
  };
  const out = new Map<SegmentId, number>();
  for (const segment of today.serving.keys()) {
    let lo = 0;
    let hi = days.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lit(mid).has(segment)) hi = mid;
      else lo = mid + 1;
    }
    out.set(segment, days[lo] ?? state.day);
  }
  return out;
}

/** Whether an outage cuts a subscriber on `segment` wired to `cabinet` off (ServiceSnapshot.cutOffCabinets). */
export function isCutOff(service: ServiceSnapshot, segment: SegmentId, cabinet: CabinetId): boolean {
  if (service.cutOffCabinets.size === 0) return false;
  return service.cutOffCabinets.get(segment)?.has(cabinet) ?? false;
}

/**
 * Who an outage leaves without service today (outageService): the parcels
 * of the accounts cut off, and the splitter ports the other accounts it cut
 * off from their own cabinet borrow on the cabinets serving them meanwhile.
 */
export interface OutageService {
  cutOff: ReadonlySet<ParcelId>;
  lent: ReadonlyMap<CabinetId, number>;
}

const NO_OUTAGE: OutageService = { cutOff: new Set(), lent: new Map() };

/**
 * The service rule (sales.serviceChanges) applied to the working view of an
 * outage, without dropping anyone: in account order, an account whose own
 * cabinet `cutOffCabinets` lists for its street is served meanwhile by the
 * first other cabinet of the street's `segmentCabinets` that still reaches it
 * and has the ports free (ports lent earlier in the pass counted); with none
 * it has no service.
 */
function outageServiceOf(
  state: GameState,
  cutOffCabinets: ReadonlyMap<SegmentId, ReadonlySet<CabinetId>>,
  segmentCabinets: ReadonlyMap<SegmentId, readonly CabinetId[]>,
): OutageService {
  if (cutOffCabinets.size === 0) return NO_OUTAGE;
  let used: Map<CabinetId, number> | null = null;
  const capacity = new Map<CabinetId, number>();
  for (const cabinet of state.network.cabinets) capacity.set(cabinet.id, cabinetPortCapacity(cabinet));
  const cutOff = new Set<ParcelId>();
  const lent = new Map<CabinetId, number>();
  for (const account of state.sales.accounts) {
    const parcel = state.city.parcels[account.parcel];
    const lost = parcel ? cutOffCabinets.get(parcel.segment) : undefined;
    if (!parcel || !lost?.has(account.cabinet)) continue;
    used ??= cabinetPortsUsed(state);
    const ports = accountPorts(state, account);
    const free = (c: CabinetId) => (capacity.get(c) ?? 0) - (used?.get(c) ?? 0) - (lent.get(c) ?? 0);
    const standIn = (segmentCabinets.get(parcel.segment) ?? []).find((c) => !lost.has(c) && free(c) >= ports);
    if (standIn === undefined) cutOff.add(account.parcel);
    else lent.set(standIn, (lent.get(standIn) ?? 0) + ports);
  }
  return { cutOff, lent };
}

/**
 * Who an outage leaves without service today on `service` (a snapshot of
 * `state`'s network): see OutageService and outageServiceOf. An account is cut
 * off when the outage cuts its own cabinet off from its street
 * (ServiceSnapshot.cutOffCabinets) and no other cabinet that still reaches the
 * street has a port free for it. Pure; O(accounts) while any span is out.
 */
export function outageService(state: GameState, service: ServiceSnapshot): OutageService {
  return outageServiceOf(state, service.cutOffCabinets, service.segmentCabinets);
}

/** Snapshot for today from a network's reach (the only day-dependent part is which parcels exist). */
function snapshotFrom(state: GameState, { reach, interrupted, cutOff }: LiveReach): ServiceSnapshot {
  const { city, network, day } = state;
  const litSegments = new Set<SegmentId>();
  const servingCabinet = new Map<SegmentId, CabinetId>();
  const servingDistanceFt = new Map<SegmentId, number>();
  const segmentCabinets = new Map<SegmentId, readonly CabinetId[]>();
  const cabinetCoverage = new Map<CabinetId, CabinetCoverage>();
  for (const id of reach.active) cabinetCoverage.set(id, { segments: [], parcels: 0, passings: 0 });
  // reach.serving is ascending by segment, so every list below comes out ascending.
  for (const [segment, { cabinet, distanceFt }] of reach.serving) {
    litSegments.add(segment);
    servingCabinet.set(segment, cabinet);
    servingDistanceFt.set(segment, distanceFt);
    segmentCabinets.set(segment, reach.reachers.get(segment) ?? [cabinet]);
    cabinetCoverage.get(cabinet)?.segments.push(segment);
  }

  const passedParcels: ParcelId[] = [];
  let passings = 0;
  if (litSegments.size > 0) {
    for (const parcel of city.parcels) {
      if (parcel.appearsDay > day) continue;
      const cabinet = servingCabinet.get(parcel.segment);
      if (cabinet === undefined) continue;
      passedParcels.push(parcel.id);
      passings += parcel.units;
      const coverage = cabinetCoverage.get(cabinet);
      if (coverage) {
        coverage.parcels++;
        coverage.passings += parcel.units;
      }
    }
  }

  return {
    networkVersion: network.version,
    day,
    connectedSegments: new Set(reach.connected),
    litSegments,
    activeCabinets: new Set(reach.active),
    servingCabinet,
    servingDistanceFt,
    segmentCabinets,
    cabinetCoverage,
    passedParcels,
    passings,
    interruptedSegments: new Set(interrupted),
    cutOffCabinets: new Map(cutOff),
  };
}

/**
 * The lit segments a live cabinet at `node` would serve today: the coverage
 * rule (computeReach) on today's live cable and active cabinets plus a live
 * cabinet at `node`, keeping only the segments that cabinet would win. It is
 * active only when `node` is the CO or touches CO-connected live cable, and it
 * reaches along that cable (not along streets). It takes the id of the cabinet
 * already standing at `node`, else the id the next one would get
 * (state.nextId), so equal-distance ties go to existing cabinets as they will.
 * Empty for an invalid node. The cabinet placement preview uses it.
 */
export function segmentsLitByCabinetAt(state: GameState, node: NodeId): Set<SegmentId> {
  const { city, network } = state;
  const out = new Set<SegmentId>();
  if (!isNodeId(city, node)) return out;
  const service = getService(state);
  const connected = service.connectedSegments;
  const reached = node === city.coNode || segmentsAtNode(city, node).some((id) => connected.has(id));
  if (!reached || connected.size === 0) return out;
  const id = network.cabinets.find((c) => c.node === node)?.id ?? state.nextId;
  const onCable = (seg: StreetSegment) => connected.has(seg.id);
  for (const { segment, distanceFt } of segmentsWithin(city, node, CABINET_REACH_FT, onCable)) {
    const server = service.servingCabinet.get(segment);
    const best = service.servingDistanceFt.get(segment);
    // Nearest wins, ties to the lower id: the same order computeReach uses.
    if (server === undefined || best === undefined || server === id || distanceFt < best || (distanceFt === best && id < server)) {
      out.add(segment);
    }
  }
  return out;
}

/** Who serves what once everything already ordered is built. */
export interface PlannedService {
  /** Segments that will connect to the CO once every span (any stage) is live. */
  connectedSegments: ReadonlySet<SegmentId>;
  /** For each segment that will be lit, its nearest cabinet (any stage) along that cable (ties -> lower id). */
  servingCabinet: ReadonlyMap<SegmentId, CabinetId>;
}

const plannedCache = new WeakMap<GameState, { network: Network; version: number; planned: PlannedService }>();

/**
 * The coverage rule applied as if every span and cabinet already ordered (any
 * stage) were live: the network the player has committed to. The cabinet
 * placement preview uses it, so a cabinet still permitting counts as covering
 * its streets. Memoized on (state, network.version).
 */
export function plannedService(state: GameState): PlannedService {
  const { network } = state;
  const cached = plannedCache.get(state);
  if (cached && cached.network === network && cached.version === network.version) return cached.planned;
  const live = new Set<SegmentId>(network.spans.map((s) => s.segment));
  const reach = computeReach(state.city, live, network.cabinets);
  const servingCabinet = new Map<SegmentId, CabinetId>();
  for (const [segment, { cabinet }] of reach.serving) servingCabinet.set(segment, cabinet);
  const planned: PlannedService = { connectedSegments: reach.connected, servingCabinet };
  plannedCache.set(state, { network, version: network.version, planned });
  return planned;
}

// By network, not by game: with several towns each keeps its own.
const serviceCache = new WeakMap<Network, { reach: LiveReach; snapshot: ServiceSnapshot }>();

/**
 * computeService memoized on (state, network.version, day). Safe to call every
 * frame. A new day on an unchanged network reuses the network's reach and only
 * recounts which parcels exist.
 */
export function getService(state: GameState): ServiceSnapshot {
  const cached = serviceCache.get(state.network);
  const sameNetwork = cached !== undefined && cached.snapshot.networkVersion === state.network.version;
  if (cached && sameNetwork && cached.snapshot.day === state.day) return cached.snapshot;
  const reach = cached && sameNetwork ? cached.reach : liveReach(state);
  const snapshot = snapshotFrom(state, reach);
  serviceCache.set(state.network, { reach, snapshot });
  return snapshot;
}

export function spanOnSegment(state: GameState, segment: SegmentId): CableSpan | undefined {
  return state.network.spans.find((s) => s.segment === segment);
}

// ---------------------------------------------------------------------------
// Round 4 (sim-storms): converting aerial spans to underground
// ---------------------------------------------------------------------------

/**
 * What convertSpan(span) would take now: see ConvertQuote. Allowed for a
 * live aerial span with no conversion running (an outage does not block
 * it). Cost lines like quoteCable's for one underground order on that
 * segment: underground bore + rock (refundable: false here, a conversion
 * cannot be cancelled), engineering and the city permit; no make-ready.
 * Permit days PERMIT_DAYS_MIN..MAX (a remembered underground draw for the
 * segment applies, as in layCable); construction days as an underground
 * span of that length. poleRentSaved = polesOnSegment x
 * POLE_RENT_PER_POLE_PER_MONTH; repairsAvoidedPerYear = round(weather.stormRisk
 * aerial minus underground repair dollars a year). Blockers, in order:
 * unknown span ("Unknown cable span: 7"), not live yet, already
 * underground, already being rebuilt, not enough cash. Never throws for bad
 * input. Pure.
 */
export function quoteConvert(state: GameState, span: SpanId): ConvertQuote {
  const quote: ConvertQuote = {
    ok: false,
    reasons: [],
    span,
    cost: 0,
    lines: [],
    permitDaysMin: 0,
    permitDaysMax: 0,
    constructDays: 0,
    poleRentSaved: 0,
    repairsAvoidedPerYear: 0,
    exposure: 'sheltered',
  };
  const target = state.network.spans.find((s) => s.id === span);
  const segment = target ? state.city.segments[target.segment] : undefined;
  if (!target || !segment) {
    quote.reasons.push(`Unknown cable span: ${String(span)}`);
    return quote;
  }
  const blocker = buryBlocker(target, segment);
  if (blocker !== null) quote.reasons.push(blocker);

  const charges = spanCharges(segment, 'underground');
  const lines: QuoteLine[] = [
    {
      kind: 'cable',
      label: 'Underground bore',
      quantity: segment.lengthFt,
      unit: 'ft',
      rate: UNDERGROUND_COST_PER_FT,
      amount: charges.construction,
      refundable: false,
    },
    {
      kind: 'rock',
      label: 'Rock surcharge',
      quantity: charges.rock > 0 ? segment.lengthFt : 0,
      unit: 'ft',
      rate: UNDERGROUND_ROCK_SURCHARGE_PER_FT,
      amount: charges.rock,
      refundable: false,
    },
    { kind: 'engineering', label: 'Engineering', quantity: 1, unit: 'order', rate: ENGINEERING_FEE, amount: ENGINEERING_FEE, refundable: false },
    {
      kind: 'permit',
      label: 'City permit',
      quantity: 1,
      unit: 'order',
      rate: PERMIT_FEE_UNDERGROUND,
      amount: PERMIT_FEE_UNDERGROUND,
      refundable: false,
    },
  ];
  quote.lines = lines.filter((line) => line.quantity > 0);
  for (const line of quote.lines) quote.cost += line.amount;

  const remembered = rememberedPermitDays(state, segment.id, 'underground');
  [quote.permitDaysMin, quote.permitDaysMax] = remembered === null ? permitRange('underground') : [remembered, remembered];
  quote.constructDays = constructDaysFor(segment, 'underground');
  quote.poleRentSaved = target.method === 'aerial' ? polesOnSegment(segment) * POLE_RENT_PER_POLE_PER_MONTH : 0;
  const aerial = stormRisk(state, segment, 'aerial').repairCostPerYear;
  const underground = stormRisk(state, segment, 'underground').repairCostPerYear;
  quote.repairsAvoidedPerYear = Math.round(aerial - underground);
  quote.exposure = exposureBand(segmentExposure(state.city, segment.id));

  if (quote.reasons.length === 0 && !canAfford(state, quote.cost)) quote.reasons.push(notEnoughCash(state, quote.cost));
  quote.ok = quote.reasons.length === 0;
  return quote;
}

/**
 * convertSpan command: rejects with quoteConvert's first reason (state
 * untouched) unless ok and cash covers the cost. On success: posts one
 * 'construction' entry ("Underground rebuild: Elm St (240 ft)"), adds the
 * cost to span.cost and finance.capex.osp, sets span.conversion = { stage:
 * 'permitting', stageDaysLeft: the permit draw (events rng; a remembered
 * memo is reused and a fresh draw remembered, as layCable does),
 * constructDays, cost, orderedDay } and bumps network.version. The daily
 * build step (advanceNetwork) moves it through permitting and construction
 * like a span; when it completes, method = 'underground', conversion = null,
 * any outage cleared, network.version++ (pole rent stops at the next close,
 * storms now use the underground chances). The span's refundable part is
 * unchanged: it is live, so removeSpan on a converting span removes it whole
 * with no refund. Cost = quote cost.
 */
export function convertSpan(state: GameState, span: SpanId, rng: Rng): CommandResult {
  const quote = quoteConvert(state, span);
  const target = state.network.spans.find((s) => s.id === span);
  const segment = target ? state.city.segments[target.segment] : undefined;
  if (!quote.ok || !target || !segment) return { ok: false, reason: quote.reasons[0] ?? 'This span cannot be converted' };

  const remembered = rememberedPermitDays(state, segment.id, 'underground');
  const permitDays = remembered ?? drawPermitDays('underground', rng);
  recordMemos(state, 'underground', remembered === null ? [segment.id] : [], permitDays);
  target.conversion = {
    stage: 'permitting',
    stageDaysLeft: Math.max(1, permitDays),
    constructDays: quote.constructDays,
    cost: quote.cost,
    orderedDay: state.day,
  };
  target.cost += quote.cost;
  state.network.version++;
  state.finance.capex.osp += quote.cost;
  postEntry(state, 'construction', -quote.cost, `Underground rebuild: ${segment.name} (${groupThousands(segment.lengthFt)} ft)`);
  return { ok: true, cost: quote.cost };
}

/**
 * What burySpans(spans) would take now: the spans convertSpan would each
 * accept, as one underground order. Construction and rock per segment as in
 * quoteConvert; engineering and the city permit once for the lot (orderFees),
 * as layCable charges them, so a neighborhood costs less together than street
 * by street. Blockers: no spans, the first span quoteConvert would refuse
 * (its own reason), not enough cash. Pure.
 */
export function quoteBury(state: GameState, spans: readonly SpanId[]): BuryQuote {
  const ids = [...new Set(spans)].sort((a, b) => a - b);
  const quote: BuryQuote = { ok: false, reasons: [], spans: ids, lengthFt: 0, cost: 0, fees: 0, permitDaysMin: 0, permitDaysMax: 0, constructDays: 0 };
  if (ids.length === 0) {
    quote.reasons.push('Pick at least one street to bury');
    return quote;
  }
  const byId = new Map(state.network.spans.map((s) => [s.id, s]));
  const memos = activeMemos(state, 'underground');
  const [min, max] = permitRange('underground');
  const permits: [number, number][] = [];
  for (const id of ids) {
    const span = byId.get(id);
    const segment = span ? state.city.segments[span.segment] : undefined;
    if (!span || !segment) {
      quote.reasons.push(`Unknown cable span: ${String(id)}`);
      continue;
    }
    const blocker = buryBlocker(span, segment);
    if (blocker !== null) quote.reasons.push(blocker);
    quote.lengthFt += segment.lengthFt;
    quote.cost += spanCharges(segment, 'underground').total;
    quote.constructDays = Math.max(quote.constructDays, constructDaysFor(segment, 'underground'));
    const memo = memos.get(segment.id);
    permits.push(memo === undefined ? [min, max] : [memo, memo]);
  }
  quote.fees = orderFees('underground');
  quote.cost += quote.fees;
  if (permits.length > 0) {
    quote.permitDaysMin = Math.min(...permits.map((p) => p[0]));
    quote.permitDaysMax = Math.max(...permits.map((p) => p[1]));
  }
  if (quote.reasons.length === 0 && !canAfford(state, quote.cost)) quote.reasons.push(notEnoughCash(state, quote.cost));
  quote.ok = quote.reasons.length === 0;
  return quote;
}

/** Why a span can't be rebuilt underground now (quoteConvert, quoteBury), or null. */
function buryBlocker(span: CableSpan, segment: StreetSegment): string | null {
  if (span.stage !== 'live') return `The cable on ${segment.name} is still being built: rebuild it underground once it is live`;
  if (span.method !== 'aerial') return `The cable on ${segment.name} is already underground`;
  if (span.conversion !== null) return `The cable on ${segment.name} is already being rebuilt underground`;
  return null;
}

/**
 * burySpans command: rejects with quoteBury's first reason (state untouched)
 * unless every span can be rebuilt and cash covers the lot. On success every
 * span gets a conversion as convertSpan gives one: one permit draw for the
 * order (segments with a remembered draw keep theirs), the fees spread over
 * the spans by length with the remainder on the last, one 'construction'
 * entry. Cost = quote cost.
 */
export function burySpans(state: GameState, spans: readonly SpanId[], rng: Rng): CommandResult {
  const quote = quoteBury(state, spans);
  if (!quote.ok) return { ok: false, reason: quote.reasons[0] ?? 'These streets cannot be buried' };
  const byId = new Map(state.network.spans.map((s) => [s.id, s]));
  const targets = quote.spans.map((id) => byId.get(id) as CableSpan);
  const memos = activeMemos(state, 'underground');
  const freshSegments = targets.map((t) => t.segment).filter((id) => !memos.has(id));
  const freshDays = freshSegments.length > 0 ? drawPermitDays('underground', rng) : 0;
  let feesLeft = quote.fees;
  targets.forEach((target, i) => {
    const segment = state.city.segments[target.segment] as StreetSegment;
    const share = i === targets.length - 1 ? feesLeft : Math.floor((quote.fees * segment.lengthFt) / Math.max(1, quote.lengthFt));
    feesLeft -= share;
    const cost = spanCharges(segment, 'underground').total + share;
    target.conversion = {
      stage: 'permitting',
      stageDaysLeft: Math.max(1, memos.get(target.segment) ?? freshDays),
      constructDays: constructDaysFor(segment, 'underground'),
      cost,
      orderedDay: state.day,
    };
    target.cost += cost;
  });
  recordMemos(state, 'underground', freshSegments, freshDays);
  state.network.version++;
  state.finance.capex.osp += quote.cost;
  const streets = listWithMore(streetNames(state, targets.map((t) => t.segment)), 3);
  postEntry(state, 'construction', -quote.cost, `Underground rebuild: ${streets} (${groupThousands(quote.lengthFt)} ft)`);
  return { ok: true, cost: quote.cost };
}

/**
 * Who loses service if the cable on `segment` breaks, everything else live
 * working (today's outages left out: this is about the plant, not the day):
 * subscribed units by the street they are on. Counts the street
 * itself and everything fed through it that has no other way to the CO,
 * after other cabinets in reach stood in where they have ports free
 * (outageServiceOf). Pure; one coverage run.
 */
export function customersBehind(state: GameState, segment: SegmentId): Map<SegmentId, number> {
  const service = getService(state);
  const full = serviceCache.get(state.network)?.reach.reach ?? liveReach(state).reach;
  const working = new Set<SegmentId>();
  for (const s of state.network.spans) if (s.stage === 'live' && s.segment !== segment) working.add(s.segment);
  const { cutOff } = cutOffBy(full, computeReach(state.city, working, state.network.cabinets.filter((c) => c.stage === 'live')));
  const out = new Map<SegmentId, number>();
  if (cutOff.size === 0) return out;
  const lost = outageServiceOf(state, cutOff, service.segmentCabinets).cutOff;
  if (lost.size === 0) return out;
  for (const account of state.sales.accounts) {
    if (!lost.has(account.parcel)) continue;
    const street = state.city.parcels[account.parcel]?.segment;
    if (street !== undefined) out.set(street, (out.get(street) ?? 0) + accountUnits(account));
  }
  return out;
}

/** What one span's outage cuts off today (outageImpact). */
export interface OutageImpact {
  /** Segments this span's repair alone would bring a cut-off cabinet back to (ServiceSnapshot.cutOffCabinets), ascending. */
  segments: SegmentId[];
  /** Subscribed units of the accounts cut off today (outageService) that the repair would bring back. */
  subscribers: number;
}

/**
 * What the outage on `span` cuts off today: with that span repaired (every
 * other outage kept), the segments a cabinet cut off from them would reach
 * again, and the subscribed units of the accounts that would have service
 * again (outageService on that view). Empty for a span without an outage
 * or an unknown id. A street cut off by two outages in a row is counted for
 * neither (it needs both repaired). For the inspect card, the span panel and
 * the advisor. Pure.
 */
export function outageImpact(state: GameState, span: SpanId): OutageImpact {
  const target = state.network.spans.find((s) => s.id === span);
  const service = getService(state);
  if (!target || target.outage === null || service.cutOffCabinets.size === 0) return { segments: [], subscribers: 0 };
  const now = outageService(state, service);
  const working = new Set<SegmentId>();
  for (const s of state.network.spans) if (s.stage === 'live' && (s.outage === null || s.id === span)) working.add(s.segment);
  const cabinets = state.network.cabinets.filter((c) => c.stage === 'live');
  // The outage-agnostic reach getService just used (memoized with the snapshot).
  const full = serviceCache.get(state.network)?.reach.reach ?? liveReach(state).reach;
  const repaired = cutOffBy(full, computeReach(state.city, working, cabinets)).cutOff;
  const segments: SegmentId[] = [];
  for (const [segment, lost] of service.cutOffCabinets) {
    const still = repaired.get(segment);
    if ([...lost].some((c) => !still?.has(c))) segments.push(segment);
  }
  segments.sort((a, b) => a - b);
  let subscribers = 0;
  if (now.cutOff.size > 0) {
    const then = outageServiceOf(state, repaired, service.segmentCabinets);
    for (const account of state.sales.accounts) if (now.cutOff.has(account.parcel) && !then.cutOff.has(account.parcel)) subscribers += accountUnits(account);
  }
  return { segments, subscribers };
}
