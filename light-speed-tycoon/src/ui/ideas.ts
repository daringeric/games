// Juno's ideas: where to build next, cheapest per home first. Each idea is a
// whole build that ends in lit homes: a new cabinet with the cable that joins
// it to the CO and the streets around it, or more streets around a cabinet
// that is already there. It names the streets to go down, overhead or
// underground, and what it takes. An idea is as big as the budget it is made
// for. The core always comes first (a line card if the CO is out of ports, the
// cabinet, and the cable that joins it to the CO), then the streets with the
// most homes for the money; with more, further areas join the same plan, each
// priced with the ones before it already ordered. Every area has its share of
// homes built, now and after the plan. Pure: the sim prices and builds
// everything.

import { buildTrough, rankedCorners, planCustomers } from '../sim/advisor';
import { applyCommand } from '../sim/game';
import { CABINET_REACH_FT, CABINET_START_SPLITTERS, CPP_TARGET, OLT_CARD_COST, OLT_MAX_CARDS, POLE_SPACING_FT } from '../sim/balance';
import { coveragePreview, buildOutPlan } from '../sim/coverage';
import { cppBand } from '../sim/metrics';
import { getService, orderFees, plannedService, ponPortsUsed, quoteCabinet, quoteCable, spanCharges } from '../sim/network';
import type { SmallerBuildPlan } from '../sim/coverage';
import type { CableMethod, City, Command, CppBand, GameState, NodeId, SegmentId, StreetSegment } from '../sim/types';
import { exposureBand, preferredMethod, segmentExposure } from '../sim/weather';
import { parcelsServedBy, segmentsAtNode, segmentsWithin } from '../sim/streets';
import type { Flag } from './glance';
import { formatMoney } from './format';

/** Corners priced for the list: the ranking already puts the likeliest first. */
const LOOK_AT = 24;
/** ... and for each area added to a plan that has money left. */
const LOOK_AT_MORE = 12;
/** The most areas one plan joins. */
const MAX_AREAS = 6;
/** Halvings between the budget and the cash to find the smallest good build when none fits the budget. */
const OVER_STEPS = 7;
/** A plan that leaves more than this share of its budget has run out of good places. */
const SPARE_SHARE = 0.25;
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
  /** Part of the way from the CO to a new cabinet: built before any other street. */
  core: boolean;
  segments: SegmentId[];
}

/** How far along an area is, in homes: the streets in a cabinet's reach that no other cabinet serves. */
export interface AreaProgress {
  homes: number;
  /** On lit streets. */
  lit: number;
  /** Lit once everything ordered is built (lit included). */
  ordered: number;
}

/** One area of a plan. */
export interface IdeaArea {
  node: NodeId;
  /** No cabinet stands there yet. */
  fresh: boolean;
  /** Of its cost: a line card, the cabinet and its cable to the CO; and the streets. */
  core: number;
  streets: number;
  now: AreaProgress;
  /** `now` with the plan ordered. */
  after: AreaProgress;
}

/** An area with a cabinet (standing or ordered), and what every home still missing there would cost. */
export interface TrackedArea {
  node: NodeId;
  now: AreaProgress;
  /** Null when there is nothing left to build. */
  finish: { cost: number; homes: number } | null;
}

export interface Idea {
  /** A new cabinet and its cable, or more streets off one that stands there. */
  kind: 'cabinet' | 'streets';
  /** Where it starts: the first area's cabinet. */
  node: NodeId;
  /** The areas it builds, in order, and the corners that get a new cabinet. */
  areas: IdeaArea[];
  cabinets: NodeId[];
  /** Dollars per home passed, and its band. */
  cpp: number;
  band: CppBand;
  cost: number;
  /** Of the cost: what has to be there before any street pays (IdeaArea.core of every area). */
  core: number;
  /** Line cards for the CO it buys. */
  cards: number;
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
  /** Dollars over the budget: the smallest good build when nothing fits it. */
  over: number;
  /** Why much of the budget is left: no other place nearby is worth it, or the CO holds no more line cards. */
  spare: 'places' | 'ports' | null;
}

function feetOf(state: GameState, ids: readonly SegmentId[]): number {
  return ids.reduce((ft, id) => ft + (state.city.segments[id]?.lengthFt ?? 0), 0);
}

function stepsOf(state: GameState, plan: SmallerBuildPlan): IdeaStep[] {
  const aerial = new Set(plan.aerial);
  const collect = (ids: readonly SegmentId[], core: boolean) => {
    const steps = new Map<string, IdeaStep>();
    for (const id of ids) {
      const segment = state.city.segments[id] as StreetSegment;
      const method: CableMethod = aerial.has(id) ? 'aerial' : 'underground';
      const key = `${segment.name}|${method}`;
      const step = steps.get(key) ?? { street: segment.name, method, feet: 0, rock: false, storms: false, core, segments: [] };
      step.feet += segment.lengthFt;
      step.segments.push(id);
      step.rock ||= method === 'underground' && segment.rock;
      step.storms ||= method === 'aerial' && exposureBand(segmentExposure(state.city, id)) === 'exposed';
      steps.set(key, step);
    }
    return [...steps.values()];
  };
  return [...collect(plan.feeder, true), ...collect(plan.reach, false).sort((a, b) => b.feet - a.feet || a.street.localeCompare(b.street))];
}

/** How much of the area around `node` is built: of the homes in reach that no other cabinet serves. */
export function areaProgress(state: GameState, node: NodeId): AreaProgress {
  const here = state.network.cabinets.find((c) => c.node === node)?.id;
  const today = getService(state).servingCabinet;
  const planned = plannedService(state).servingCabinet;
  const area: AreaProgress = { homes: 0, lit: 0, ordered: 0 };
  for (const { segment, servedBy } of coveragePreview(state, node).segments) {
    if (servedBy !== null) continue;
    const homes = unitsOn(state, segment);
    area.homes += homes;
    if (here === undefined) continue;
    if (today.get(segment) === here) area.lit += homes;
    if (planned.get(segment) === here) area.ordered += homes;
  }
  return area;
}

/** Every area being built or built, the least finished first; what is complete comes last. */
export function trackAreas(state: GameState): TrackedArea[] {
  return state.network.cabinets
    .map(({ node }) => {
      const now = areaProgress(state, node);
      const rest = now.ordered < now.homes ? planAt(state, node, Number.POSITIVE_INFINITY, true) : null;
      return { node, now, finish: rest && { cost: rest.cost, homes: rest.passings } };
    })
    .sort((a, b) => Number(a.finish === null) - Number(b.finish === null) || a.now.ordered / Math.max(1, a.now.homes) - b.now.ordered / Math.max(1, b.now.homes) || a.node - b.node);
}

/** Whole percent, and 100 only when nothing is missing. */
export function percentOf(part: number, whole: number): number {
  if (whole <= 0 || part >= whole) return 100;
  return part <= 0 ? 0 : Math.max(1, Math.min(99, Math.round((part / whole) * 100)));
}

export function unitsOn(state: GameState, segment: SegmentId): number {
  let units = 0;
  for (const id of parcelsServedBy(state.city, segment)) {
    const parcel = state.city.parcels[id];
    if (parcel && parcel.appearsDay <= state.day) units += parcel.units;
  }
  return units;
}

/** Homes on a street and the way to build it, worked out once a day per town (streets no one has built yet). */
interface Block {
  units: number;
  method: CableMethod;
  price: number;
}
const blocks = new WeakMap<City, { day: number; of: Map<SegmentId, Block> }>();

function blockOf(state: GameState, id: SegmentId): Block {
  let known = blocks.get(state.city);
  if (!known || known.day !== state.day) blocks.set(state.city, (known = { day: state.day, of: new Map() }));
  let block = known.of.get(id);
  if (!block) {
    const segment = state.city.segments[id] as StreetSegment;
    const method = preferredMethod(state, segment);
    known.of.set(id, (block = { units: unitsOn(state, id), method, price: spanCharges(segment, method).total }));
  }
  return block;
}

/** Corners nearer to `node` than a cabinet reaches, along the streets `allowed`, each with the street it is reached by. */
function cornersInReach(city: City, node: NodeId, allowed: (id: SegmentId) => boolean): Map<NodeId, SegmentId | null> {
  const far = new Map<NodeId, number>([[node, 0]]);
  const by = new Map<NodeId, SegmentId | null>([[node, null]]);
  const settled = new Map<NodeId, SegmentId | null>();
  for (;;) {
    let at: NodeId | null = null;
    for (const [n, d] of far) if (!settled.has(n) && (at === null || d < far.get(at)!)) at = n;
    if (at === null) return settled;
    settled.set(at, by.get(at) ?? null);
    for (const id of segmentsAtNode(city, at)) {
      const s = city.segments[id];
      if (!s || !allowed(id)) continue;
      const next = s.a === at ? s.b : s.a;
      const d = far.get(at)! + s.lengthFt;
      if (d < CABINET_REACH_FT && d < (far.get(next) ?? Number.POSITIVE_INFINITY)) {
        far.set(next, d);
        by.set(next, id);
      }
    }
  }
}

/**
 * The area around `node` as far as `budget` builds it. First the core of a new
 * cabinet: itself and its cable to the CO. Then street after street from the
 * cable already there, the one with the cheapest homes next (with any street
 * without homes on the way to it), while each is within the cost target
 * (unless `anyPrice`). With `only`, just those streets. Null when the core does not fit, or no street does.
 */
function planAt(state: GameState, node: NodeId, budget: number, anyPrice = false, only?: ReadonlySet<SegmentId>): SmallerBuildPlan | null {
  const { city, network } = state;
  const cabled = new Set<SegmentId>(network.spans.map((s) => s.segment));
  const served = plannedService(state).servingCabinet;
  const stands = network.cabinets.some((c) => c.node === node);
  const feeder = stands ? [] : buildOutPlan(state, node).feeder;
  const used = new Set<CableMethod>();
  let cost = stands ? 0 : quoteCabinet(state, node).cost;
  for (const id of feeder) {
    const { method, price } = blockOf(state, id);
    cost += price + (used.has(method) ? 0 : orderFees(method));
    used.add(method);
  }
  if (cost > budget) return null;
  const laid = new Set<SegmentId>([...cabled, ...feeder]);
  const picked: SegmentId[] = [];
  // The shortest way from the cabinet to every corner it reaches.
  const ways = cornersInReach(city, node, () => true);
  const wayTo = (corner: NodeId): SegmentId[] => {
    const way: SegmentId[] = [];
    for (let at = corner, id = ways.get(at) ?? null; id !== null; id = ways.get(at) ?? null) {
      way.push(id);
      const s = city.segments[id] as StreetSegment;
      at = s.a === at ? s.b : s.a;
    }
    return way;
  };
  const wanted = segmentsWithin(city, node, CABINET_REACH_FT)
    .filter(({ segment }) => !laid.has(segment) && !served.has(segment) && (!only || only.has(segment)) && blockOf(state, segment).units > 0)
    .map(({ segment }) => {
      const { a, b } = city.segments[segment] as StreetSegment;
      return { id: segment, a, b, ways: [a, b].filter((n) => ways.has(n)).map(wayTo).filter((way) => !way.includes(segment)) };
    });
  for (;;) {
    const joined = cornersInReach(city, node, (id) => laid.has(id));
    let best: { ids: SegmentId[]; price: number; each: number } | null = null;
    for (const street of wanted) {
      if (laid.has(street.id)) continue;
      const touches = joined.has(street.a) || joined.has(street.b);
      for (const way of touches ? [[]] : street.ways) {
        const ids = [...way.filter((id) => !laid.has(id)), street.id];
        const methods = new Set<CableMethod>();
        let price = 0;
        let units = 0;
        for (const id of ids) {
          const block = blockOf(state, id);
          price += block.price;
          if (!served.has(id)) units += block.units;
          if (!used.has(block.method)) methods.add(block.method);
        }
        for (const method of methods) price += orderFees(method);
        const each = price / units;
        if ((anyPrice || each <= CPP_TARGET) && cost + price <= budget && (!best || each < best.each)) best = { ids, price, each };
      }
    }
    if (!best) break;
    for (const id of best.ids) {
      laid.add(id);
      picked.push(id);
      used.add(blockOf(state, id).method);
    }
    cost += best.price;
  }
  const lit = segmentsWithin(city, node, CABINET_REACH_FT, (s) => laid.has(s.id))
    .map((s) => s.segment)
    .filter((id) => laid.has(id) && !served.has(id));
  const passings = lit.reduce((n, id) => n + blockOf(state, id).units, 0);
  if (passings === 0) return null;
  const by = (method: CableMethod) => [...feeder, ...picked].filter((id) => blockOf(state, id).method === method).sort((a, b) => a - b);
  const plan: SmallerBuildPlan = { node, feeder, reach: picked, aerial: by('aerial'), underground: by('underground'), commands: [], cost: 0, passings, cpp: null, lit };
  if (!stands) {
    plan.commands.push({ type: 'placeCabinet', node });
    plan.cost += quoteCabinet(state, node).cost;
  }
  for (const method of ['aerial', 'underground'] as const) {
    if (plan[method].length === 0) continue;
    plan.commands.push({ type: 'layCable', segments: [...plan[method]], method });
    plan.cost += quoteCable(state, plan[method], method).cost;
  }
  plan.cpp = plan.cost / passings;
  return plan;
}

/** A new cabinet needs a line card at the CO first. */
const wantsCard = (state: GameState) => ponPortsUsed(state) + CABINET_START_SPLITTERS > state.network.olt.ponPorts;

function ideaFor(state: GameState, plan: SmallerBuildPlan): Idea | null {
  if (plan.cpp === null || plan.passings <= 0) return null;
  const { network, finance, city } = state;
  const kind = plan.commands.some((c) => c.type === 'placeCabinet') ? 'cabinet' : 'streets';
  const cabinet = quoteCabinet(state, plan.node);
  const problems: Flag[] = [];
  const full = kind === 'cabinet' && wantsCard(state) && network.olt.cards >= OLT_MAX_CARDS;
  const cards = kind === 'cabinet' && wantsCard(state) && !full ? 1 : 0;
  const cost = plan.cost + cards * OLT_CARD_COST;
  let core = 0;
  if (kind === 'cabinet') {
    // The way out from the CO, at the price it has in the whole order.
    const methodOf = (id: SegmentId): CableMethod => (plan.aerial.includes(id) ? 'aerial' : 'underground');
    const methods = new Set(plan.feeder.map(methodOf));
    core = cards * OLT_CARD_COST + cabinet.cost;
    for (const id of plan.feeder) core += spanCharges(city.segments[id] as StreetSegment, methodOf(id)).total;
    for (const method of methods) core += orderFees(method);
  }
  if (finance.cash < cost) problems.push({ pic: 'cash', text: `${formatMoney(cost - finance.cash)} short`, tone: 'bad' });
  if (full) problems.push({ pic: 'dots', text: 'CO is full', tone: 'bad', detail: `Every port at the CO is in use, and it holds no more line cards` });
  const now = areaProgress(state, plan.node);
  const ordered = now.ordered + plan.passings;
  const days = (['aerial', 'underground'] as const).map((method) => {
    if (plan[method].length === 0) return 0;
    const q = quoteCable(state, plan[method], method);
    return q.permitDaysMax + q.constructDays;
  });
  return {
    kind,
    node: plan.node,
    areas: [{ node: plan.node, fresh: kind === 'cabinet', core, streets: cost - core, now, after: { ...now, homes: Math.max(now.homes, ordered), ordered } }],
    cabinets: kind === 'cabinet' ? [plan.node] : [],
    cpp: cost / plan.passings,
    band: cppBand(cost / plan.passings),
    cost,
    core,
    cards,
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
    commands: [...Array.from({ length: cards }, (): Command => ({ type: 'addOltCard' })), ...plan.commands],
    cashAfter: finance.cash - cost,
    problems,
    ok: problems.length === 0,
    over: 0,
    spare: null,
  };
}

/** The good builds of at most `budget`, one per place: the whole area, or its best streets. */
function goodBuilds(state: GameState, budget: number, lookAt: number): Idea[] {
  const found: Idea[] = [];
  const add = (plan: SmallerBuildPlan | null) => {
    const idea = plan && ideaFor(state, plan);
    // A few homes for the price of a cabinet is no idea.
    if (idea && idea.band !== 'red') found.push(idea);
  };
  const forCabinet = budget - (wantsCard(state) && state.network.olt.cards < OLT_MAX_CARDS ? OLT_CARD_COST : 0);
  for (const node of rankedCorners(state, forCabinet).slice(0, lookAt)) add(planAt(state, node, forCabinet));
  for (const { node } of state.network.cabinets) add(planAt(state, node, budget));
  return found.sort(byValue);
}

/** The same for one place the player picked: as much of it as `budget` builds, the best streets first, whatever the last ones cost. */
function buildAt(state: GameState, node: NodeId, budget: number): Idea[] {
  const stands = state.network.cabinets.some((c) => c.node === node);
  const plan = planAt(state, node, budget - (!stands && wantsCard(state) ? OLT_CARD_COST : 0), true);
  const idea = plan && ideaFor(state, plan);
  return idea ? [idea] : [];
}

/** One part of a plan for an area (newHomes.ts): the streets `only` around `node` whatever they cost, or else the good ones there. */
export function areaIdea(state: GameState, node: NodeId, budget: number, only?: ReadonlySet<SegmentId>): Idea | null {
  const plan = planAt(state, node, budget, only !== undefined, only);
  return plan && ideaFor(state, plan);
}

/** What can be ordered first, then the cheapest per home. */
const byValue = (a: Idea, b: Idea) => Number(b.ok) - Number(a.ok) || a.cpp - b.cpp || a.node - b.node;

/** Several areas as one plan, in the order they are ordered. */
function joined(state: GameState, parts: readonly Idea[]): Idea {
  const [first] = parts as [Idea];
  if (parts.length === 1) return first;
  const steps = new Map<string, IdeaStep>();
  for (const step of parts.flatMap((p) => p.steps)) {
    const key = `${step.street}|${step.method}|${step.core}`;
    const had = steps.get(key);
    if (had) steps.set(key, { ...had, feet: had.feet + step.feet, rock: had.rock || step.rock, storms: had.storms || step.storms, segments: [...had.segments, ...step.segments] });
    else steps.set(key, step);
  }
  const areas = new Map<NodeId, IdeaArea>();
  for (const area of parts.flatMap((p) => p.areas)) {
    const had = areas.get(area.node);
    areas.set(area.node, had ? { ...had, core: had.core + area.core, streets: had.streets + area.streets, after: area.after } : area);
  }
  const sum = (of: (p: Idea) => number) => parts.reduce((n, p) => n + of(p), 0);
  const cost = sum((p) => p.cost);
  const homes = sum((p) => p.homes);
  return {
    ...first,
    kind: parts.some((p) => p.kind === 'cabinet') ? 'cabinet' : 'streets',
    areas: [...areas.values()],
    cabinets: parts.flatMap((p) => p.cabinets),
    cpp: cost / homes,
    band: cppBand(cost / homes),
    cost,
    core: sum((p) => p.core),
    cards: sum((p) => p.cards),
    homes,
    customers: sum((p) => p.customers),
    aerial: parts.flatMap((p) => p.aerial),
    underground: parts.flatMap((p) => p.underground),
    lit: parts.flatMap((p) => p.lit),
    steps: [...steps.values()].sort((a, b) => Number(b.core) - Number(a.core)),
    needs: { aerialFt: sum((p) => p.needs.aerialFt), undergroundFt: sum((p) => p.needs.undergroundFt), poles: sum((p) => p.needs.poles), days: Math.max(...parts.map((p) => p.needs.days)) },
    commands: parts.flatMap((p) => p.commands),
    cashAfter: state.finance.cash - cost,
  };
}

/** Add the next best area again and again while the budget has room for a good one. */
function grown(state: GameState, first: Idea, budget: number): Idea {
  if (!first.ok) return first;
  const parts = [first];
  // Each area is priced on a copy where the ones before it are ordered: they share cable, fees and ports.
  const { city, ...rest } = state;
  const after: GameState = { ...structuredClone(rest), city };
  const order = (idea: Idea) => idea.commands.forEach((c) => applyCommand(after, c));
  order(first);
  let left = budget - first.cost;
  let stopped: 'places' | 'ports' = 'places';
  while (parts.length < MAX_AREAS && left > 0) {
    const good = goodBuilds(after, left, LOOK_AT_MORE);
    const next = good.find((i) => i.ok);
    if (!next) {
      if (good.length > 0) stopped = 'ports';
      break;
    }
    parts.push(next);
    order(next);
    left -= next.cost;
  }
  const whole = joined(state, parts);
  // Areas next to each other share streets: say how far each one is now, and with the whole plan ordered.
  const areas = whole.areas.map((a) => ({ ...a, now: areaProgress(state, a.node), after: areaProgress(after, a.node) }));
  return { ...whole, areas, spare: parts.length < MAX_AREAS && left > SPARE_SHARE * budget ? stopped : null };
}

/**
 * What Juno may spend: `share` of the cash, in round figures, so the plan does
 * not change with every bill.
 */
export function ideaBudget(cash: number, share: number): number {
  const step = cash >= 200_000 ? 5_000 : cash >= 50_000 ? 1_000 : 100;
  return Math.max(0, Math.floor((cash * share) / step) * step);
}

export interface IdeaOptions {
  count?: number;
  /** What a plan may cost; all the cash unless given. */
  budget?: number;
  /** Plan for the area around this corner only. */
  at?: NodeId | undefined;
}

/**
 * Up to `count` separate plans for `budget`, the cheapest per home first, each
 * as big as the budget allows. When nothing good fits it: the smallest good
 * builds the cash covers, marked as over budget; and when the cash covers
 * none, the places to save up for.
 */
export function buildIdeas(state: GameState, { count = 4, budget: wanted = Number.POSITIVE_INFINITY, at }: IdeaOptions = {}): Idea[] {
  if (state.gameOver) return [];
  const cash = Math.max(0, state.finance.cash);
  const budget = Math.min(cash, wanted);
  const builds = (most: number) => (at === undefined ? goodBuilds(state, most, LOOK_AT) : buildAt(state, at, most));
  let found = builds(budget);
  let over = false;
  if (budget < cash && !found.some((i) => i.ok)) {
    let [low, high] = [budget, cash];
    let least = builds(cash).filter((i) => i.ok);
    for (let k = 0; k < OVER_STEPS && least.length > 0; k++) {
      const middle = (low + high) / 2;
      const some = builds(middle).filter((i) => i.ok);
      if (some.length > 0) [high, least] = [middle, some];
      else low = middle;
    }
    if (least.length > 0) {
      over = true;
      found = least
        .sort((a, b) => a.cost - b.cost || a.node - b.node)
        .map((i) => ({ ...i, over: i.cost - budget, problems: [{ pic: 'cash', text: `${formatMoney(i.cost - budget)} over budget`, tone: 'warn' } as const] }));
    }
  }
  if (found.length === 0) found = at === undefined ? wholeBuilds(state, cash) : buildAt(state, at, Number.POSITIVE_INFINITY);
  const chosen: Idea[] = [];
  for (const idea of found) {
    const mine = new Set(idea.lit);
    const same = chosen.some((c) => c.lit.filter((id) => mine.has(id)).length > SAME_SHARE * Math.min(c.lit.length, mine.size));
    if (!same) chosen.push(over || at !== undefined ? idea : grown(state, idea, budget));
    if (chosen.length >= count) break;
  }
  return chosen;
}

/** Whole areas whatever they cost, for when no good build is within reach: what to save up for. */
function wholeBuilds(state: GameState, cash: number): Idea[] {
  const found: Idea[] = [];
  for (const node of [...rankedCorners(state, cash).slice(0, LOOK_AT), ...state.network.cabinets.map((c) => c.node)]) {
    const plan = planAt(state, node, Number.POSITIVE_INFINITY);
    const idea = plan && ideaFor(state, plan);
    if (idea) found.push(idea);
  }
  return found.sort(byValue);
}

/** The cash to have left after ordering `idea`: what the company falls short by until its customers pay for it. */
export function cashToKeep(state: GameState, idea: Idea): number {
  return buildTrough(state, { node: idea.node, feeder: [], reach: [], aerial: idea.aerial, underground: idea.underground, commands: idea.commands, cost: idea.cost, passings: idea.homes, cpp: idea.cpp, lit: idea.lit });
}
