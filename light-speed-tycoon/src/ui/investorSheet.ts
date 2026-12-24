// The investor (sim/investor.ts, sim/raising.ts): who owns the company and what
// a sale today would leave each of them, for the goal card in Milestones; and
// the window where an investor puts in more for a bigger part, to open another
// town. The game waits while that window is open: its figures are today's.

import { CPP_TARGET, INVESTOR_RETURN, RAISE_STEP, TOWN_OPEN_COST } from '../sim/balance';
import { BUYER_NAME, companyValue } from '../sim/buyout';
import { investedMoney, investorShare, splitSale, WHOLE_BPS, yearlyReturn } from '../sim/investor';
import type { SaleSplit } from '../sim/investor';
import { quoteRaise, raiseTerms } from '../sim/raising';
import type { RaiseTerms } from '../sim/raising';
import type { GameState } from '../sim/types';
import { faceEl } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, setText } from './dom';
import { formatMoney, formatNumber, formatPercent } from './format';
import { pic } from './glance';
import type { Toasts } from './overlays';
import type { GameSession } from './session';
import './investor.css';

/** What the investor wants, in words: "8% a year". */
export const WANTS = `${formatPercent(INVESTOR_RETURN)} a year`;

const wholePercent = (share: number): string => `${Math.round(share * 100)}%`;

export interface OwnersView {
  /** The investor's part, 0..1. */
  share: number;
  /** What they put in and want for it (the whole rule once there is something to sell); or that it is all the player's. */
  words: string;
  /** A sale today, or null while there is nothing to sell. */
  sale: { owner: string; investor: string } | null;
  /** How that compares with what they want; null without an investor or a sale. */
  verdict: { text: string; tone: 'good' | 'warn' } | null;
}

/** Who owns the company, and what a sale today would leave each. Pure. */
export function ownersView(state: GameState): OwnersView {
  const share = investorShare(state);
  const value = companyValue(state);
  const sale = value.price > 0 ? { owner: formatMoney(value.takeHome), investor: formatMoney(value.investor) } : null;
  if (share === 0) return { share, words: 'You started with your own savings. All of it is yours.', sale, verdict: null };
  return {
    share,
    words: sale
      ? `They put in ${formatMoney(investedMoney(state))}. When you sell they get their part, and never less than their money back plus ${WANTS}.`
      : `They put in ${formatMoney(investedMoney(state))} and want ${WANTS} when you sell.`,
    sale,
    verdict: sale ? saleVerdict(state, splitSale(state, value.net)) : null,
  };
}

function saleVerdict(state: GameState, split: SaleSplit): NonNullable<OwnersView['verdict']> {
  if (split.investor < split.promised) return { text: 'Today that would take all of it. Grow the company first.', tone: 'warn' };
  if (split.topUp > 0) return { text: `Their part alone is worth less than that today, so ${formatMoney(split.topUp)} of yours goes to them.`, tone: 'warn' };
  const rate = yearlyReturn(state, split.investor);
  return { text: rate === null ? 'Their part covers that today.' : `They would make ${formatPercent(rate)} a year today.`, tone: 'good' };
}

/** The investor's line in a sale: their part and the yearly return it makes them, or what they are promised when that is more. */
export function investorLine(state: Pick<GameState, 'investor' | 'day'>, net: number): string {
  const { investor, topUp } = splitSale(state, net);
  if (topUp > 0) return `Investor: money back plus ${WANTS}`;
  const rate = yearlyReturn(state, investor);
  return `Investor’s ${wholePercent(investorShare(state))}${rate === null ? '' : ` (${formatPercent(rate)} a year)`}`;
}

/** One bar in two parts: yours, and the investor's. */
export function ownersBar(share: number): HTMLElement {
  const yours = Math.round((1 - share) * 100);
  return el('span', { class: 'owners-bar' }, [
    el('span', { class: 'is-you', text: `You ${yours}%`, attrs: { style: `flex-grow:${yours}` } }),
    share > 0 ? el('span', { class: 'is-investor', text: `Investor ${100 - yours}%`, attrs: { style: `flex-grow:${100 - yours}` } }) : null,
  ]);
}

/** Who owns it, for the goal card; `raise` opens the terms when an investor would put in more. */
export function ownersEl(state: GameState, raise: () => void): HTMLElement {
  const view = ownersView(state);
  const terms = raiseTerms(state);
  const amount = (who: string, value: string) => el('div', {}, [el('small', { text: who }), el('b', { class: 'num', text: value })]);
  return el('section', { class: 'owners', attrs: { 'aria-label': 'Who owns the company', 'data-testid': 'owners' } }, [
    el('h4', { text: 'Who owns it' }),
    ownersBar(view.share),
    el('p', { text: view.words }),
    view.sale && view.share > 0 ? el('div', { class: 'owners-sale' }, [el('span', { text: 'If you sold today' }), amount('You keep', view.sale.owner), amount('Investor gets', view.sale.investor)]) : null,
    view.verdict ? el('p', { class: `owners-verdict is-${view.verdict.tone}` }, [pic(view.verdict.tone === 'good' ? 'check' : 'warn', 'pic-small'), view.verdict.text]) : null,
    // Nobody puts money into a company that is worth nothing yet.
    view.sale
      ? el('div', { class: 'owners-raise' }, [
          el('div', {}, [el('b', { text: 'Raise money to grow' }), el('small', { text: terms.ok ? `An investor would put in up to ${formatMoney(terms.max)}, for a part of the company.` : `${terms.reason}.` })]),
          terms.ok ? el('button', { class: 'btn sheet-primary', text: 'See the terms', attrs: { type: 'button', 'data-testid': 'owners-raise' }, on: { click: raise } }) : null,
        ])
      : null,
  ]);
}

export interface RaiseView {
  amount: string;
  /** The investor's part before and after, 0..1. */
  before: number;
  after: number;
  /** "50% of $2,869,000" and "33% of $4,319,000": the same money. */
  yoursNow: string;
  yoursAfter: string;
  /** What that comes to, today either way. */
  worth: string;
  /** What it does in the next town. */
  builds: string;
}

/** One amount on the slider, in words. Pure. */
export function raiseView(terms: RaiseTerms, amount: number): RaiseView {
  const quote = quoteRaise(terms, amount);
  const before = quote.ownsBps / WHOLE_BPS;
  const after = quote.afterBps / WHOLE_BPS;
  return {
    amount: formatMoney(amount),
    before,
    after,
    yoursNow: `${wholePercent(1 - before)} of ${formatMoney(terms.valuation)}`,
    yoursAfter: `${wholePercent(1 - after)} of ${formatMoney(terms.valuation + amount)}`,
    worth: formatMoney(Math.round((terms.valuation * (1 - before)) / 1000) * 1000),
    builds: `Opens another town (${formatMoney(TOWN_OPEN_COST)}) and builds past about ${formatNumber(Math.floor(quote.homes / 50) * 50)} homes there, at ${formatMoney(CPP_TARGET)} each.`,
  };
}

export interface RaiseLinks {
  /** The Towns window: where the money goes. */
  towns(): void;
}

export class RaiseSheet {
  private sheet: Sheet | null = null;

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly links: RaiseLinks,
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** Show today's terms and hold the clock; nothing while no investor would put money in. */
  open(): void {
    const { state } = this.session;
    const terms = raiseTerms(state);
    if (!terms.ok || this.isOpen) return;
    this.session.interrupt();
    const sheet = openSheet({
      title: 'Raise money to grow',
      className: 'raise',
      onClose: () => {
        if (this.sheet === sheet) this.sheet = null;
        this.session.resume();
      },
    });
    this.sheet = sheet;
    sheet.dialog.dataset['testid'] = 'raise';

    let amount = Math.round((terms.min + terms.max) / 2 / RAISE_STEP) * RAISE_STEP;
    const money = el('b', { class: 'num', attrs: { 'data-testid': 'raise-amount' } });
    const slider = el('input', {
      class: 'ideas-slider',
      attrs: { type: 'range', min: String(terms.min), max: String(terms.max), step: String(RAISE_STEP), 'aria-label': 'How much they put in', 'data-testid': 'raise-slider' },
      on: { input: () => draw(Number(slider.value)) },
    });
    const nudge = (by: number, name: string, glyph: string) => el('button', { class: 'btn ideas-nudge', text: glyph, attrs: { type: 'button', 'aria-label': name, title: name }, on: { click: () => draw(amount + by) } });
    const less = nudge(-RAISE_STEP, 'Take less', '−');
    const more = nudge(RAISE_STEP, 'Take more', '+');
    const after = el('div', { class: 'raise-bar' });
    const yoursAfter = el('span');
    const builds = el('p');
    const take = el('button', { class: 'btn sheet-primary', attrs: { type: 'button', 'data-testid': 'raise-take' }, on: { click: () => this.take(amount) } });
    const first = raiseView(terms, amount);
    const draw = (wanted: number) => {
      amount = Math.min(terms.max, Math.max(terms.min, wanted));
      const view = raiseView(terms, amount);
      setText(money, view.amount);
      slider.value = String(amount);
      slider.setAttribute('aria-valuetext', `${view.amount}, you keep ${wholePercent(1 - view.after)}`);
      slider.style.setProperty('--fill', `${terms.max > terms.min ? ((amount - terms.min) / (terms.max - terms.min)) * 100 : 100}%`);
      less.disabled = amount <= terms.min;
      more.disabled = amount >= terms.max;
      after.replaceChildren(ownersBar(view.after));
      setText(yoursAfter, view.yoursAfter);
      setText(builds, view.builds);
      setText(take, `Take ${view.amount}`);
    };
    const { offer } = state.buyout;
    sheet.body.append(
      el('div', { class: 'buyout-scene' }, [
        faceEl('accountant', 'explaining', 'face-big'),
        el('div', {}, [
          el('p', { class: 'buyout-who', text: `An investor values ${state.company.name} at` }),
          el('b', { class: 'buyout-price num', text: formatMoney(terms.valuation) }),
          el('p', { class: 'buyout-why', text: 'What a buyer would pay today, plus your cash, less your loans.' }),
        ]),
      ]),
      el('div', { class: 'ideas-spend', attrs: { role: 'group', 'aria-label': 'How much they put in' } }, [
        el('div', { class: 'ideas-spend-line' }, [el('span', { text: 'They put in' }), money, el('small', { class: 'cap', text: `up to ${formatMoney(terms.max)}` })]),
        el('div', { class: 'ideas-spend-line' }, [less, slider, more]),
      ]),
      el('div', { class: 'raise-owners' }, [
        el('div', { class: 'raise-owner' }, [el('b', { text: 'Now' }), el('div', { class: 'raise-bar' }, [ownersBar(first.before)]), el('small', { text: `Yours: ${first.yoursNow}` })]),
        el('div', { class: 'raise-owner', attrs: { 'data-testid': 'raise-after' } }, [el('b', { text: 'After' }), after, el('small', {}, ['Yours: ', yoursAfter])]),
        el('p', { text: `Your part is worth about ${first.worth} either way today. From here on you keep a smaller part of a company that can grow faster.` }),
      ]),
      el('ul', { class: 'raise-facts' }, [
        el('li', {}, [pic('house', 'pic-small'), builds]),
        el('li', {}, [pic('cash', 'pic-small'), el('p', { text: `They want their money back plus ${WANTS} when you sell. There is nothing to pay before that.` })]),
        el('li', {}, [pic('calendar', 'pic-small'), el('p', { text: 'A buyer wants every town lit, so the sale waits until the new town is too.' })]),
        offer ? el('li', { class: 'is-warn' }, [pic('warn', 'pic-small'), el('p', { text: `This turns down ${BUYER_NAME}’s offer of ${formatMoney(offer.price)}.` })]) : null,
      ]),
    );
    sheet.actions.append(el('button', { class: 'btn sheet-secondary', text: 'Not now', attrs: { type: 'button' }, on: { click: () => this.close() } }), take);
    draw(amount);
    sheet.dialog.querySelector<HTMLButtonElement>('.sheet-close')?.focus();
  }

  private take(amount: number): void {
    const result = this.session.dispatch({ type: 'raiseMoney', amount });
    if (!result.ok) {
      this.toasts.show(result.reason, false, undefined, { who: 'accountant', pic: 'stop', text: 'No deal' });
      return;
    }
    this.close();
    this.toasts.show(`Your investor put in ${formatMoney(amount)}. Pick the town to open with it.`, 'ok', undefined, { who: 'accountant', mood: 'delighted', pic: 'cash', text: `${formatMoney(amount)} to grow with` });
    this.links.towns();
  }
}
