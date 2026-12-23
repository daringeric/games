// Juno's ideas: where to build next, cheapest per home first. Each idea is a
// whole build that ends in lit homes: a new cabinet with the cable that joins
// it to the CO and the streets around it, or more streets around a cabinet
// that is already there. It names the streets to go down, overhead or
// underground, and what it takes. Pure: the sim prices and builds everything.

import { rankedCorners, planCustomers } from '../sim/advisor';
import { CABINET_REACH_FT, CABINET_START_SPLITTERS, CPP_TARGET, OLT_CARD_COST, POLE_SPACING_FT } from '../sim/balance';
import { coveragePreview, buildOutPlan, smallerBuildPlan } from '../sim/coverage';
import { cppBand } from '../sim/metrics';
import { orderFees, plannedService, ponPortsUsed, quoteCabinet, quoteCable, spanCharges } from '../sim/network';
import type { SmallerBuildPlan } from '../sim/coverage';
import type { CableMethod, Command, CppBand, GameState, NodeId, SegmentId, StreetSegment } from '../sim/types';
import { exposureBand, preferredMethod, segmentExposure } from '../sim/weather';
import { parcelsServedBy, segmentsWithin } from '../sim/streets';
import type { Flag } from './glance';
import { formatMoney } from './format';

/** Corners priced for the list: the ranking already puts the likeliest first. */
const LOOK_AT = 24;
/** Two ideas whose new streets overlap by more than this share are the same idea. */
const SAME_SHARE = 0.4;

/** One leg of the work: a street, how, and how far. */
export interface IdeaStep {
  street: string;
  method: CableMethod;
  feet: number;
  /** Rock under it (underground), or storms often hit it (overhead). */
  rock: boolean;
  storms: boolean;
  segments: SegmentId[];
}

export interface Idea {
  /** A new cabinet and its cable, or more streets off one that stands there. */
  kind: 'cabinet' | 'streets';
  node: NodeId;
  /** Dollars per home passed, and its band. */
  cpp: number;
  band: CppBand;
  cost: number;
  homes: number;
  /** The customers these streets should sign at today's prices. */
  customers: number;
  aerial: SegmentId[];
  underground: SegmentId[];
  /** Streets the cabinet lights. */
  lit: SegmentId[];
  /** In building order: the way out from the plant, then the streets around the cabinet, the longest first. */
  steps: IdeaStep[];
  needs: { aerialFt: number; undergroundFt: number; poles: number; days: number };
  commands: Command[];
  cashAfter: number;
  /** Why it can't be ordered now. */
  problems: Flag[];
  ok: boolean;
}

function feetOf(state: GameState, ids: readonly SegmentId[]): number {
  return ids.reduce((ft, id) => ft + (state.city.segments[id]?.lengthFt ?? 0), 0);
}

function stepsOf(state: GameState, plan: SmallerBuildPlan): IdeaStep[] {
  const aerial = new Set(plan.aerial);
  const collect = (ids: readonly SegmentId[]) => {
    const steps = new Map<string, IdeaStep>();
    for (const id of ids) {
      const segment = state.city.segments[id] as StreetSegment;
      const method: CableMethod = aerial.has(id) ? 'aerial' : 'underground';
      const key = `${segment.name}|${method}`;
      const step = steps.get(key) ?? { street: segment.name, method, feet: 0, rock: false, storms: false, segments: [] };
      step.feet += segment.lengthFt;
      step.segments.push(id);
      step.rock ||= method === 'underground' && segment.rock;
      step.storms ||= method === 'aerial' && exposureBand(segmentExposure(state.city, id)) === 'exposed';
      steps.set(key, step);
    }
    return [...steps.values()];
  };
  return [...collect(plan.feeder), ...collect(plan.reach).sort((a, b) => b.feet - a.feet || a.street.localeCompare(b.street))];
}

function unitsOn(state: GameState, segment: SegmentId): number {
  let units = 0;
  for (const id of parcelsServedBy(state.city, segment)) {
    const parcel = state.city.parcels[id];
    if (parcel && parcel.appearsDay <= state.day) units += parcel.units;
  }
  return units;
}

/**
 * More streets off the cabinet at `node`: from the cable already there, the
 * street with the cheapest homes next, again and again while each is within
 * the cost target and the whole fits `budget`. Null when no street qualifies.
 */
function streetsPlan(state: GameState, node: NodeId, budget: number): SmallerBuildPlan | null {
  const { city, network } = state;
  const cabled = new Set<SegmentId>(network.spans.map((s) => s.segment));
  const served = plannedService(state).servingCabinet;
  const here = network.cabinets.find((c) => c.node === node)?.id;
  const laid = new Set(cabled);
  const picked: { id: SegmentId; method: CableMethod }[] = [];
  const used = new Set<CableMethod>();
  let cost = 0;
  for (;;) {
    // The corners the cabinet reaches along the cable laid so far.
    const joined = new Set<NodeId>([node]);
    for (const { segment } of segmentsWithin(city, node, CABINET_REACH_FT, (s) => laid.has(s.id))) {
      const s = city.segments[segment];
      if (laid.has(segment) && s) joined.add(s.a).add(s.b);
    }
    let best: { id: SegmentId; method: CableMethod; price: number; each: number } | null = null;
    for (const { segment } of segmentsWithin(city, node, CABINET_REACH_FT)) {
      const s = city.segments[segment];
      if (!s || laid.has(segment) || (!joined.has(s.a) && !joined.has(s.b))) continue;
      const units = unitsOn(state, segment);
      if (units === 0) continue;
      const method = preferredMethod(state, s);
      const price = spanCharges(s, method).total + (used.has(method) ? 0 : orderFees(method));
      const each = price / units;
      if (each <= CPP_TARGET && cost + price <= budget && (!best || each < best.each)) best = { id: segment, method, price, each };
    }
    if (!best) break;
    laid.add(best.id);
    used.add(best.method);
    picked.push({ id: best.id, method: best.method });
    cost += best.price;
  }
  const lit = segmentsWithin(city, node, CABINET_REACH_FT, (s) => laid.has(s.id))
    .map((s) => s.segment)
    .filter((id) => laid.has(id) && !cabled.has(id) && (served.get(id) ?? here) === here);
  const passings = lit.reduce((n, id) => n + unitsOn(state, id), 0);
  if (passings === 0) return null;
  const by = (method: CableMethod) => picked.filter((q) => q.method === method).map((q) => q.id).sort((a, b) => a - b);
  const plan: SmallerBuildPlan = { node, feeder: [], reach: picked.map((q) => q.id), aerial: by('aerial'), underground: by('underground'), commands: [], cost: 0, passings, cpp: null, lit };
  for (const method of ['aerial', 'underground'] as const) {
    if (plan[method].length === 0) continue;
    plan.commands.push({ type: 'layCable', segments: [...plan[method]], method });
    plan.cost += quoteCable(state, plan[method], method).cost;
  }
  plan.cpp = plan.cost / passings;
  return plan;
}

function ideaFor(state: GameState, plan: SmallerBuildPlan): Idea | null {
  if (plan.cpp === null || plan.passings <= 0) return null;
  const { network, finance } = state;
  const kind = plan.commands.some((c) => c.type === 'placeCabinet') ? 'cabinet' : 'streets';
  const cabinet = quoteCabinet(state, plan.node);
  const problems: Flag[] = [];
  if (finance.cash < plan.cost) problems.push({ pic: 'cash', text: `${formatMoney(plan.cost - finance.cash)} short`, tone: 'bad' });
  if (kind === 'cabinet' && ponPortsUsed(state) + CABINET_START_SPLITTERS > network.olt.ponPorts) {
    problems.push({ pic: 'dots', text: 'CO needs a card', tone: 'bad', detail: `Every port at the CO is in use: add a line card (${formatMoney(OLT_CARD_COST)}) first` });
  }
  const days = (['aerial', 'underground'] as const).map((method) => {
    if (plan[method].length === 0) return 0;
    const q = quoteCable(state, plan[method], method);
    return q.permitDaysMax + q.constructDays;
  });
  return {
    kind,
    node: plan.node,
    cpp: plan.cpp,
    band: cppBand(plan.cpp),
    cost: plan.cost,
    homes: plan.passings,
    customers: Math.round(planCustomers(state, plan)),
    aerial: plan.aerial,
    underground: plan.underground,
    lit: plan.lit,
    steps: stepsOf(state, plan),
    needs: {
      aerialFt: feetOf(state, plan.aerial),
      undergroundFt: feetOf(state, plan.underground),
      poles: plan.aerial.reduce((n, id) => n + Math.max(1, Math.round((state.city.segments[id]?.lengthFt ?? 0) / POLE_SPACING_FT)), 0),
      days: Math.max(kind === 'cabinet' ? cabinet.permitDays + cabinet.constructDays : 0, ...days),
    },
    commands: plan.commands,
    cashAfter: finance.cash - plan.cost,
    problems,
    ok: problems.length === 0,
  };
}

/**
 * Up to `count` separate places to build, the cheapest per home first; those
 * the cash covers before those it does not. A place too dear as a whole is
 * offered as the part the cash covers when that is still a fair deal.
 */
export function buildIdeas(state: GameState, count = 4): Idea[] {
  if (state.gameOver) return [];
  const cash = Math.max(0, state.finance.cash);
  const found: Idea[] = [];
  for (const node of rankedCorners(state, cash).slice(0, LOOK_AT)) {
    const whole = buildOutPlan(state, node);
    const lit = coveragePreview(state, node).segments.filter((s) => s.servedBy === null).map((s) => s.segment);
    const full = ideaFor(state, { ...whole, lit });
    const part = whole.cost > cash ? smallerBuildPlan(state, node, cash, whole) : null;
    const smaller = part ? ideaFor(state, part) : null;
    // A few homes for the price of a cabinet is no idea.
    const pick = smaller && smaller.band !== 'red' ? smaller : full;
    if (pick) found.push(pick);
  }
  for (const { node } of state.network.cabinets) {
    const plan = streetsPlan(state, node, cash) ?? streetsPlan(state, node, Number.POSITIVE_INFINITY);
    const idea = plan && ideaFor(state, plan);
    if (idea) found.push(idea);
  }
  found.sort((a, b) => Number(b.ok) - Number(a.ok) || a.cpp - b.cpp || a.node - b.node);
  const chosen: Idea[] = [];
  for (const idea of found) {
    const mine = new Set(idea.lit);
    const same = chosen.some((c) => c.lit.filter((id) => mine.has(id)).length > SAME_SHARE * Math.min(c.lit.length, mine.size));
    if (!same) chosen.push(idea);
    if (chosen.length >= count) break;
  }
  return chosen;
}
