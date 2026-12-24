// The town's way out to the internet: circuits rented from providers between
// the CO and the area's exchange, and how much of them the busiest hour of
// the evening uses.
//
//   use      = sum over subscribed units of INTERNET_USE_MBPS[plan]
//              x (1 + INTERNET_USE_GROWTH_PER_YEAR x years played)
//   capacity = INTERNET_INCLUDED_MBPS (comes with the CO) + the live circuits
//   over     = max(0, use / capacity - 1)
//
// Over capacity, evenings are slow. Customers do not notice on the first
// night: strain moves toward min(1, over / INTERNET_WORST_OVER) by at most
// 1 / INTERNET_STRAIN_DAYS a day, and back down the same way once there is
// room. It takes HAPPINESS_SLOW_INTERNET x strain off every customer's
// happiness (customers.ts), which is what drives cancellations and word of
// mouth, so nothing else needs to know about it.
//
// A circuit is ordered (setup fee, paid at once), goes live days later, and
// costs rent from that day: accrued daily, posted at the month close as
// 'internet'. It can be given up any day, with nothing back.
//
// Rules: pure sim (no DOM, Date, Math.random), no randomness at all;
// arithmetic only; saved numbers are integers.

import {
  HAPPINESS_SLOW_INTERNET,
  INTERNET_CIRCUITS_MAX,
  INTERNET_INCLUDED_MBPS,
  INTERNET_NEARLY_FULL,
  INTERNET_OFFERS,
  INTERNET_PACE_MONTHS,
  INTERNET_STRAIN_DAYS,
  INTERNET_USE_GROWTH_PER_YEAR,
  INTERNET_USE_MBPS,
  INTERNET_WORST_OVER,
  type CircuitOffer,
} from './balance';
import { DAYS_PER_YEAR, MONTH_LENGTHS } from './calendar';
import { canAfford, formatMoney, postEntry, postEntryOn } from './finance';
import { postNotice } from './notices';
import { mapTowns, sumTowns } from './region';
import { subscriberUnits, unitsByTier } from './sales';
import type { Circuit, CircuitOfferId, CommandResult, GameState, InternetState, TierId } from './types';

/** Strain is saved in millionths. */
export const STRAIN_MAX = 1_000_000;
/** Once slow, use has to fall to this share of capacity before it counts as over (so it cannot flicker). */
const CLEAR_SHARE = 0.97;

/** A new game's: only the circuit that comes with the CO. */
export function newInternet(): InternetState {
  return { circuits: [], strain: 0, slowSince: null, month: { rentDollarDays: 0 } };
}

export function circuitOffer(id: CircuitOfferId): CircuitOffer {
  const offer = INTERNET_OFFERS.find((o) => o.id === id);
  if (!offer) throw new RangeError(`Unknown circuit: ${String(id)}`);
  return offer;
}

/** "1 Gbps", "0.85 Gbps", "11 Gbps": speeds as the player reads them, at most two figures after the point. */
export function formatGbps(mbps: number): string {
  const hundredths = Math.round(Math.max(0, mbps) / 10);
  return `${hundredths / 100} Gbps`;
}

export function isLive(state: GameState, circuit: Circuit): boolean {
  return circuit.liveDay <= state.day;
}

/** What one unit on each plan uses at the busiest hour on `day`, in Mbps. */
export function usePerCustomer(tier: TierId, day: number): number {
  return INTERNET_USE_MBPS[tier] * (1 + (INTERNET_USE_GROWTH_PER_YEAR * day) / DAYS_PER_YEAR);
}

export interface InternetUse {
  /** Everyone's use at the busiest hour, Mbps. */
  peakMbps: number;
  /** What the live circuits and the included one carry. */
  capacityMbps: number;
  /** What the circuits on order will add. */
  orderedMbps: number;
  /** peakMbps / capacityMbps. */
  share: number;
}

export function internetUse(state: GameState): InternetUse {
  let peakMbps = 0;
  // Every town goes out through the same exchange.
  for (const units of mapTowns(state, () => unitsByTier(state))) {
    for (const tier of Object.keys(units) as TierId[]) peakMbps += units[tier] * usePerCustomer(tier, state.day);
  }
  let capacityMbps = INTERNET_INCLUDED_MBPS;
  let orderedMbps = 0;
  for (const circuit of state.internet.circuits) {
    const { mbps } = circuitOffer(circuit.offer);
    if (isLive(state, circuit)) capacityMbps += mbps;
    else orderedMbps += mbps;
  }
  return { peakMbps, capacityMbps, orderedMbps, share: peakMbps / capacityMbps };
}

/** What slow evenings take off every customer's happiness score (0 or negative). */
export function slowInternetScore(state: GameState): number {
  return state.internet.strain > 0 ? (-HAPPINESS_SLOW_INTERNET * state.internet.strain) / STRAIN_MAX : 0;
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

/** A month's rent for every circuit signed up to, those on order included. */
export function monthlyCircuitRent(state: GameState): number {
  return state.internet.circuits.reduce((sum, c) => sum + circuitOffer(c.offer).rent, 0);
}

/** The rent the open month's close will post, with `left` days still to accrue after today (finance.estimateCloseFlows). */
export function estimateCircuitRent(state: GameState, daysInMonth: number, left: number): number {
  let dollarDays = state.internet.month.rentDollarDays;
  for (const circuit of state.internet.circuits) {
    const days = Math.min(left, Math.max(0, state.day + left - circuit.liveDay + 1));
    dollarDays += circuitOffer(circuit.offer).rent * days;
  }
  return Math.round(dollarDays / daysInMonth);
}

/** Month close: post the rent accrued ('internet'), start the next month. `month` is 1..12, `label` "Mar 2027". */
export function closeInternetMonth(state: GameState, lastDay: number, month: number, label: string): void {
  const rent = Math.round(state.internet.month.rentDollarDays / (MONTH_LENGTHS[month - 1] as number));
  if (rent !== 0) postEntryOn(state, lastDay, 'internet', -rent, `Internet circuits for ${label}`);
  state.internet.month.rentDollarDays = 0;
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

export interface CircuitQuote {
  ok: boolean;
  /** Why it cannot be ordered now (empty when it can). */
  reasons: string[];
  offer: CircuitOffer;
  /** Once live, with those on order: what the circuits carry, and today's use as a share of it. */
  capacityAfter: number;
  shareAfter: number;
}

/** What ordering a circuit costs and brings. Blockers: INTERNET_CIRCUITS_MAX held, or cash short of the setup fee. Pure. */
export function quoteCircuit(state: GameState, id: CircuitOfferId): CircuitQuote {
  const offer = circuitOffer(id);
  const use = internetUse(state);
  const reasons: string[] = [];
  if (state.internet.circuits.length >= INTERNET_CIRCUITS_MAX) reasons.push(`The CO has room for ${INTERNET_CIRCUITS_MAX} rented circuits: give one up first`);
  if (!canAfford(state, offer.setup)) reasons.push(`Not enough cash: need ${formatMoney(offer.setup)}, have ${formatMoney(state.finance.cash)}`);
  const capacityAfter = use.capacityMbps + use.orderedMbps + offer.mbps;
  return { ok: reasons.length === 0, reasons, offer, capacityAfter, shareAfter: use.peakMbps / capacityAfter };
}

/** orderCircuit command: pay the setup fee, live offer.days from now. */
export function orderCircuit(state: GameState, id: CircuitOfferId): CommandResult {
  if (!INTERNET_OFFERS.some((o) => o.id === id)) return { ok: false, reason: `Unknown circuit: ${String(id)} (on offer: ${INTERNET_OFFERS.map((o) => o.id).join(', ')})` };
  const quote = quoteCircuit(state, id);
  if (!quote.ok) return { ok: false, reason: quote.reasons.join('; ') };
  const { offer } = quote;
  state.internet.circuits.push({ id: state.nextId++, offer: id, liveDay: state.day + offer.days });
  postEntry(state, 'internet', -offer.setup, `Setup of a ${formatGbps(offer.mbps)} circuit from ${offer.provider}`);
  return { ok: true, cost: offer.setup };
}

export interface CancelCircuitQuote {
  ok: boolean;
  reasons: string[];
  /** Rent a month no longer owed. */
  saves: number;
  /** Without it (those on order not counted): what is left, and today's use as a share of it. */
  capacityAfter: number;
  shareAfter: number;
}

export function quoteCancelCircuit(state: GameState, id: number): CancelCircuitQuote {
  const use = internetUse(state);
  const circuit = state.internet.circuits.find((c) => c.id === id);
  if (!circuit) return { ok: false, reasons: [`Unknown circuit: ${String(id)}`], saves: 0, capacityAfter: use.capacityMbps, shareAfter: use.share };
  const offer = circuitOffer(circuit.offer);
  const capacityAfter = use.capacityMbps - (isLive(state, circuit) ? offer.mbps : 0);
  return { ok: true, reasons: [], saves: offer.rent, capacityAfter, shareAfter: use.peakMbps / capacityAfter };
}

/** cancelCircuit command: gone at once, live or on order; the rent accrued so far is still owed at the close, the setup fee stays paid. */
export function cancelCircuit(state: GameState, id: number): CommandResult {
  const quote = quoteCancelCircuit(state, id);
  if (!quote.ok) return { ok: false, reason: quote.reasons.join('; ') };
  state.internet.circuits = state.internet.circuits.filter((c) => c.id !== id);
  return { ok: true, cost: 0 };
}

// ---------------------------------------------------------------------------
// Looking ahead
// ---------------------------------------------------------------------------

/** Use at the busiest hour `days` from now: customers joining at the pace of the last INTERNET_PACE_MONTHS closed months (never fewer than today), each using as much as they will by then. Pure. */
export function internetForecast(state: GameState, days: number): number {
  const units = sumTowns(state, subscriberUnits);
  if (units === 0) return 0;
  const recent = state.finance.reports.slice(-INTERNET_PACE_MONTHS);
  let joined = 0;
  let over = 0;
  for (const report of recent) {
    joined += (report.stats?.grossAdds ?? 0) - (report.stats?.churned ?? 0) - (report.stats?.lostService ?? 0);
    over += MONTH_LENGTHS[report.month - 1] as number;
  }
  const perDay = over > 0 ? Math.max(0, joined / over) : 0;
  const growth = usePerCustomer('fiber500', state.day + days) / usePerCustomer('fiber500', state.day);
  return internetUse(state).peakMbps * ((units + perDay * days) / units) * growth;
}

/**
 * The circuit worth ordering today, or null when what is held and on order
 * will do: one is due when use would reach INTERNET_NEARLY_FULL of it by a
 * month after a new one could be live. The size: whichever adds less rent a
 * month for what the town will use in a year, less the rent of the smaller
 * circuits it could then do without (three small ones make the big one the
 * cheap next step). null too with INTERNET_CIRCUITS_MAX held. Cash is the
 * caller's to check. Pure.
 */
export function suggestCircuit(state: GameState): CircuitOfferId | null {
  const held = state.internet.circuits.map((c) => circuitOffer(c.offer));
  if (held.length >= INTERNET_CIRCUITS_MAX) return null;
  const carries = held.reduce((sum, o) => sum + o.mbps, INTERNET_INCLUDED_MBPS);
  const inAYear = internetForecast(state, DAYS_PER_YEAR);
  let best = INTERNET_OFFERS[INTERNET_OFFERS.length - 1] as CircuitOffer;
  let bestRent = Infinity;
  for (const offer of INTERNET_OFFERS) {
    const count = Math.max(1, Math.ceil((inAYear - carries) / offer.mbps));
    if (count > 1 && held.length + count > INTERNET_CIRCUITS_MAX) continue;
    const alone = inAYear < INTERNET_NEARLY_FULL * (INTERNET_INCLUDED_MBPS + offer.mbps);
    const replaced = alone ? held.reduce((sum, o) => sum + (o.mbps < offer.mbps ? o.rent : 0), 0) : 0;
    const rent = count * offer.rent - replaced;
    if (rent < bestRent) {
      best = offer;
      bestRent = rent;
    }
  }
  return internetForecast(state, best.days + 30) >= INTERNET_NEARLY_FULL * carries ? best.id : null;
}

/** The rented circuit the town can do without (the dearest one it would still be under INTERNET_NEARLY_FULL without, in half a year), or null. Pure. */
export function spareCircuit(state: GameState): Circuit | null {
  const live = state.internet.circuits.filter((c) => isLive(state, c));
  if (live.length === 0) return null;
  const { capacityMbps } = internetUse(state);
  const ahead = internetForecast(state, DAYS_PER_YEAR / 2);
  let spare: Circuit | null = null;
  for (const circuit of live) {
    const offer = circuitOffer(circuit.offer);
    if (ahead >= INTERNET_NEARLY_FULL * (capacityMbps - offer.mbps)) continue;
    if (!spare || offer.rent > circuitOffer(spare.offer).rent) spare = circuit;
  }
  return spare;
}

// ---------------------------------------------------------------------------
// The day
// ---------------------------------------------------------------------------

/** One day (tick, after the network and weather, before customers): circuits arriving, the day's rent, strain, and the notice when evenings turn slow. */
export function stepInternet(state: GameState): void {
  const { internet } = state;
  for (const circuit of internet.circuits) {
    const offer = circuitOffer(circuit.offer);
    if (circuit.liveDay === state.day) postNotice(state, 'circuitLive', `Your ${formatGbps(offer.mbps)} circuit from ${offer.provider} is live.`);
    if (isLive(state, circuit)) internet.month.rentDollarDays += offer.rent;
  }
  const { share } = internetUse(state);
  const target = Math.round(STRAIN_MAX * Math.min(1, Math.max(0, share - 1) / INTERNET_WORST_OVER));
  const step = Math.round(STRAIN_MAX / INTERNET_STRAIN_DAYS);
  if (internet.strain < target) internet.strain = Math.min(target, internet.strain + step);
  else if (internet.strain > target) internet.strain = Math.max(target, internet.strain - step);
  if (internet.slowSince === null && share > 1) {
    internet.slowSince = state.day;
    postNotice(state, 'internetFull', 'Your internet circuits are full: evenings are slow, and customers are starting to mind. Order a bigger one at the CO.');
  } else if (internet.slowSince !== null && share <= CLEAR_SHARE) {
    internet.slowSince = null;
  }
}

/**
 * A save from before circuits: a town that already uses more than
 * INTERNET_NEARLY_FULL of the included one gets the smallest circuit that
 * carries it, live today at its normal rent, and a notice saying so.
 */
export function seedCircuits(state: GameState): void {
  if (state.gameOver) return;
  const { peakMbps } = internetUse(state);
  if (peakMbps < INTERNET_NEARLY_FULL * INTERNET_INCLUDED_MBPS) return;
  const offer = INTERNET_OFFERS.find((o) => peakMbps < INTERNET_NEARLY_FULL * (INTERNET_INCLUDED_MBPS + o.mbps)) ?? (INTERNET_OFFERS[INTERNET_OFFERS.length - 1] as CircuitOffer);
  state.internet.circuits.push({ id: state.nextId++, offer: offer.id, liveDay: state.day });
  postNotice(
    state,
    'rulesUpdated',
    `New: the internet comes in over circuits you rent. Your town uses ${formatGbps(peakMbps)} at the busiest hour, so you have a ${formatGbps(offer.mbps)} one from ${offer.provider} at ${formatMoney(offer.rent)} a month. See it at the CO.`,
  );
}
