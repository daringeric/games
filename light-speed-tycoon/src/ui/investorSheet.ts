// The investor (sim/investor.ts): who owns the company and what a sale today
// would leave each of them, for the goal card in Milestones, with the words
// about them that other windows share. Taking more of their money to open
// another town is one of the ways to pay in growSheet.ts.

import { companyValue } from '../sim/buyout';
import { investorShare, splitSale, yearlyReturn } from '../sim/investor';
import type { SaleSplit } from '../sim/investor';
import { raiseTerms } from '../sim/raising';
import type { GameState } from '../sim/types';
import { CAST, faceEl } from './cast';
import { el } from './dom';
import { formatMoney, formatPercent } from './format';
import { pic } from './glance';
import { byRate, putIn, wantsWords, wholePercent } from './investorWords';
import './investor.css';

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
      ? `${CAST.investor.name} put in ${putIn(state)}. When you sell, the investor gets that part, and never less than the money back plus ${byRate(state).length > 1 ? 'that' : wantsWords(state)}.`
      : `${CAST.investor.name} put in ${putIn(state)} and wants ${wantsWords(state)} when you sell.`,
    sale,
    verdict: sale ? saleVerdict(state, splitSale(state, value.net)) : null,
  };
}

function saleVerdict(state: GameState, split: SaleSplit): NonNullable<OwnersView['verdict']> {
  if (split.investor < split.promised) return { text: 'Today that would take all of it. Grow the company first.', tone: 'warn' };
  if (split.topUp > 0) return { text: `The investor’s part alone is worth less than that today, so ${formatMoney(split.topUp)} of yours goes on top.`, tone: 'warn' };
  const rate = yearlyReturn(state, split.investor);
  return { text: rate === null ? 'The part covers that today.' : `A sale today would make ${CAST.investor.name} ${formatPercent(rate)} a year.`, tone: 'good' };
}

/** The investor's line in a sale: their part and the yearly return it makes them, or what they are promised when that is more. */
export function investorLine(state: Pick<GameState, 'investor' | 'day'>, net: number): string {
  const { investor, topUp } = splitSale(state, net);
  if (topUp > 0) return `Investor: money back plus ${wantsWords(state)}`;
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
    el('div', { class: 'owners-who' }, [view.share > 0 ? faceEl('investor', view.verdict?.tone === 'good' ? 'delighted' : view.verdict ? 'thinking' : 'friendly') : null, el('p', { text: view.words })]),
    view.sale && view.share > 0 ? el('div', { class: 'owners-sale' }, [el('span', { text: 'If you sold today' }), amount('You keep', view.sale.owner), amount('Investor gets', view.sale.investor)]) : null,
    view.verdict ? el('p', { class: `owners-verdict is-${view.verdict.tone}` }, [pic(view.verdict.tone === 'good' ? 'check' : 'warn', 'pic-small'), view.verdict.text]) : null,
    // Nobody puts money into a company that is worth nothing yet.
    view.sale
      ? el('div', { class: 'owners-raise' }, [
          el('div', {}, [el('b', { text: 'Raise money to grow' }), el('small', { text: terms.ok ? `${CAST.investor.name} would put in up to ${formatMoney(terms.max)}, for a ${view.share > 0 ? 'bigger ' : ''}part of the company.` : `${terms.reason}.` })]),
          terms.ok ? el('button', { class: 'btn sheet-primary', text: 'See the terms', attrs: { type: 'button', 'data-testid': 'owners-raise' }, on: { click: raise } }) : null,
        ])
      : null,
  ]);
}
