// What the Competition window says (competitionPanel.ts): each company's offer
// beside yours, what happened and what is rumored to come, and what you can do
// about it. The rules are rivals.ts; everything here reads the game and
// changes nothing.
//
// The future is a rumor on purpose: a year, never a date or a speed, so there
// is time to act on it without a timetable of the next ten years.

import { BUNDLE_MONTHS, BUNDLE_PAYOFF_COST, CABLE_PRICE_STEP, CABLE_PRICE_STEPS_MAX, INCUMBENT_PRICE, SUPPORT_LEVELS } from '../sim/balance';
import { dateOf } from '../sim/calendar';
import { whyNotSwitched } from '../sim/customers';
import { cableDownAt, cablePrice, homesByProvider, newcomerPlan, rivalEvents, rivalPlan } from '../sim/rivals';
import type { RivalEvent } from '../sim/rivals';
import type { GameState, PayoffQuote, RivalPlan } from '../sim/types';
import { roughMoney } from '../sim/sales';
import type { Mood } from './cast';
import { formatMoney, formatNumber, formatPercent, plural } from './format';
import type { PictureId } from './pictures';
import { providerRows } from './providers';
import type { ProviderRow } from './providers';

/** One company's line: what it sells, how many homes it has, and what it is like. */
export interface OfferRow extends ProviderRow {
  /** Dollars a month; yours is the cheapest plan you sell. Null: you sell nothing. */
  price: number | null;
  /** Yours: other plans cost more. */
  from: boolean;
  downMbps: number;
  upMbps: number;
  note: string;
}

const yearOf = (day: number) => dateOf(day).year;

const bothYears = `${formatNumber(BUNDLE_MONTHS / 12)}-year`;

/** Your plans in one line: the cheapest price, the fastest speeds. */
function yours(state: GameState): Pick<OfferRow, 'price' | 'from' | 'downMbps' | 'upMbps' | 'note'> {
  const offered = state.sales.pricing.tiers.filter((t) => t.offered);
  const price = offered.length > 0 ? Math.min(...offered.map((t) => t.price)) : null;
  return {
    price,
    from: offered.length > 1,
    downMbps: Math.max(0, ...offered.map((t) => t.downMbps)),
    upMbps: Math.max(0, ...offered.map((t) => t.upMbps)),
    note: `As fast up as down. ${SUPPORT_LEVELS[state.customers.supportLevel].name} support.`,
  };
}

function cableNote(state: GameState): string {
  const bundles = rivalEvents(state).some((e) => e.kind === 'bundles' && e.day <= state.day);
  const rising = cablePrice(state) < INCUMBENT_PRICE + CABLE_PRICE_STEPS_MAX * CABLE_PRICE_STEP;
  return `Poor support, and it goes down now and then.${bundles ? ` Sells ${bothYears} bundles.` : ''}${rising ? ' Costs more every January.' : ''}`;
}

/** You, cable, and whoever else sells in the town in view today. */
export function offerRows(state: GameState): OfferRow[] {
  const plain = (plan: RivalPlan) => ({ price: plan.price, from: false, downMbps: plan.downMbps, upMbps: plan.upMbps });
  const rows = new Map(providerRows(homesByProvider(state)).map((r) => [r.id, r]));
  const out: OfferRow[] = [{ ...rows.get('you')!, ...yours(state) }, { ...rows.get('cable')!, ...plain(rivalPlan(state, 'cable')!), note: cableNote(state) }];
  for (const [id, name, note] of [
    ['wireless', 'Wireless', 'Slow, but cheap and no contract. Homes that look at the price first like it.'],
    ['satellite', 'Satellite', 'Slow, but it reaches every home. It mostly wins the ones without your fiber.'],
  ] as const) {
    const plan = newcomerPlan(state, id);
    if (plan) out.push({ ...(rows.get(id) ?? { id, name, homes: 0, share: 0 }), ...plain(plan), note });
  }
  return out;
}

export interface NewsRow {
  key: string;
  when: string;
  text: string;
  pic: PictureId;
  /** It has not happened yet. */
  rumor: boolean;
}

/** "600 Mbps", "1 Gig": the words of the plans on the price list. */
export function speedWords(mbps: number): string {
  return mbps >= 1000 ? `${formatNumber(mbps / 1000)} Gig` : `${formatNumber(mbps)} Mbps`;
}

function past(event: RivalEvent): string {
  const speed = event.plan ? speedWords(event.plan.downMbps) : '';
  if (event.kind === 'bundles') return `Cable started to sell ${bothYears} bundles`;
  if (event.kind === 'faster') return `${event.who === 'cable' ? 'Cable' : 'Wireless'} went up to ${speed}`;
  return event.who === 'wireless' ? 'A wireless company came to town' : 'A satellite company came to town';
}

function rumor(event: RivalEvent): string {
  if (event.kind === 'bundles') return `Cable wants to tie homes to ${bothYears} bundles`;
  if (event.kind === 'faster') return `${event.who === 'cable' ? 'Cable' : 'Wireless'} is working on faster internet`;
  return event.who === 'wireless' ? 'A wireless company is looking at this town' : 'A satellite company is getting ready to launch';
}

const EVENT_PIC: Readonly<Record<RivalEvent['kind'], PictureId>> = { faster: 'solid', bundles: 'tv', arrives: 'globe' };

/** "This year", "Next year", "In about 3 years" */
function yearsAhead(state: GameState, day: number): string {
  const years = yearOf(day) - yearOf(state.day);
  return years <= 0 ? 'This year' : years === 1 ? 'Next year' : `In about ${years} years`;
}

/** The last `before` things rivals did and the next `after` they may do, oldest first. */
export function newsRows(state: GameState, before = 2, after = 2): NewsRow[] {
  const events = rivalEvents(state);
  // What happened before an older save's years began never did.
  const done = events.filter((e) => e.day <= state.day && e.day > state.rivals.since).slice(-before);
  const next = events.filter((e) => e.day > state.day).slice(0, after);
  const row = (e: RivalEvent, isRumor: boolean): NewsRow => ({
    key: `${e.who}-${e.kind}-${e.day}`,
    when: isRumor ? yearsAhead(state, e.day) : String(yearOf(e.day)),
    text: isRumor ? rumor(e) : past(e),
    pic: EVENT_PIC[e.kind],
    rumor: isRumor,
  });
  return [...done.map((e) => row(e, false)), ...next.map((e) => row(e, true))];
}

/** Whether cable sells its bundles by now: before that there is nothing to pay off. */
export function bundlesSold(state: GameState): boolean {
  return rivalEvents(state).some((e) => e.kind === 'bundles' && e.day <= state.day);
}

export interface PayoffLook {
  on: boolean;
  /** Homes on your lit streets that want your fiber and are tied to a cable bundle. */
  tied: number;
  /** One or two sentences: what it does, or why it does nothing now. */
  text: string;
}

export const PAYOFF_WHAT = `${formatMoney(BUNDLE_PAYOFF_COST)} for each home tied to a bundle, paid only when it switches to you`;

export function payoffLook(state: GameState, quote: PayoffQuote): PayoffLook {
  const { payoffs: on } = state.customers;
  const { tied } = whyNotSwitched(state).overall;
  if (!bundlesSold(state)) return { on, tied, text: `Cable sells no bundles yet, so there is nothing to pay off.` };
  if (tied === 0) return { on, tied, text: 'Nobody on your streets is tied to a bundle right now. It matters when you light new streets.' };
  const homes = Math.round(quote.homes);
  const who = `${plural(tied, 'home')} on your streets ${tied === 1 ? 'is' : 'are'} tied to a cable bundle.`;
  if (homes === 0) return { on, tied, text: `${who} Hardly any of them would switch this year anyway.` };
  const worth = Math.abs(quote.netValue) < 50 ? 'about breaks even' : quote.netValue > 0 ? `is worth about ${roughMoney(quote.netValue)}` : `costs about ${roughMoney(-quote.netValue)} more than it brings in`;
  return { on, tied, text: `${who} Paying off about ${formatNumber(homes)} of them over the next year ${worth}.` };
}

export type AnswerId = 'price' | 'support' | 'build';

/** Something to do about it, and the window that does it. */
export interface AnswerRow {
  id: AnswerId;
  pic: PictureId;
  title: string;
  text: string;
  button: string;
}

export function answerRows(state: GameState): AnswerRow[] {
  const mine = yours(state).price;
  const wireless = newcomerPlan(state, 'wireless');
  const cable = cablePrice(state);
  const price =
    mine === null
      ? 'You sell no plan right now.'
      : wireless
        ? mine > wireless.price
          ? `Your cheapest plan is ${formatMoney(mine)}. Wireless asks ${formatMoney(wireless.price)}.`
          : `Your cheapest plan is ${formatMoney(mine)}, no more than wireless asks.`
        : `Your cheapest plan is ${formatMoney(mine)}. Cable asks ${formatMoney(cable)}.`;
  const level = state.customers.supportLevel;
  return [
    { id: 'price', pic: 'tag', title: 'Sell a cheaper plan', text: price, button: 'Prices' },
    { id: 'support', pic: 'headset', title: 'Pick up the phone', text: level === 'great' ? 'You have the best support there is. It wins homes when cable goes down.' : 'Better support wins more homes when cable goes down.', button: 'Support' },
    { id: 'build', pic: 'digger', title: 'Get there first', text: 'Homes on streets you light early are free to switch. Later, more are tied to a bundle.', button: 'Build' },
  ];
}

/** Rex, about how the town splits up. */
export function rexSays(state: GameState): { mood: Mood; text: string } {
  const rows = offerRows(state);
  const [you, cable] = rows as [OfferRow, OfferRow];
  const newcomers = rows.slice(2).reduce((n, r) => n + r.homes, 0);
  if (you.homes === 0) return { mood: 'delighted', text: `${formatNumber(cable.homes)} homes in ${state.city.name}, all tuned to me. Copper is king, kid.` };
  if (you.homes > cable.homes) return { mood: 'alarmed', text: 'You’re outselling me in my own town?! We’ve got crossed wires here!' };
  if (state.network.cabinets.some((c) => c.stage === 'live' && cableDownAt(state, c.id))) return { mood: 'worried', text: 'Outage? Please, just a routine 9-to-5 service window!' };
  if (state.customers.payoffs && whyNotSwitched(state).overall.tied > 0) return { mood: 'worried', text: 'Buying out my bundles?! Who respects fine print anymore?!' };
  if (state.sales.incumbentPromos.some((p) => state.day < p.endDay && !p.answered)) return { mood: 'delighted', text: 'Like my neighborhood special? Wait till the intro rate expires!' };
  if (newcomers > you.homes) return { mood: 'worried', text: 'Fiber, wireless, satellites: who invited all this static to my town?' };
  if (cable.share < 0.6) return { mood: 'thinking', text: `Down to ${formatPercent(cable.share)} of town? Relax, my best fine print is still warming up.` };
  return { mood: 'delighted', text: `${formatPercent(cable.share)} of town still pays my fees. Don’t touch that dial!` };
}
