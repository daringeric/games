// The investor (sim/investor.ts): who owns the company and what a sale today
// would leave each of them, for the goal card in Milestones, under what the
// company is worth, town by town; with the words about them that other windows
// share. Taking more of their money to open another town is one of the ways to
// pay in growSheet.ts.

import { companyValue } from '../sim/buyout';
import { investorShare, promisedMoney, splitSale, yearlyReturn } from '../sim/investor';
import type { SaleSplit } from '../sim/investor';
import { raiseTerms } from '../sim/raising';
import type { BuyoutExtraId, TownWorth } from '../sim/buyout';
import type { GameState } from '../sim/types';
import { CAST, faceEl } from './cast';
import { el } from './dom';
import { formatMoney, formatPercent, formatSignedMoney } from './format';
import { pic } from './glance';
import { byRate, putInWords, wantsWords, wholePercent } from './investorWords';
import './investor.css';

/** What each extra a buyer pays another year for is called once it is done. */
const DONE: Record<BuyoutExtraId, string> = { everyHome: 'every home lit', popular: 'many customers', happy: 'happy customers', region: 'a second town' };

export interface WorthRow {
  name: string;
  /** Where the figure comes from; '' when the name says it. */
  why: string;
  value: string;
  total?: boolean;
}

function whyWorth({ by, earnings, built }: TownWorth, years: number): string {
  if (by === 'earnings' && earnings > 0) return `Earns ${formatMoney(earnings)} a year, times ${years}`;
  return built > 0 ? 'What you have built there' : 'Nothing built yet';
}

/** What the company is worth today: every town, then the cash and the loans, down to what its owners share. Nothing until there is something built or earned. Pure. */
export function worthRows(state: GameState): WorthRow[] {
  const { towns, years, price, cash, debt, net } = companyValue(state);
  if (price <= 0) return [];
  return [
    ...towns.map((t) => ({ name: t.name, why: whyWorth(t, years), value: formatMoney(t.value) })),
    { name: 'Cash', why: '', value: formatSignedMoney(cash) },
    ...(debt > 0 ? [{ name: 'Loans', why: '', value: formatSignedMoney(-debt) }] : []),
    { name: 'Left for the owners', why: '', value: formatMoney(net), total: true },
  ];
}

/** Why buyers pay more years than the market alone would: a year for each extra done. '' when they do not. Pure. */
export function yearsWords(state: GameState): string {
  const { extras, paidEarnings, years } = companyValue(state);
  const done = extras.filter((e) => e.ok).map((e) => DONE[e.id]);
  if (done.length === 0 || paidEarnings <= 0) return '';
  const list = done.length === 1 ? done[0]! : `${done.slice(0, -1).join(', ')} and ${done.at(-1)!}`;
  return `${years} is the ${state.buyout.market.tenths / 10} buyers pay today, plus ${done.length === 1 ? 'one' : 'one each'} for ${list}.`;
}

/** The same as a sum, for the goal card. */
export function worthEl(state: GameState): HTMLElement | null {
  const rows = worthRows(state);
  if (rows.length === 0) return null;
  const years = yearsWords(state);
  return el('section', { class: 'worth', attrs: { 'aria-label': 'What the company is worth', 'data-testid': 'worth' } }, [
    el('h4', { text: 'What the company is worth' }),
    el('dl', {}, rows.map((row) => el('div', { class: row.total ? 'is-total' : '' }, [el('dt', { text: row.name }), el('dd', { class: 'num', text: row.value }), row.why ? el('dd', { class: 'worth-why', text: row.why }) : null]))),
    years ? el('p', { text: years }) : null,
  ]);
}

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
  const sale = value.earnings > 0 ? { owner: formatMoney(value.takeHome), investor: formatMoney(value.investor) } : null;
  if (share === 0) return { share, words: 'You started with your own savings. All of it is yours.', sale, verdict: null };
  return {
    share,
    words: sale
      ? `${CAST.investor.name} ${putInWords(state)}. When you sell, the investor gets ${wholePercent(share)}, and never less than ${formatMoney(promisedMoney(state))} as of today: the money back plus ${byRate(state).length > 1 ? 'those yearly returns' : wantsWords(state)}.`
      : `${CAST.investor.name} ${putInWords(state)}, expecting ${wantsWords(state)} at the exit.`,
    sale,
    verdict: sale ? saleVerdict(state, splitSale(state, value.net)) : null,
  };
}

function saleVerdict(state: GameState, split: SaleSplit): NonNullable<OwnersView['verdict']> {
  if (split.investor < split.promised) return { text: 'That exit leaves you empty-handed. Build more upside first.', tone: 'warn' };
  if (split.topUp > 0) return { text: `The investor’s ${wholePercent(investorShare(state))} is worth ${formatMoney(split.part)} today, less than the ${formatMoney(split.promised)} promised, so ${formatMoney(split.topUp)} of yours goes on top.`, tone: 'warn' };
  const rate = yearlyReturn(state, split.investor);
  return { text: rate === null ? 'The investor’s part covers that today.' : `Selling today makes ${CAST.investor.name} ${formatPercent(rate)} a year. Happy returns!`, tone: 'good' };
}

/** The investor's line in a sale: their part and the yearly return it makes them, or what they are promised when that is more. */
export function investorLine(state: Pick<GameState, 'investor' | 'day'>, net: number): string {
  const { investor, topUp, promised } = splitSale(state, net);
  if (investor < promised) return `Investor: all that’s left (promised ${formatMoney(promised)})`;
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
    el('h4', { text: 'Who owns the company' }),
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
