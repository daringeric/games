// Selling the company (sim/buyout.ts): the goal card in Milestones, with its
// three steps and what the company is worth today, and the offer itself: what
// the buyer pays, what is left after the loans, what buyers are paying these
// days, what would raise the next offer, what an investor would put in to
// grow instead, and the two answers. The game waits while an offer is open.

import { BUYOUT_AGAIN_DAYS, BUYOUT_FLOW_MONTHS, BUYOUT_MARKET_RANGE, BUYOUT_MARKET_TENTHS } from '../sim/balance';
import { BUYER_NAME, buyoutChecks, companyValue, marketTrend, offerWords, townHomes } from '../sim/buyout';
import { inTown, townName } from '../sim/region';
import type { BuyoutCheckId, BuyoutExtraId } from '../sim/buyout';
import { formatDate } from '../sim/calendar';
import { splitSale } from '../sim/investor';
import { raiseTerms } from '../sim/raising';
import type { GameState } from '../sim/types';
import { faceEl } from './cast';
import { confirmDialog, openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el } from './dom';
import { formatMoney, formatNumber, formatPercent, formatSignedMoney } from './format';
import { pic } from './glance';
import { investorLine, ownersEl, worthEl } from './investorSheet';
import type { Toasts } from './overlays';
import type { PictureId } from './pictures';
import type { GameSession } from './session';
import './buyout.css';

/** One line with a bar: a step to an offer, or something that raises it. */
export interface GoalRow {
  /** 'cost': the Towns window's own (townsPanel.ts). */
  id: BuyoutCheckId | BuyoutExtraId | 'cost';
  pic: PictureId;
  ok: boolean;
  name: string;
  /** Where it stands. */
  figure: string;
  /** What is left to do, or the rule. */
  note?: string;
  /** How far along, 0..1. */
  share: number;
}

/** The three steps to an offer. */
export function buyoutSteps(state: GameState): GoalRow[] {
  const { reports } = state.finance;
  const several = state.towns.length > 0;
  return buyoutChecks(state).map(({ id, ok, value, goal, town }): GoalRow => {
    switch (id) {
      case 'lit': {
        // With several towns: the one furthest behind.
        const homes = inTown(state, town ?? state.town, () => townHomes(state));
        const place = several ? `${townName(state, town ?? state.town)}: ` : '';
        const left = Math.max(0, Math.ceil(goal * homes.total) - homes.lit);
        return { id, pic: 'house', ok, name: several ? 'Light every town' : 'Light the town', figure: ok ? percentDown(value) : `${percentDown(value)} of ${formatPercent(goal)}`, note: ok ? `${place}${formatNumber(homes.lit)} of ${formatNumber(homes.total)} homes lit` : `${place}${formatNumber(left)} more ${left === 1 ? 'home' : 'homes'} to light`, share: Math.min(1, value / goal) };
      }
      case 'revenue':
        return { id, pic: 'people', ok, name: 'Bring in revenue', figure: `${formatMoney(value)}/mo`, note: ok ? 'Customers pay you every month' : 'Win your first customers', share: ok ? 1 : 0 };
      case 'cashFlow': {
        const short = reports.length < BUYOUT_FLOW_MONTHS;
        return { id, pic: 'cash', ok, name: 'Earn more than you spend', figure: `${formatSignedMoney(value)}/mo`, note: short ? `${reports.length} of ${BUYOUT_FLOW_MONTHS} month closes` : `Average of the last ${BUYOUT_FLOW_MONTHS} months, after loan payments. Building doesn’t count.`, share: ok ? 1 : short ? (value > 0 ? reports.length / BUYOUT_FLOW_MONTHS : 0) : paidShare(state, value) };
      }
    }
  });
}

/** A share as whole percent, rounded down: 79.9% is not yet 80%. */
const percentDown = (share: number): string => `${Math.floor(share * 100 + 1e-9)}%`;

/** How much of its costs the business covers, from the last close's revenue and the shortfall. */
function paidShare(state: GameState, perMonth: number): number {
  const revenue = state.finance.reports.at(-1)?.totals.revenue ?? 0;
  return perMonth >= 0 ? 0.99 : revenue / Math.max(1, revenue - perMonth);
}

/** What raises the next offer: each done is worth another year of earnings. */
export function buyoutExtras(state: GameState): GoalRow[] {
  const about: Record<BuyoutExtraId, { pic: PictureId; name(goal: string): string; now: string }> = {
    everyHome: { pic: 'house', name: () => 'Light every last home', now: 'lit' },
    popular: { pic: 'people', name: (goal) => `Sign up ${goal} of homes`, now: 'now' },
    happy: { pic: 'happy', name: (goal) => `Keep ${goal} of customers happy`, now: 'this year' },
    region: { pic: 'globe', name: () => 'Run a second town', now: '' },
  };
  return companyValue(state).extras.map(({ id, ok, value, goal }) => ({
    id,
    ok,
    pic: about[id].pic,
    name: about[id].name(formatPercent(goal)),
    figure: id === 'region' ? `${value} ${value === 1 ? 'town' : 'towns'}` : `${percentDown(value)} ${about[id].now}`,
    share: Math.min(1, value / goal),
  }));
}

export interface MarketView {
  /** "Low", "Normal" or "High", and which way it is going: "High, going down". */
  words: string;
  /** "10.4 times earnings" */
  figure: string;
  /** Where today stands between the lowest and the highest, 0..1. */
  at: number;
  tone: 'good' | 'plain' | 'bad';
}

/** What buyers pay these days. */
export function marketView(state: GameState): MarketView {
  const { tenths } = state.buyout.market;
  const { hot, steady, cold } = BUYOUT_MARKET_TENTHS;
  const [low, high] = BUYOUT_MARKET_RANGE;
  const level = tenths <= (cold + steady) / 2 ? 'Low' : tenths >= (hot + steady) / 2 ? 'High' : 'Normal';
  const trend = marketTrend(state);
  return {
    words: trend === 'flat' ? level : `${level}, going ${trend}`,
    figure: `${tenths / 10} times earnings`,
    at: (tenths - low) / (high - low),
    tone: level === 'High' ? 'good' : level === 'Low' ? 'bad' : 'plain',
  };
}

/** The market as a scale from low to high, with a needle at today. */
export function marketEl(state: GameState): HTMLElement {
  const m = marketView(state);
  return el('div', { class: `market is-${m.tone}`, attrs: { 'data-testid': 'buyout-market' } }, [
    el('span', { class: 'market-name', text: 'What buyers pay' }),
    el('b', { class: 'market-words', text: m.words }),
    el('span', { class: 'market-scale', attrs: { 'aria-hidden': 'true' } }, [el('i', { attrs: { style: `left:${(m.at * 100).toFixed(1)}%` } })]),
    el('small', { class: 'market-figure num', text: m.figure }),
  ]);
}

export interface SumLine {
  name: string;
  value: string;
  total?: boolean;
}

/** From the price to what the player walks away with; `state` as on the day of the sale. */
export function saleSum(state: Pick<GameState, 'investor' | 'day'>, sale: { price: number; cash: number; debt: number; investor: number; takeHome: number }): SumLine[] {
  return [
    { name: `${BUYER_NAME} pays`, value: formatMoney(sale.price) },
    { name: 'Your cash', value: formatSignedMoney(sale.cash) },
    ...(sale.debt > 0 ? [{ name: 'Loans paid off', value: formatSignedMoney(-sale.debt) }] : []),
    ...(sale.investor > 0 ? [{ name: investorLine(state, sale.price + sale.cash - sale.debt), value: formatSignedMoney(-sale.investor) }] : []),
    { name: 'You walk away with', value: formatMoney(sale.takeHome), total: true },
  ];
}

export function saleSumEl(lines: readonly SumLine[]): HTMLElement {
  return el('dl', { class: 'sale-sum' }, lines.map((line) => el('div', { class: line.total ? 'is-total' : '' }, [el('dt', { text: line.name }), el('dd', { class: 'num', text: line.value })])));
}

export function goalRowEl(row: GoalRow): HTMLElement {
  return el('li', { class: `goal-row${row.ok ? ' is-done' : ''}`, attrs: { 'data-goal': row.id } }, [
    pic(row.ok ? 'check' : row.pic, 'goal-pic', row.ok ? 'Done' : undefined),
    el('div', { class: 'goal-words' }, [el('b', { text: row.name }), row.note ? el('small', { text: row.note }) : null]),
    el('b', { class: 'goal-figure num', text: row.figure }),
    el('span', { class: 'goal-bar', attrs: { 'aria-hidden': 'true' } }, [el('i', { attrs: { style: `width:${(row.share * 100).toFixed(1)}%` } })]),
  ]);
}

/** The goal of the game, for the top of Milestones; `seeOffer` opens the offer when there is one, `raise` an investor's terms. */
export function goalCard(state: GameState, seeOffer: () => void, raise: () => void): HTMLElement {
  const { offer, nextDay } = state.buyout;
  const { price, earnings } = companyValue(state);
  const waiting = !offer && state.day < nextDay;
  const words = offer
    ? `${BUYER_NAME} is offering ${formatMoney(offer.price)}.`
    : waiting
      ? `${BUYER_NAME} may make a new offer after ${formatDate(nextDay)}.`
      : `Do these three and ${BUYER_NAME} makes an offer.`;
  return el('section', { class: 'goal-card', attrs: { 'aria-label': 'The goal: sell your company' } }, [
    el('div', { class: 'goal-head' }, [
      faceEl('banker', offer ? 'delighted' : 'explaining', 'face-big'),
      el('div', {}, [
        el('h3', { text: 'The goal: sell your company' }),
        el('p', {}, [words, price > 0 && !offer ? el('span', { class: 'goal-worth' }, [' Worth ', el('b', { class: 'num', text: formatMoney(price) }), ' today.']) : null]),
      ]),
    ]),
    el('ol', { class: 'goal-rows' }, buyoutSteps(state).map(goalRowEl)),
    // Nothing to sell yet: nothing to say about what it would fetch.
    earnings > 0 ? marketEl(state) : null,
    offer ? el('button', { class: 'btn sheet-primary goal-offer', text: 'See the offer', attrs: { type: 'button' }, on: { click: seeOffer } }) : null,
    worthEl(state),
    ownersEl(state, raise),
  ]);
}

export class BuyoutSheet {
  private sheet: Sheet | null = null;

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    /** An investor's terms (GrowSheet), which hold the clock in turn; false when they did not open. */
    private readonly raise: () => boolean,
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** Show the open offer and hold the clock; nothing without one. */
  open(): void {
    const state = this.session.state;
    const { offer } = state.buyout;
    if (!offer || state.gameOver || this.isOpen) return;
    let toTerms = false;
    const sheet = openSheet({
      title: 'An offer for your company',
      className: 'buyout',
      // An answer this big is never a stray click; closing only puts it off.
      backdropCloses: false,
      onClose: () => {
        if (this.sheet === sheet) this.sheet = null;
        // The terms take the offer's place.
        if (toTerms) this.raise();
      },
    });
    this.sheet = sheet;
    const value = companyValue(state);
    const { investor, owner } = splitSale(state, offer.price + value.cash - value.debt);
    const terms = raiseTerms(state);
    sheet.body.append(
      el('div', { class: 'buyout-scene' }, [
        faceEl('banker', 'delighted', 'face-big'),
        el('div', {}, [
          el('p', { class: 'buyout-who', text: `${BUYER_NAME} wants to buy ${state.company.name} for` }),
          el('b', { class: 'buyout-price num', text: formatMoney(offer.price) }),
          el('p', { class: 'buyout-why', text: `That is ${offerWords(offer)}.` }),
        ]),
      ]),
      saleSumEl(saleSum(state, { price: offer.price, cash: value.cash, debt: value.debt, investor, takeHome: owner })),
      ...(terms.ok
        ? [el('section', { class: 'buyout-raise' }, [
            el('h3', { text: 'Or keep it and grow' }),
            el('div', { class: 'raise-hint' }, [
              faceEl('investor', 'explaining'),
              el('p', { text: `“Why exit early? I’ll put up to ${formatMoney(terms.max)} behind you for a ${terms.ownsBps > 0 ? 'bigger ' : ''}stake. Let’s add another town to the portfolio.”` }),
              el('button', {
                class: 'btn sheet-secondary',
                text: 'See the terms',
                attrs: { type: 'button', 'data-testid': 'offer-raise' },
                on: {
                  click: () => {
                    toTerms = true;
                    this.close();
                  },
                },
              }),
            ]),
          ])]
        : []),
      el('section', { class: 'buyout-raise' }, [
        el('h3', { text: 'Or hold out for more' }),
        el('p', { text: 'The next offer could be higher or lower. It depends on what you earn, and on the market:' }),
        marketEl(state),
        el('p', { text: value.paidEarnings > 0 ? `Each of these adds a year of earnings (${formatMoney(value.paidEarnings)}):` : 'Each of these makes a year’s earnings worth more:' }),
        el('ul', { class: 'goal-rows' }, buyoutExtras(state).map(goalRowEl)),
      ]),
      el('p', { class: 'buyout-until' }, [pic('calendar', 'pic-small'), `Good until ${formatDate(offer.untilDay)}. Say no and they may be back in ${Math.round(BUYOUT_AGAIN_DAYS / 30)} months.`]),
    );
    const no = el('button', { class: 'btn sheet-secondary buyout-no', text: 'No, keep building', attrs: { type: 'button' }, on: { click: () => this.decline() } });
    const yes = el('button', { class: 'btn sheet-primary buyout-yes', text: 'Sell the company', attrs: { type: 'button' }, on: { click: () => void this.accept(offer.price, owner) } });
    sheet.actions.append(no, yes);
    // Start on the harmless close button: a Space meant for the clock must not answer.
    sheet.dialog.querySelector<HTMLButtonElement>('.sheet-close')?.focus();
  }

  private decline(): void {
    const result = this.session.dispatch({ type: 'declineBuyout' });
    this.close();
    if (result.ok) this.toasts.show(`You turned ${BUYER_NAME} down. They may be back after ${formatDate(this.session.state.buyout.nextDay)}.`, 'ok', undefined, { who: 'banker', mood: 'thinking', pic: 'cash', text: 'Declined. Bold move.' });
  }

  private async accept(price: number, owner: number): Promise<void> {
    const { company } = this.session.state;
    const yes = await confirmDialog({
      title: `Sell ${company.name}?`,
      detail: `${BUYER_NAME} takes over the company, and your game ends here as a win.`,
      facts: [{ pic: 'cash', value: formatMoney(price), cap: 'sale price', label: 'sale price' }, { pic: 'coin', value: formatMoney(owner), cap: 'for you', label: 'for you' }],
      who: 'banker',
      mood: 'delighted',
      confirmLabel: 'Sell and finish',
      cancelLabel: 'Not yet',
    });
    if (!yes) return;
    this.close();
    const result = this.session.dispatch({ type: 'acceptBuyout' });
    if (!result.ok) this.toasts.show(result.reason, false, undefined, { who: 'banker', pic: 'stop', text: 'Not sold' });
  }
}
