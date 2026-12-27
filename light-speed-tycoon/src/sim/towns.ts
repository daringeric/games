// More towns for the company: the neighbors on the same exchange, what
// opening a central office in one takes, and how each town is doing.
//
// The rule (owner decision): a new town can be opened once the company is
// cash flow positive (the same three months the buyout asks for), for
// TOWN_OPEN_COST. It starts like a new game does, with a small CO and no
// fiber, on the company's own money, and from then on every town runs at
// once (region.ts).
//
// The neighbors are fixed by the game's seed: the same three towns every
// time it is asked. Rules: pure sim (no DOM, Date, Math.random).

import { handToBelle } from './autoMarketing';
import { BUYOUT_FLOW_MONTHS, NEIGHBOR_TOWNS, OLT_START_CARDS, OLT_START_PON_PORTS, TOWN_OPEN_COST, TOWN_SITE_PER_MONTH } from './balance';
import { buyoutChecks, townHomes } from './buyout';
import type { TownHomes } from './buyout';
import { generateCity } from './citygen';
import { newCustomers } from './customers';
import { formatMoney, postEntry } from './finance';
import { newMarketing } from './marketing';
import { HOME_TOWN, mapTowns, showTown, townIds, townName } from './region';
import { deriveSeed } from './rng';
import { monthlyRecurringRevenue, newSales, subscriberUnits } from './sales';
import type { City, CommandResult, GameState, ParkedTown } from './types';
import { newWeather } from './weather';

/** The last few neighbors generated: the Towns window asks for the same ones every time it opens. */
const generated = new Map<number, City>();
const GENERATED_KEPT = 2 * NEIGHBOR_TOWNS.length;

function generate(seed: number, width: number, height: number): City {
  const known = generated.get(seed);
  if (known) return known;
  const city = generateCity(deriveSeed(seed, 'citygen'), { width, height });
  if (generated.size >= GENERATED_KEPT) generated.delete(generated.keys().next().value as number);
  generated.set(seed, city);
  return city;
}

function neighborSeed(state: GameState, id: number): number {
  return deriveSeed(state.seed, `town ${id}`);
}

/** Ids of the towns the company could still open, small to big. */
export function openTownIds(state: GameState): number[] {
  const running = new Set(townIds(state));
  return NEIGHBOR_TOWNS.map((t) => t.id as number).filter((id) => !running.has(id));
}

/** A neighbor's streets and homes, before a CO is opened there. Two towns never share a name. */
export function neighborCity(state: GameState, id: number): City {
  const site = NEIGHBOR_TOWNS.find((t) => t.id === id);
  if (!site) throw new RangeError(`No neighboring town ${String(id)}`);
  const taken = new Set([townName(state, HOME_TOWN)]);
  for (const other of NEIGHBOR_TOWNS) {
    if (other.id === id) break;
    taken.add(neighborCity(state, other.id).name);
  }
  const city = generate(neighborSeed(state, id), site.width, site.height);
  let { name } = city;
  for (const side of ['New', 'North', 'East', 'West']) {
    if (!taken.has(name)) break;
    name = `${side} ${city.name}`;
  }
  return name === city.name ? city : { ...city, name };
}

/** Homes and businesses standing in a town on `day`. */
export function homesIn(city: City, day: number): number {
  let homes = 0;
  for (const parcel of city.parcels) if (parcel.appearsDay <= day) homes += parcel.units;
  return homes;
}

export interface TownQuote {
  ok: boolean;
  /** Why it cannot be opened now (empty when it can). */
  reasons: string[];
  cost: number;
  /** What it adds to the office's costs a month. */
  perMonth: number;
}

/** What opening town `id` takes. Blockers: not a neighbor, already open, not cash flow positive, cash short even with `money` on top (a loan or an investor's, paying.ts). Pure. */
export function quoteTown(state: GameState, id: number, money = 0): TownQuote {
  const quote = { cost: TOWN_OPEN_COST, perMonth: TOWN_SITE_PER_MONTH };
  if (townIds(state).includes(id)) return { ok: false, reasons: [`You already have a central office in ${townName(state, id)}`], ...quote };
  if (!NEIGHBOR_TOWNS.some((t) => t.id === id)) return { ok: false, reasons: [`Unknown town: ${String(id)}`], ...quote };
  const reasons: string[] = [];
  if (!buyoutChecks(state).some((c) => c.id === 'cashFlow' && c.ok)) reasons.push(`Earn more than you spend over ${BUYOUT_FLOW_MONTHS} months first`);
  if (state.finance.cash + money < TOWN_OPEN_COST) reasons.push(`Not enough cash: need ${formatMoney(TOWN_OPEN_COST)}, have ${formatMoney(state.finance.cash)}`);
  return { ok: reasons.length === 0, reasons, ...quote };
}

/** openTown command: pay for the CO and put the new town in view, with nothing built. */
export function openTown(state: GameState, id: number): CommandResult {
  const quote = quoteTown(state, id);
  if (!quote.ok) return { ok: false, reason: quote.reasons.join('; ') };
  const seed = neighborSeed(state, id);
  const town: ParkedTown = {
    id,
    rng: { events: deriveSeed(seed, 'events'), sales: deriveSeed(seed, 'sales'), weather: deriveSeed(seed, 'weather'), marketing: deriveSeed(seed, 'marketing') },
    city: neighborCity(state, id),
    network: { spans: [], cabinets: [], olt: { ponPorts: OLT_START_PON_PORTS, cards: OLT_START_CARDS, tech: 'gpon' }, makeReady: [], version: 0 },
    sales: newSales(),
    customers: newCustomers(),
    marketing: newMarketing(seed),
    weather: newWeather(),
  };
  // Marketing starts the way it is run here.
  const { orders } = state.marketing;
  if (orders.runs) handToBelle(town.sales, town.marketing);
  town.marketing.orders.pushes = orders.pushes;
  state.towns.push(town);
  state.towns.sort((a, b) => a.id - b.id);
  showTown(state, id);
  state.finance.capex.co += quote.cost;
  postEntry(state, 'equipment', -quote.cost, `Central office in ${town.city.name}`);
  return { ok: true, cost: quote.cost };
}

/** viewTown command: put another of the company's towns in view. */
export function viewTown(state: GameState, id: number): CommandResult {
  if (!townIds(state).includes(id)) return { ok: false, reason: `You have no central office in town ${String(id)}` };
  showTown(state, id);
  return { ok: true, cost: 0 };
}

// ---------------------------------------------------------------------------
// How each town is doing
// ---------------------------------------------------------------------------

export interface TownSummary {
  id: number;
  name: string;
  homes: TownHomes;
  customers: number;
  /** What its customers pay a month today. */
  billed: number;
  /** Its operating cash flow over the last closed month, or null before its first (or while it is the only town). */
  flow: number | null;
  /** What needs somebody there. */
  trouble: { broken: number; fullCabinets: number };
}

/** Every town the company runs, in id order. Pure. */
export function townSummaries(state: GameState): TownSummary[] {
  const last = state.finance.reports.at(-1)?.towns;
  return mapTowns(state, (id) => ({
    id,
    name: state.city.name,
    homes: townHomes(state),
    customers: subscriberUnits(state),
    billed: monthlyRecurringRevenue(state),
    flow: last?.find((t) => t.town === id)?.flow ?? null,
    trouble: {
      broken: state.network.spans.filter((s) => s.outage !== null).length,
      fullCabinets: state.sales.fullCabinets.length,
    },
  }));
}

/** The towns out of view where something is broken or full, in id order. Pure. */
export function troubleElsewhere(state: GameState): { id: number; name: string; broken: number; fullCabinets: number }[] {
  return state.towns
    .map((t) => ({ id: t.id, name: t.city.name, broken: t.network.spans.filter((s) => s.outage !== null).length, fullCabinets: t.sales.fullCabinets.length }))
    .filter((t) => t.broken + t.fullCabinets > 0);
}

/** One closed month as a town saw it. */
export interface TownHistoryPoint {
  year: number;
  month: number;
  customers: number;
  joined: number;
  left: number;
}

/** The closed months of the town in view, oldest first: from the company's reports while it was the only town, then its own share of them. */
export function townHistory(state: GameState): TownHistoryPoint[] {
  const points: TownHistoryPoint[] = [];
  for (const { year, month, stats, towns } of state.finance.reports) {
    const own = towns?.find((t) => t.town === state.town);
    if (own) points.push({ year, month, customers: own.subscribers, joined: own.joined, left: own.left });
    else if (!towns && state.town === HOME_TOWN && stats) points.push({ year, month, customers: stats.subscribers, joined: stats.grossAdds, left: stats.churned + stats.lostService });
  }
  return points;
}
