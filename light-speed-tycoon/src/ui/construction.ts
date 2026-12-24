// What the Construction window says (constructionPanel.ts), worked out from the
// game: the jobs and repairs going on, what broke over the last year, how each
// neighborhood holds up, and which streets are worth burying. Pure: no DOM.
// The figures are the sim's (reliability.ts, weather.ts).

import { formatDate, dateOf } from '../sim/calendar';
import { fundingHint } from '../sim/debt';
import { outageImpact } from '../sim/network';
import { buryPlan, daysSaved, worthBurying } from '../sim/reliability';
import type { AreaReliability, BuryPlan, Reliability, ReliabilityFigures } from '../sim/reliability';
import type { CabinetId, GameState, Network, OutageCause, SegmentId, SpanId } from '../sim/types';
import type { Mood } from './cast';
import { formatMoney, formatNumber, plural } from './format';
import type { GlanceTone } from './glance';
import { openOrders, partStatus, pickPart } from './jobWatch';
import type { WorkKind, WorkRef } from './jobWatch';
import type { PictureId } from './pictures';
import { cornerLabel } from './tools';

/** "College Ave", "College Ave and Main St", "College Ave and 3 more streets" */
export function placeNames(state: GameState, segments: readonly SegmentId[]): string {
  const names = [...new Set(segments.flatMap((id) => state.city.segments[id]?.name ?? []))];
  const [first = 'a street', second] = names;
  if (names.length <= 1) return first;
  return names.length === 2 ? `${first} and ${second}` : `${first} and ${names.length - 1} more streets`;
}

/** An estimate in round dollars: "$70,000", "$1,300", "$80". */
export function roughMoney(dollars: number): string {
  const step = dollars >= 20_000 ? 1_000 : dollars >= 1_000 ? 100 : 10;
  return formatMoney(Math.round(dollars / step) * step);
}

/** How long until something has paid for itself: "8 months", "1 year", "2.9 years". */
export function payback(years: number): string {
  if (years < 0.95) return plural(Math.max(1, Math.ceil(years * 12)), 'month');
  const tenths = Math.round(years * 10) / 10;
  return tenths === 1 ? '1 year' : `${tenths} years`;
}

/** Days without internet a year, one customer: "none", "8 hours", "1.4 days". */
export function daysOut(days: number): string {
  const hours = Math.round(days * 24);
  if (hours < 1) return 'none';
  if (days < 0.95) return plural(hours, 'hour');
  const tenths = Math.round(days * 10) / 10;
  return tenths === 1 ? '1 day' : `${tenths} days`;
}

// ---------------------------------------------------------------------------
// Happening now
// ---------------------------------------------------------------------------

export interface JobRow {
  key: string;
  pic: PictureId;
  /** What it is, and where. */
  what: string;
  where: string;
  /** How far along: "Permit: 12 days", "3 days left". */
  when: string;
  tone: GlanceTone;
  /** 0..1 done; null while it waits for a permit. */
  done: number | null;
  /** What it means for customers now, or ''. */
  note: string;
  /** Where Show goes: a job to watch, or a street. */
  show: { part: WorkRef } | { segment: SegmentId };
}

const KIND: Record<WorkKind, { pic: PictureId; what: string }> = {
  aerial: { pic: 'air', what: 'New cable on poles' },
  underground: { pic: 'ground', what: 'New buried cable' },
  rebuild: { pic: 'digger', what: 'Burying cable' },
  cabinet: { pic: 'cabinet', what: 'New cabinet' },
};

const CAUSE: Record<OutageCause, { pic: PictureId; what: string; word: string }> = {
  storm: { pic: 'storm', what: 'Repairing storm damage', word: 'Storm' },
  digIn: { pic: 'digger', what: 'Repairing a dug-up cable', word: 'Dug up' },
};

const impacts = new WeakMap<Network, { version: number; out: Map<SpanId, number> }>();

/** Customers without service because of one broken span (network.outageImpact), kept while the cable stays as it is. */
function customersOut(state: GameState, span: SpanId): number {
  const { network } = state;
  let known = impacts.get(network);
  if (!known || known.version !== network.version) {
    known = { version: network.version, out: new Map() };
    impacts.set(network, known);
  }
  let out = known.out.get(span);
  if (out === undefined) known.out.set(span, (out = outageImpact(state, span).subscribers));
  return out;
}

/** Everything the crews are on: repairs first (the most customers waiting on top), then what is done soonest. */
export function jobRows(state: GameState): JobRow[] {
  const repairs = state.network.spans
    .flatMap((span) => (span.outage ? [{ span, outage: span.outage, out: customersOut(state, span.id) }] : []))
    .sort((a, b) => b.out - a.out || a.outage.daysLeft - b.outage.daysLeft)
    .map(({ span, outage, out }): JobRow => {
      const worked = Math.max(0, state.day - outage.startDay);
      return {
        key: `repair:${span.id}`,
        ...CAUSE[outage.cause],
        where: placeNames(state, [span.segment]),
        when: `${plural(outage.daysLeft, 'day')} left`,
        tone: out > 0 ? 'bad' : 'warn',
        done: worked / Math.max(1, worked + outage.daysLeft),
        note: out > 0 ? `${plural(out, 'customer')} offline` : 'Nobody is offline',
        show: { segment: span.segment },
      };
    });
  const jobs = openOrders(state).flatMap((order): (JobRow & { due: number })[] => {
    const part = pickPart(state, order, null);
    if (!part) return [];
    const now = partStatus(state, part);
    const parts = order.parts.map((p) => partStatus(state, p));
    const segments = order.parts.flatMap((p) => state.network.spans.find((s) => s.id === p.id && p.kind !== 'cabinet')?.segment ?? []);
    const cabinet = part.kind === 'cabinet' ? state.network.cabinets.find((c) => c.id === part.id) : undefined;
    const share = parts.reduce((sum, p) => sum + (p.stage === 'live' ? 1 : p.stage === 'build' ? 1 - p.daysLeft / Math.max(1, p.constructDays) : 0), 0) / parts.length;
    const permit = now.stage === 'permit';
    // The last street's end is the job's: permits still to come count their building days too.
    const due = Math.max(...parts.map((p) => (p.stage === 'live' || p.stage === 'gone' ? 0 : p.daysLeft + (p.stage === 'permit' ? p.constructDays : 0))));
    const blocks = segments.length > 1 ? `${plural(segments.length, 'block')}` : '';
    return [
      {
        key: `${part.kind}:${order.parts[0]?.id ?? 0}`,
        ...KIND[order.kind],
        where: cabinet ? cornerLabel(state, cabinet.node) : placeNames(state, segments),
        when: permit ? `Permit: ${plural(now.daysLeft, 'day')}` : `${plural(due, 'day')} left`,
        tone: 'plain',
        done: permit && share === 0 ? null : share,
        note: blocks,
        show: { part },
        due,
      },
    ];
  });
  return [...repairs, ...jobs.sort((a, b) => a.due - b.due).map(({ due: _due, ...row }) => row)];
}

// ---------------------------------------------------------------------------
// The last year
// ---------------------------------------------------------------------------

export interface BreakRow {
  key: string;
  pic: PictureId;
  /** "Nov 12, 2031" */
  when: string;
  word: string;
  where: string;
  cost: number;
}

/** What broke, newest first: one row a storm, one a dug-up street. */
export function breakRows(state: GameState): BreakRow[] {
  const rows: (BreakRow & { segments: SegmentId[] })[] = [];
  for (const { day, cause, segment, cost } of state.weather.repairs) {
    const last = rows[rows.length - 1];
    const key = cause === 'storm' ? `${day}:storm` : `${day}:${segment}`;
    if (last?.key === key) {
      last.segments.push(segment);
      last.cost += cost;
    } else rows.push({ key, pic: CAUSE[cause].pic, when: formatDate(day), word: CAUSE[cause].word, where: '', cost, segments: [segment] });
  }
  return rows.reverse().map(({ segments, ...row }) => ({ ...row, where: placeNames(state, segments) }));
}

export interface MonthBar {
  /** Months since year 0, for keys. */
  key: number;
  month: number;
  year: number;
  cost: number;
}

/** Repair dollars in each of the last twelve calendar months, this one last. */
export function repairMonths(state: GameState): MonthBar[] {
  const now = dateOf(state.day);
  const thisMonth = now.year * 12 + now.month - 1;
  const bars = Array.from({ length: 12 }, (_, i): MonthBar => {
    const key = thisMonth - 11 + i;
    return { key, month: (key % 12) + 1, year: Math.floor(key / 12), cost: 0 };
  });
  for (const { day, cost } of state.weather.repairs) {
    const at = dateOf(day);
    const bar = bars[at.year * 12 + at.month - 1 - (thisMonth - 11)];
    if (bar) bar.cost += cost;
  }
  return bars;
}

// ---------------------------------------------------------------------------
// Neighborhoods
// ---------------------------------------------------------------------------

/** Days without internet a customer can expect a year from which an area counts as weak, and as shaky. */
const WEAK_DAYS = 2;
const SHAKY_DAYS = 0.75;

export interface AreaRow {
  id: CabinetId;
  name: string;
  word: string;
  tone: GlanceTone;
  figures: AreaReliability;
  /** Burying every street there that pays back, whatever it costs; null when none does. */
  plan: BuryPlan | null;
}

export function areaRows(state: GameState, areas: readonly AreaReliability[], risk: Reliability): AreaRow[] {
  return areas.map((figures) => {
    const days = figures.expectedDaysOut ?? 0;
    const [word, tone]: [string, GlanceTone] = days >= WEAK_DAYS ? ['Weak in storms', 'bad'] : days >= SHAKY_DAYS ? ['Some storm trouble', 'warn'] : ['Holds up well', 'good'];
    return { id: figures.cabinet, name: cornerLabel(state, state.network.cabinets.find((c) => c.id === figures.cabinet)?.node ?? state.city.coNode), word, tone, figures, plan: buryPlan(state, risk, Number.POSITIVE_INFINITY, figures.cabinet) };
  });
}

// ---------------------------------------------------------------------------
// What to bury
// ---------------------------------------------------------------------------

/** The blocks of one street in a plan, and why they are in it. */
export interface PlanStreet {
  name: string;
  segments: SegmentId[];
  cost: number;
  saves: number;
  why: string;
}

/** The plan's blocks under their street's name, the biggest saving first. */
export function planStreets(state: GameState, plan: BuryPlan): PlanStreet[] {
  const fixed = new Map<SegmentId, { times: number; cost: number }>();
  for (const r of state.weather.repairs) {
    const f = fixed.get(r.segment) ?? { times: 0, cost: 0 };
    fixed.set(r.segment, { times: f.times + 1, cost: f.cost + r.cost });
  }
  const streets = new Map<string, PlanStreet & { times: number; paid: number; breaks: number; feeds: number }>();
  for (const s of plan.streets) {
    const name = state.city.segments[s.segment]?.name ?? 'a street';
    const row = streets.get(name) ?? { name, segments: [], cost: 0, saves: 0, why: '', times: 0, paid: 0, breaks: 0, feeds: 0 };
    const past = fixed.get(s.segment);
    row.segments.push(s.segment);
    row.cost += s.cost;
    row.saves += s.saves;
    row.times += past?.times ?? 0;
    row.paid += past?.cost ?? 0;
    row.breaks += s.breaks;
    row.feeds = Math.max(row.feeds, s.feeds);
    streets.set(name, row);
  }
  return [...streets.values()]
    .sort((a, b) => b.saves - a.saves || a.name.localeCompare(b.name))
    .map(({ times, paid, breaks, feeds, ...row }) => {
      const broke = times > 0 ? `Broke ${times === 1 ? 'once' : times === 2 ? 'twice' : `${formatNumber(times)} times`} in two years (${formatMoney(paid)}).` : `Likely to break ${oftenOf(breaks)}.`;
      return { ...row, why: feeds > 0 ? `${broke} ${plural(feeds, 'customer')} ${feeds === 1 ? 'depends' : 'depend'} on it.` : broke };
    });
}

/** What the plan changes in a year, for the town or for the one area it is for: repairs, and days without internet a customer. */
export function planEffect(risk: Reliability, before: ReliabilityFigures, plan: BuryPlan, area?: CabinetId): { repairs: [number, number]; days: [number, number] | null } {
  const repairs = plan.streets.reduce((sum, s) => sum + (area === undefined || s.area === area ? s.savesRepairs : 0), 0);
  const days = daysSaved(risk, plan.streets, area);
  const out = before.expectedDaysOut;
  return {
    repairs: [before.expectedRepairs, Math.max(0, before.expectedRepairs - repairs)],
    days: out === null ? null : [out, Math.max(0, out - days / Math.max(1, before.customers))],
  };
}

/** "every year", "about 3 times a year", "every 4 years" */
function oftenOf(breaksPerYear: number): string {
  if (breaksPerYear >= 1.5) return `about ${formatNumber(Math.round(breaksPerYear))} times a year`;
  const years = Math.round(1 / Math.max(0.01, breaksPerYear));
  return years <= 1 ? 'every year' : `every ${formatNumber(years)} years`;
}

/** The cash to have left after a big order: the month's costs and the next loan payment. */
export function keepCash(state: GameState): number {
  return Math.ceil(fundingHint(state, 0).cushion / 100) * 100;
}

/** Why there is nothing to bury for the money: nothing is worth it (null cost), or the cheapest street with its fees. */
export function cheapestBury(state: GameState, risk: Reliability, area?: CabinetId): number | null {
  const costs = worthBurying(state, risk, area).flatMap((s) => buryPlan(state, { ...risk, streets: [s] }, Number.POSITIVE_INFINITY)?.cost ?? []);
  return costs.length > 0 ? Math.min(...costs) : null;
}

/** Gus's line: what is broken, else the plan, else how the network stands. */
export function constructionSays(state: GameState, jobs: readonly JobRow[], town: ReliabilityFigures | null, plan: BuryPlan | null): { mood: Mood; text: string } {
  const broken = jobs.filter((j) => j.key.startsWith('repair:'));
  if (state.network.spans.length === 0 && jobs.length === 0) return { mood: 'friendly', text: 'No cable yet. Lay some, and my crews get going.' };
  if (broken.length > 0) return { mood: 'worried', text: broken.length === 1 ? `${broken[0]!.where} is broken. We are on it.` : `${formatNumber(broken.length)} streets are broken. We are on it.` };
  if (!town) return { mood: 'thinking', text: 'Let me check every street…' };
  if (plan) return { mood: 'explaining', text: `Bury ${plan.streets.length === 1 ? 'this block' : `these ${formatNumber(plan.streets.length)} blocks`}, and ${plan.streets.length === 1 ? 'it pays' : 'they pay'} for ${plan.streets.length === 1 ? 'itself' : 'themselves'} in ${payback(plan.years)}.` };
  if (town.overhead === 0) return { mood: 'delighted', text: 'All our cable is buried. Storms hardly touch us.' };
  return { mood: 'friendly', text: 'Our network holds up. Digging would cost more than it saves.' };
}
