// How reliable the network is, street by street and area by area, and what
// burying overhead cable would do about it: what the Construction window
// shows and Gus suggests.
//
// Two sources, never mixed up: what happened (Weather.repairs, the closed
// months' days without service) and what to expect in a year from now on
// (weather.stormRisk, exact for the storms the game plays). A street's worth
// counts everyone fed through it (network.customersBehind), not only the
// homes on it: the one cable to a whole neighborhood matters more than any
// street inside it. One storm often breaks several cables in a row to the same
// homes, who are then out once, not once per cable: STORMS_TRIED make-believe
// storms (weather.stormTrial) say how much the breaks overlap.
//
// Working it out runs the coverage rule once per live street, so it comes in
// steps (reliabilitySteps) that a window can spread over frames, and is kept
// until the cable, the cabinets or the month changes. Pure.

import { CONVERT_PAYBACK_YEARS } from './balance';
import { customersBehind, getService, orderFees, spanCharges } from './network';
import { Rng } from './rng';
import { subscriberUnits } from './sales';
import type { CabinetId, GameState, RepairRecord, SegmentId, SpanId } from './types';
import { STORMS_PER_YEAR, spanYearlyCost, stormTrial } from './weather';
import type { StormTrial } from './weather';

/** Days of the repair record that count as "the last year". */
const YEAR_DAYS = 365;
/** Months of closed reports that count as "the last year". */
const YEAR_MONTHS = 12;
/** Streets worked out between two steps. */
const STREETS_PER_STEP = 6;
/** Make-believe storms for how breaks overlap (about 180 years of them), and how many between two steps. */
const STORMS_TRIED = 1_200;
const STORMS_PER_STEP = 60;
const YEARS_TRIED = STORMS_TRIED / STORMS_PER_YEAR;

/** One live street's cable: how it holds up, and what burying it would change. */
export interface StreetRisk {
  span: SpanId;
  segment: SegmentId;
  overhead: boolean;
  /** The area most of its customers live in, else the one it serves, else null (a line to the CO that feeds nobody yet). */
  area: CabinetId | null;
  /** Customers who lose service when it breaks, and on which streets. */
  feeds: number;
  behind: ReadonlyMap<SegmentId, number>;
  /** Expected breaks a year, repair dollars a year, and customer-days without service a year (its part, when a storm breaks more cables to the same homes). */
  breaks: number;
  repairs: number;
  customerDays: number;
  /** Burying it: construction and rock (an order's fees come on top, once), or 0 when it is underground. */
  cost: number;
  /** What that saves a year: pole rent, repairs and lost customers, underground breaks taken off. */
  saves: number;
  /** Repair dollars (part of `saves`) it avoids a year. */
  savesRepairs: number;
  /** Customer-days without service a year it would still have underground: a digger, now and then. */
  daysBuried: number;
  /** cost / saves; null when it saves nothing or is underground already. */
  years: number | null;
}

export interface Reliability {
  /** Every live street, in network order. */
  streets: StreetRisk[];
  bySegment: ReadonlyMap<SegmentId, StreetRisk>;
  /** The area each lit street belongs to. */
  areaOf: ReadonlyMap<SegmentId, CabinetId>;
  storms: readonly StormTrial[];
}

const cache = new WeakMap<GameState, { key: string; value: Reliability }>();

/** What Reliability depends on: the live plant, the cabinets, and the month (customers and prices move slowly). */
function keyOf(state: GameState): string {
  const { spans, cabinets } = state.network;
  let live = '';
  for (const s of spans) if (s.stage === 'live') live += `${s.id}${s.method === 'aerial' ? 'a' : 'u'}`;
  return `${state.town}|${Math.floor(state.day / 30)}|${cabinets.filter((c) => c.stage === 'live').map((c) => `${c.id}.${c.splitters}`).join()}|${live}`;
}

/** The last answer, if it still holds. */
export function knownReliability(state: GameState): Reliability | null {
  const known = cache.get(state);
  return known && known.key === keyOf(state) ? known.value : null;
}

/** Work out the reliability of every live street a few at a time (each `yield` is a good place to let the map draw). */
export function* reliabilitySteps(state: GameState): Generator<undefined, Reliability> {
  const known = knownReliability(state);
  if (known) return known;
  const key = keyOf(state);
  const service = getService(state);
  const streets: StreetRisk[] = [];
  const bySegment = new Map<SegmentId, StreetRisk>();
  const areaOf = new Map(service.servingCabinet);
  /** What each street's outages cost in customers, before overlaps. */
  const lost = new Map<SegmentId, number>();
  let n = 0;
  for (const span of [...state.network.spans]) {
    const segment = state.city.segments[span.segment];
    if (span.stage !== 'live' || !segment) continue;
    const behind = customersBehind(state, segment.id);
    let feeds = 0;
    for (const units of behind.values()) feeds += units;
    const overhead = span.method === 'aerial';
    const now = spanYearlyCost(state, segment, span.method, feeds);
    const under = overhead ? spanYearlyCost(state, segment, 'underground', feeds) : now;
    const cost = overhead ? spanCharges(segment, 'underground').total : 0;
    const saves = now.rent + now.repairs + now.customers - (under.rent + under.repairs + under.customers);
    const risk: StreetRisk = {
      span: span.id,
      segment: segment.id,
      overhead,
      area: mostlyIn(behind, areaOf) ?? areaOf.get(segment.id) ?? null,
      feeds,
      behind,
      breaks: now.breaks,
      repairs: now.repairs,
      customerDays: now.daysOut * feeds,
      cost,
      saves,
      savesRepairs: now.repairs - under.repairs,
      daysBuried: under.daysOut * feeds,
      years: overhead && saves > 0 ? cost / saves : null,
    };
    streets.push(risk);
    bySegment.set(segment.id, risk);
    lost.set(segment.id, now.customers);
    if (++n % STREETS_PER_STEP === 0) yield;
  }
  const overhead = streets.filter((s) => s.overhead && s.feeds > 0).map((s) => s.segment);
  const rng = new Rng(state.seed);
  const storms: StormTrial[] = [];
  for (let i = 1; i <= STORMS_TRIED && overhead.length > 0; i++) {
    const storm = stormTrial(state.city, overhead, rng);
    if (storm.length > 0) storms.push(storm);
    if (i % STORMS_PER_STEP === 0) yield;
  }
  const value: Reliability = { streets, bySegment, areaOf, storms };
  for (const [segment, share] of overlaps(value)) {
    const s = bySegment.get(segment);
    if (!s) continue;
    s.customerDays *= share;
    s.saves -= (1 - share) * (lost.get(segment) ?? 0);
    s.years = s.saves > 0 ? s.cost / s.saves : null;
  }
  cache.set(state, { key, value });
  return value;
}

/** The area with the most of these customers. */
function mostlyIn(behind: ReadonlyMap<SegmentId, number>, areaOf: ReadonlyMap<SegmentId, CabinetId>): CabinetId | null {
  const units = new Map<CabinetId, number>();
  let most: CabinetId | null = null;
  for (const [street, n] of behind) {
    const area = areaOf.get(street);
    if (area === undefined) continue;
    units.set(area, (units.get(area) ?? 0) + n);
    if (most === null || (units.get(area) ?? 0) > (units.get(most) ?? 0)) most = area;
  }
  return most;
}

/** The streets one storm leaves without service: until the last cable to them is mended, and all their cables' days added up. */
function darkIn(risk: Pick<Reliability, 'bySegment'>, storm: StormTrial, skip?: ReadonlySet<SegmentId>): Map<SegmentId, { units: number; days: number; added: number }> {
  const dark = new Map<SegmentId, { units: number; days: number; added: number }>();
  for (const { segment, days } of storm) {
    if (skip?.has(segment)) continue;
    for (const [street, units] of risk.bySegment.get(segment)?.behind ?? []) {
      const d = dark.get(street);
      if (!d) dark.set(street, { units, days, added: days });
      else {
        d.days = Math.max(d.days, days);
        d.added += days;
      }
    }
  }
  return dark;
}

/** Per overhead street, the part of its customer-days that is its own once cables broken by the same storm share theirs. */
function overlaps(risk: Reliability): Map<SegmentId, number> {
  const sums = new Map<SegmentId, { own: number; all: number }>();
  for (const storm of risk.storms) {
    const dark = darkIn(risk, storm);
    for (const { segment, days } of storm) {
      const sum = sums.get(segment) ?? { own: 0, all: 0 };
      for (const [street, units] of risk.bySegment.get(segment)?.behind ?? []) {
        const d = dark.get(street);
        if (!d) continue;
        sum.all += units * days;
        sum.own += (units * days * d.days) / d.added;
      }
      sums.set(segment, sum);
    }
  }
  return new Map([...sums].filter(([, { all }]) => all > 0).map(([segment, { own, all }]) => [segment, own / all]));
}

/** Customer-days without service a year that burying `streets` avoids, in one area or everywhere: the same storms with and without them, less what a digger still cuts. */
export function daysSaved(risk: Reliability, streets: readonly StreetRisk[], area?: CabinetId): number {
  const skip = new Set(streets.map((s) => s.segment));
  const here = (street: SegmentId) => area === undefined || risk.areaOf.get(street) === area;
  let saved = 0;
  for (const storm of risk.storms) {
    if (!storm.some((hit) => skip.has(hit.segment))) continue;
    const after = darkIn(risk, storm, skip);
    for (const [street, { units, days }] of darkIn(risk, storm)) if (here(street)) saved += units * (days - (after.get(street)?.days ?? 0));
  }
  let dug = 0;
  for (const s of streets) dug += s.daysBuried * shareIn(risk, s, area);
  return Math.max(0, saved / YEARS_TRIED - dug);
}

/** The share of the customers behind a street who live in `area`. */
function shareIn(risk: Reliability, s: StreetRisk, area: CabinetId | undefined): number {
  if (area === undefined) return 1;
  let units = 0;
  for (const [street, n] of s.behind) if (risk.areaOf.get(street) === area) units += n;
  return s.feeds > 0 ? units / s.feeds : 0;
}

/** reliabilitySteps in one go. */
export function reliabilityOf(state: GameState): Reliability {
  const steps = reliabilitySteps(state);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

// ---------------------------------------------------------------------------
// What to bury
// ---------------------------------------------------------------------------

export interface BuryPlan {
  /** The streets to bury, best payback first. */
  streets: StreetRisk[];
  /** The whole order: every street plus one set of fees. */
  cost: number;
  /** What it saves a year, and the part of that which is repairs. */
  saves: number;
  savesRepairs: number;
  /** Breaks a year on these streets today. */
  breaks: number;
  /** Years until it has paid for itself, fees included. */
  years: number;
  /** Streets that would pay back too but do not fit the budget. */
  more: number;
}

/**
 * Overhead streets that pay back within CONVERT_PAYBACK_YEARS and are not
 * being buried yet, best first; in one area, or everywhere. `risk` may be a
 * few days old: a street buried since is left out.
 */
export function worthBurying(state: GameState, risk: Reliability, area?: CabinetId): StreetRisk[] {
  const free = new Set<SpanId>();
  for (const s of state.network.spans) if (s.stage === 'live' && s.method === 'aerial' && s.conversion === null) free.add(s.id);
  return risk.streets
    .filter((s) => s.years !== null && free.has(s.span) && s.years <= CONVERT_PAYBACK_YEARS && (area === undefined || s.area === area || shareIn(risk, s, area) > 0))
    .sort((a, b) => (a.years as number) - (b.years as number) || b.saves - a.saves || a.span - b.span);
}

/**
 * The best streets to bury for up to `budget` dollars, as one order: the
 * quickest to pay back first, skipping one that no longer fits for a smaller
 * one that does. Null when nothing is worth it, nothing fits, or what fits
 * does not carry the order's fees within CONVERT_PAYBACK_YEARS.
 */
export function buryPlan(state: GameState, risk: Reliability, budget: number, area?: CabinetId): BuryPlan | null {
  const fees = orderFees('underground');
  const worth = worthBurying(state, risk, area);
  const streets: StreetRisk[] = [];
  let cost = fees;
  for (const s of worth) {
    if (cost + s.cost > budget) continue;
    streets.push(s);
    cost += s.cost;
  }
  if (streets.length === 0) return null;
  const sum = (of: (s: StreetRisk) => number) => streets.reduce((total, s) => total + of(s), 0);
  const saves = sum((s) => s.saves);
  const years = cost / saves;
  if (years > CONVERT_PAYBACK_YEARS) return null;
  return { streets, cost, saves, savesRepairs: sum((s) => s.savesRepairs), breaks: sum((s) => s.breaks), years, more: worth.length - streets.length };
}

// ---------------------------------------------------------------------------
// Areas, and the town
// ---------------------------------------------------------------------------

/** What happened over the last year, and what to expect over the next. */
export interface ReliabilityFigures {
  customers: number;
  /** Repairs over the last YEAR_DAYS: how many, and what they cost. */
  fixes: number;
  repairs: number;
  /** Days without service per customer over the last closed year; null while no closed month says. */
  daysOut: number | null;
  /** Expected a year: repair dollars, breaks, and days without service per customer (null without customers). */
  expectedRepairs: number;
  expectedBreaks: number;
  expectedDaysOut: number | null;
  /** Live streets, and how many of them hang on poles. */
  streets: number;
  overhead: number;
}

export interface AreaReliability extends ReliabilityFigures {
  cabinet: CabinetId;
}

const lastYear = (state: GameState): RepairRecord[] => state.weather.repairs.filter((r) => state.day - r.day < YEAR_DAYS);

/** The whole town. */
export function townReliability(state: GameState, risk: Reliability): ReliabilityFigures {
  const customers = subscriberUnits(state);
  const repairs = lastYear(state);
  return {
    customers,
    fixes: repairs.length,
    repairs: repairs.reduce((sum, r) => sum + r.cost, 0),
    daysOut: daysOutPast(state, null),
    ...expected(risk.streets, customers),
  };
}

/** Every area with a cabinet that lights streets, the one that will cost the most in repairs first. */
export function areaReliability(state: GameState, risk: Reliability): AreaReliability[] {
  const service = getService(state);
  const customers = new Map<CabinetId, number>();
  for (const account of state.sales.accounts) {
    const street = state.city.parcels[account.parcel]?.segment;
    const area = (street === undefined ? undefined : service.servingCabinet.get(street)) ?? account.cabinet;
    const units = Object.values(account.tierUnits).reduce((a, b) => a + b, 0);
    customers.set(area, (customers.get(area) ?? 0) + units);
  }
  const repairs = lastYear(state);
  const rows: AreaReliability[] = [];
  for (const [cabinet, coverage] of service.cabinetCoverage) {
    if (coverage.segments.length === 0) continue;
    const mine = risk.streets.filter((s) => s.area === cabinet);
    const fixed = repairs.filter((r) => (risk.bySegment.get(r.segment)?.area ?? service.servingCabinet.get(r.segment)) === cabinet);
    const units = customers.get(cabinet) ?? 0;
    // Days out count every street this area hangs on, wherever it is.
    const days = risk.streets.reduce((sum, s) => sum + s.customerDays * shareIn(risk, s, cabinet), 0);
    rows.push({
      cabinet,
      customers: units,
      fixes: fixed.length,
      repairs: fixed.reduce((sum, r) => sum + r.cost, 0),
      daysOut: daysOutPast(state, cabinet),
      ...expected(mine, units),
      expectedDaysOut: units > 0 ? days / units : null,
    });
  }
  return rows.sort((a, b) => b.expectedRepairs - a.expectedRepairs || a.cabinet - b.cabinet);
}

function expected(streets: readonly StreetRisk[], customers: number): Pick<ReliabilityFigures, 'expectedRepairs' | 'expectedBreaks' | 'expectedDaysOut' | 'streets' | 'overhead'> {
  let repairs = 0;
  let breaks = 0;
  let days = 0;
  let overhead = 0;
  for (const s of streets) {
    repairs += s.repairs;
    breaks += s.breaks;
    days += s.customerDays;
    if (s.overhead) overhead++;
  }
  return { expectedRepairs: repairs, expectedBreaks: breaks, expectedDaysOut: customers > 0 ? days / customers : null, streets: streets.length, overhead };
}

/**
 * Days without service per customer over the last twelve closed months, in one
 * area or (null) the whole town. A month whose report says there were outages
 * but not where (from before that was kept) makes an area's figure unknown.
 */
function daysOutPast(state: GameState, cabinet: CabinetId | null): number | null {
  const reports = state.finance.reports.slice(-YEAR_MONTHS);
  let days = 0;
  let customers = 0;
  let months = 0;
  for (const report of reports) {
    const { ops, stats, customers: seen } = report;
    if (!ops || !stats) continue;
    if (cabinet === null) {
      // Several towns share a report: only the whole company's days are in it.
      if (state.towns.length > 0) return null;
      if (stats.subscribers === 0) continue;
      days += ops.outageUnitDays;
      customers += stats.subscribers;
    } else {
      const area = seen?.areas.find((a) => a.cabinet === cabinet);
      if (!seen || !area || area.units === 0) continue;
      if (area.out === undefined && ops.outageUnitDays > 0 && !seen.areas.some((a) => a.out !== undefined)) return null;
      days += area.out ?? 0;
      customers += area.units;
    }
    months++;
  }
  if (months === 0) return null;
  // The average customer count over those months, and the days they lost in them.
  return days / (customers / months);
}
