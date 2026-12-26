// The other companies that sell internet in your towns, over about ten years.
//
// - The cable company (Rex) is there from the start. Every January it costs a
//   little more. Every few years it gets faster. In time it ties homes to
//   two-year bundles on the streets you have not reached, and its service is
//   poor: now and then cable is down around a neighborhood for a month, and
//   homes there are quicker to leave.
// - A wireless company puts up a tower: slow, cheap, no contract. It wins the
//   homes that look at the price first.
// - A satellite company comes later: anywhere, but dearer. It mostly picks up
//   homes on streets without your fiber.
//
// How it reaches the game:
//   marketAt        - what homes weigh your plans against (sales.ts: how many
//                     want you; customers.ts: how fast they switch)
//   tiedShare       - homes in a cable bundle wait it out, or you pay it off
//                     (sales.stepSales, customers.whyNotSwitched, forecasts)
//   cableDownBoost  - faster switching where cable is out
//   rivalReader     - who each home that is not yours went to, for the map
//   stepRivals      - the news, on the 1st of a month
//
// What rivals do follows from the day, the seed and when you lit each street.
// Nothing is drawn from a random stream and nothing but the day their years
// count from is saved, so asking never changes the game. Rules: pure sim (no
// DOM, Date, Math.random).

import {
  BUNDLE_MONTHS,
  BUNDLE_SHARE_MAX,
  BUNDLE_SHARE_PER_MONTH,
  BUNDLE_START_MONTH,
  CABLE_DOWN_BOOST,
  CABLE_DOWN_CHANCE,
  CABLE_DOWN_NEWS_HOMES,
  CABLE_DOWN_START_MONTH,
  CABLE_PRICE_STEP,
  CABLE_PRICE_STEPS_MAX,
  CABLE_UPGRADES,
  INCUMBENT_DOWN_MBPS,
  INCUMBENT_PRICE,
  INCUMBENT_UP_MBPS,
  NEWCOMER_LIT_PACE,
  NEWCOMER_SHARE_MAX,
  NEWCOMER_SHARE_MONTHS,
  SATELLITE_ARRIVES,
  SATELLITE_DOWN_MBPS,
  SATELLITE_KNOWN_MONTHS,
  SATELLITE_PRICE,
  SATELLITE_REACH,
  SATELLITE_UP_MBPS,
  START_YEAR,
  WIRELESS_ARRIVES,
  WIRELESS_KNOWN_MONTHS,
  WIRELESS_PLANS,
  WIRELESS_PRICE,
  WIRELESS_REACH,
} from './balance';
import { DAYS_PER_YEAR, dateOf, dayOf } from './calendar';
import { formatMoney } from './finance';
import { getService } from './network';
import { postNotice } from './notices';
import { mapTowns, townName } from './region';
import { deriveSeed } from './rng';
import { cornerName } from './streets';
import type { CabinetId, GameState, Notice, Parcel, RivalId, RivalMarket, RivalPlan, RivalsState, SegmentId } from './types';

export const RIVAL_IDS: readonly RivalId[] = ['cable', 'wireless', 'satellite'];

const DAYS_PER_MONTH = DAYS_PER_YEAR / 12;
const BUNDLE_DAYS = Math.round(BUNDLE_MONTHS * DAYS_PER_MONTH);

/** The rivals of a company whose years with them start on `since` (a new game: day 0). */
export function newRivals(since = 0): RivalsState {
  return { since };
}

// ---------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------

/** Calendar months since the start of START_YEAR. */
function monthOf(day: number): number {
  const date = dateOf(day);
  return (date.year - START_YEAR) * 12 + date.month - 1;
}

/** The first day of a month (monthOf's count). */
function firstDayOf(month: number): number {
  return dayOf({ year: START_YEAR + Math.floor(month / 12), month: (month % 12) + 1, day: 1 });
}

/** Whole months the rivals' years have run by `day`. */
export function rivalMonth(state: GameState, day: number = state.day): number {
  return Math.max(0, monthOf(day) - monthOf(state.rivals.since));
}

/** The day the rivals' month `month` starts. */
export function rivalDay(state: GameState, month: number): number {
  return firstDayOf(monthOf(state.rivals.since) + month);
}

/** The rivals' month a newcomer reaches the town in view: the town's own, within the span. */
export function arrivalMonth(state: GameState, who: 'wireless' | 'satellite'): number {
  const [from, to] = who === 'wireless' ? WIRELESS_ARRIVES : SATELLITE_ARRIVES;
  return from + (deriveSeed(state.seed, `${who} ${state.town}`) % (to - from + 1));
}

// ---------------------------------------------------------------------------
// What they sell
// ---------------------------------------------------------------------------

/** Januaries after the one their years count from: how often cable has raised its price. */
function raises(state: GameState, day: number): number {
  return Math.min(CABLE_PRICE_STEPS_MAX, Math.max(0, dateOf(day).year - dateOf(state.rivals.since).year));
}

/** Cable's plan on `day`, where it runs no promo. */
export function cablePlan(state: GameState, day: number = state.day): RivalPlan {
  const month = rivalMonth(state, day);
  let speed: { downMbps: number; upMbps: number } = { downMbps: INCUMBENT_DOWN_MBPS, upMbps: INCUMBENT_UP_MBPS };
  for (const step of CABLE_UPGRADES) if (month >= step.month) speed = step;
  return { price: INCUMBENT_PRICE + CABLE_PRICE_STEP * raises(state, day), downMbps: speed.downMbps, upMbps: speed.upMbps };
}

/** Cable's monthly price on `day`, where it runs no promo. */
export function cablePrice(state: GameState, day: number = state.day): number {
  return cablePlan(state, day).price;
}

/** A newcomer's plan in the town in view on `day`, or null before it comes. */
export function newcomerPlan(state: GameState, who: 'wireless' | 'satellite', day: number = state.day): RivalPlan | null {
  const since = rivalMonth(state, day) - arrivalMonth(state, who);
  if (since < 0) return null;
  if (who === 'satellite') return { price: SATELLITE_PRICE, downMbps: SATELLITE_DOWN_MBPS, upMbps: SATELLITE_UP_MBPS };
  let plan: (typeof WIRELESS_PLANS)[number] = WIRELESS_PLANS[0];
  for (const step of WIRELESS_PLANS) if (since >= step.month) plan = step;
  return { price: WIRELESS_PRICE, downMbps: plan.downMbps, upMbps: plan.upMbps };
}

/** Any rival's plan in the town in view on `day`, or null when it is not there. */
export function rivalPlan(state: GameState, who: RivalId, day: number = state.day): RivalPlan | null {
  return who === 'cable' ? cablePlan(state, day) : newcomerPlan(state, who, day);
}

/**
 * What homes in the town in view weigh your plans against on `day`, by cable's
 * price on their street (its promo price where it runs one: ask
 * incumbent.incumbentPriceFor). Everything else is the same all over town.
 */
export function marketReader(state: GameState, day: number = state.day): (price: number) => RivalMarket {
  const { downMbps, upMbps } = cablePlan(state, day);
  const month = rivalMonth(state, day);
  const others: (RivalPlan & { known: number })[] = [];
  for (const who of ['wireless', 'satellite'] as const) {
    const plan = newcomerPlan(state, who, day);
    if (!plan) continue;
    const [reach, over] = who === 'wireless' ? [WIRELESS_REACH, WIRELESS_KNOWN_MONTHS] : [SATELLITE_REACH, SATELLITE_KNOWN_MONTHS];
    others.push({ ...plan, known: reach * Math.min(1, (month - arrivalMonth(state, who) + 1) / over) });
  }
  return (price) => ({ price, downMbps, upMbps, others });
}

/** marketReader at one price: cable's own by default. */
export function marketAt(state: GameState, price: number = cablePrice(state), day: number = state.day): RivalMarket {
  return marketReader(state, day)(price);
}

/** Cable's first plan at `price`, and nobody else in town. */
export function plainMarket(price: number): RivalMarket {
  return { price, downMbps: INCUMBENT_DOWN_MBPS, upMbps: INCUMBENT_UP_MBPS, others: [] };
}

// ---------------------------------------------------------------------------
// Two-year bundles
// ---------------------------------------------------------------------------

/** Share of a street's homes cable had tied to a bundle by the day you lit it. */
export function tiedAtLighting(state: GameState, litDay: number): number {
  const month = rivalMonth(state, litDay) - BUNDLE_START_MONTH;
  // A street lit before their years began (an older save) has had your fiber all along.
  if (month < 0 || litDay < state.rivals.since) return 0;
  return Math.min(BUNDLE_SHARE_MAX, BUNDLE_SHARE_PER_MONTH * month);
}

/** The part of those still tied on `day`: they signed one after another, so they come free evenly over the two years. */
export function stillTied(litDay: number, day: number): number {
  return Math.min(1, Math.max(0, 1 - (day - litDay) / BUNDLE_DAYS));
}

/** Share of a street's homes tied to a cable bundle on `day`, by the day you lit it. */
export function tiedShare(state: GameState, litDay: number, day: number = state.day): number {
  const signed = tiedAtLighting(state, litDay);
  return signed > 0 ? signed * stillTied(litDay, day) : 0;
}

// ---------------------------------------------------------------------------
// Cable down
// ---------------------------------------------------------------------------

/** A number in [0, 1) that is always the same for the same words. */
function luck(state: GameState, label: string): number {
  return deriveSeed(state.seed, `${label} ${state.town}`) / 4294967296;
}

/** Whether cable is down around `cabinet` in the month `day` is in. */
export function cableDownAt(state: GameState, cabinet: CabinetId, day: number = state.day): boolean {
  const month = rivalMonth(state, day);
  return month >= CABLE_DOWN_START_MONTH && luck(state, `cable down ${month} ${cabinet}`) < CABLE_DOWN_CHANCE;
}

/** How much faster homes around `cabinet` switch today because cable is down there: 1 when it is not. */
export function cableDownBoost(state: GameState, cabinet: CabinetId): number {
  return cableDownAt(state, cabinet) ? CABLE_DOWN_BOOST[state.customers.supportLevel] : 1;
}

// ---------------------------------------------------------------------------
// Who each home chose
// ---------------------------------------------------------------------------

/** A parcel's place in [0, 1): newcomers take homes from the two ends, so a home that has gone to one stays with it. */
function placeOf(state: GameState, parcel: number): number {
  let h = (state.city.seed ^ Math.imul(parcel + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The part of a newcomer's most homes it has by `month`, on a street lit in `lit` (null: not lit). */
function newcomerPart(arrived: number, month: number, lit: number | null): number {
  if (month < arrived) return 0;
  const before = Math.max(0, Math.min(month, lit ?? month) - arrived);
  const after = month - arrived - before;
  return Math.min(1, (before + after * NEWCOMER_LIT_PACE) / NEWCOMER_SHARE_MONTHS);
}

/**
 * Who the homes that are not yours get their internet from, in the town in
 * view today: cable, unless a newcomer has taken the building. A street with
 * your fiber loses them slower, so reaching it first keeps it from them.
 */
export function rivalReader(state: GameState): (parcel: Pick<Parcel, 'id' | 'segment'>) => RivalId {
  const month = rivalMonth(state);
  const wireless = arrivalMonth(state, 'wireless');
  const satellite = arrivalMonth(state, 'satellite');
  if (month < Math.min(wireless, satellite)) return () => 'cable';
  const lit = new Map<SegmentId, number>();
  for (const street of state.customers.streets) lit.set(street.segment, rivalMonth(state, street.litDay));
  return (parcel) => {
    const place = placeOf(state, parcel.id);
    const since = lit.get(parcel.segment) ?? null;
    if (place < NEWCOMER_SHARE_MAX.wireless * newcomerPart(wireless, month, since)) return 'wireless';
    if (1 - place <= NEWCOMER_SHARE_MAX.satellite * newcomerPart(satellite, month, since)) return 'satellite';
    return 'cable';
  };
}

/** Every home and business in the town in view, by who it gets its internet from. */
export interface HomesByProvider extends Record<RivalId, number> {
  yours: number;
  total: number;
}

export function homesByProvider(state: GameState): HomesByProvider {
  const chose = rivalReader(state);
  const yours = new Map<number, number>();
  for (const account of state.sales.accounts) {
    let units = 0;
    for (const n of Object.values(account.tierUnits)) units += n;
    yours.set(account.parcel, units);
  }
  const homes: HomesByProvider = { yours: 0, cable: 0, wireless: 0, satellite: 0, total: 0 };
  for (const parcel of state.city.parcels) {
    if (parcel.appearsDay > state.day) continue;
    const mine = yours.get(parcel.id) ?? 0;
    homes.total += parcel.units;
    homes.yours += mine;
    homes[chose(parcel)] += Math.max(0, parcel.units - mine);
  }
  return homes;
}

// ---------------------------------------------------------------------------
// The years, as a list
// ---------------------------------------------------------------------------

/** One thing a rival does: cable faster, bundles, a newcomer, or its faster plan. (January price rises and outages are not listed: they keep coming.) */
export interface RivalEvent {
  day: number;
  who: RivalId;
  kind: 'faster' | 'bundles' | 'arrives';
  /** What it sells from then on (faster, arrives). */
  plan: RivalPlan | null;
}

/** Everything rivals do in the town in view, soonest first. */
export function rivalEvents(state: GameState): RivalEvent[] {
  const events: RivalEvent[] = [{ day: rivalDay(state, BUNDLE_START_MONTH), who: 'cable', kind: 'bundles', plan: null }];
  const add = (who: RivalId, kind: 'faster' | 'arrives', month: number) => {
    const day = rivalDay(state, month);
    events.push({ day, who, kind, plan: rivalPlan(state, who, day) });
  };
  for (const step of CABLE_UPGRADES) add('cable', 'faster', step.month);
  const wireless = arrivalMonth(state, 'wireless');
  for (const step of WIRELESS_PLANS) add('wireless', step.month === 0 ? 'arrives' : 'faster', wireless + step.month);
  add('satellite', 'arrives', arrivalMonth(state, 'satellite'));
  return events.sort((a, b) => a.day - b.day || RIVAL_IDS.indexOf(a.who) - RIVAL_IDS.indexOf(b.who));
}

function newsOf(event: RivalEvent, town: string): string {
  const { plan } = event;
  if (event.kind === 'bundles' || !plan) {
    return `The cable company now sells two-year bundles of TV, phone and internet. Homes on streets without your fiber get tied to one, so streets you light sooner are easier to win.`;
  }
  const speed = `${plan.downMbps} Mbps for ${formatMoney(plan.price)}/mo`;
  if (event.kind === 'faster') return event.who === 'cable' ? `The cable company is faster now: ${speed}. Fewer homes will switch for speed alone.` : `The wireless company is faster now: ${speed}.`;
  if (event.who === 'wireless') return `A wireless company put up a tower in ${town}: ${speed}, no contract. It is slow, but homes that look at the price first will like it.`;
  return `A satellite company now sells in ${town}: ${speed}. It reaches every home, and mostly wins the ones without your fiber.`;
}

/** What a 'rivalNews' notice is about. */
export function rivalEventBehind(state: GameState, notice: Notice): RivalEvent | null {
  const town = notice.town === undefined ? state.city.name : townName(state, notice.town);
  return rivalEvents(state).find((event) => event.day === notice.day && newsOf(event, town) === notice.message) ?? null;
}

/** Units around a cabinet of the town in view that are not yours, by cabinet. */
function homesLeft(state: GameState): Map<CabinetId, number> {
  const service = getService(state);
  const left = new Map<CabinetId, number>();
  for (const [cabinet, area] of service.cabinetCoverage) left.set(cabinet, area.passings);
  for (const account of state.sales.accounts) {
    let units = 0;
    for (const n of Object.values(account.tierUnits)) units += n;
    left.set(account.cabinet, (left.get(account.cabinet) ?? 0) - units);
  }
  return left;
}

/** Whether rivals start something in the town in view on `day`, and have nothing older behind it: an older save opened today hears no old news. */
function startsToday(state: GameState, event: RivalEvent): boolean {
  return event.day === state.day && event.day > state.rivals.since;
}

/** The rivals' news on the 1st of a month: once for the company what cable does everywhere, and town by town who arrives and where cable is down. */
export function stepRivals(state: GameState): void {
  const { day } = state;
  if (dateOf(day).day !== 1 || day <= state.rivals.since) return;
  const before = cablePrice(state, day - 1);
  const now = cablePrice(state);
  if (now > before) postNotice(state, 'cablePrice', `The cable company raised its price from ${formatMoney(before)} to ${formatMoney(now)} a month. Your plans look better next to it.`);
  for (const event of rivalEvents(state)) if (event.who === 'cable' && startsToday(state, event)) postNotice(state, 'rivalNews', newsOf(event, state.city.name));
  mapTowns(state, (id) => {
    for (const event of rivalEvents(state)) if (event.who !== 'cable' && startsToday(state, event)) postNotice(state, 'rivalNews', newsOf(event, townName(state, id)));
    let left: Map<CabinetId, number> | null = null;
    for (const cabinet of state.network.cabinets) {
      if (cabinet.stage !== 'live' || !cableDownAt(state, cabinet.id)) continue;
      left ??= homesLeft(state);
      const homes = left.get(cabinet.id) ?? 0;
      if (homes < CABLE_DOWN_NEWS_HOMES) continue;
      postNotice(state, 'cableDown', `Cable is down around ${cornerName(state.city, cabinet.node)} this month: ${homes} homes there are quicker to switch.`, { cabinet: cabinet.id });
    }
  });
}
