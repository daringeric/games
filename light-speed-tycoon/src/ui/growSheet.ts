// Opening another town: which one, and the three ways to pay for it (sim/
// paying.ts), side by side: the company's own cash, a bank loan, or an
// investor's money. Each says what it brings and what it costs; the one
// picked shows the rest below, with a slider for how much. The game waits
// while the window is open: its figures are today's.

import { BANK_PREFILL_HEADROOM, CPP_TARGET, TOWN_OPEN_COST, TOWN_SITE_PER_MONTH } from '../sim/balance';
import { BUYER_NAME } from '../sim/buyout';
import { covenantsWithin, quoteTermLoan } from '../sim/debt';
import { investorShare, promisedMoney, WHOLE_BPS } from '../sim/investor';
import { leftToBuild, payTerms, TOWN_LOAN_YEARS } from '../sim/paying';
import type { PayTerms, PayWay } from '../sim/paying';
import { quoteRaise, raiseTerms } from '../sim/raising';
import type { RaiseTerms } from '../sim/raising';
import { homesIn, neighborCity, openTownIds, quoteTown } from '../sim/towns';
import type { Command, GameState } from '../sim/types';
import { plainRate } from './bankPanel';
import { CAST, faceEl } from './cast';
import type { CastId } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, setText } from './dom';
import { formatMoney, formatNumber } from './format';
import { pic } from './glance';
import { ownersBar } from './investorSheet';
import { everyTown, keepWords, rateWords, wholePercent } from './investorWords';
import type { Toasts } from './overlays';
import type { PictureId } from './pictures';
import type { GameSession } from './session';
import { backing } from './suggestions';
import { NEIGHBOR_SIZE } from './townsPanel';
import './investor.css';

const WAY_FACE = { cash: 'accountant', loan: 'banker', investor: 'investor' } as const;

/** One way to pay, as its card. */
export interface WayView {
  way: PayWay;
  ok: boolean;
  name: string;
  /** "$80,580", or empty when it cannot pay. */
  figure: string;
  /** What it costs, or why not. */
  note: string;
}

/** A card of the three, at `amount` (nothing for cash). Pure. */
export function wayView(state: GameState, terms: PayTerms, amount: number): WayView {
  const share = investorShare(state);
  const { way, ok } = terms;
  const name = way === 'cash' ? 'Your own cash' : way === 'loan' ? 'A bank loan' : `${CAST.investor.name}, ${share > 0 ? 'your' : 'an'} investor`;
  if (!ok) return { way, ok, name, figure: '', note: `${terms.reason}.` };
  if (way === 'cash') return { way, ok, name, figure: formatMoney(state.finance.cash), note: `Nothing to pay back. ${keepWords(share)}` };
  if (way === 'loan') {
    const { payment, totalInterest } = quoteTermLoan(state, amount, TOWN_LOAN_YEARS);
    return { way, ok, name, figure: formatMoney(amount), note: `${formatMoney(payment)} a month for ${TOWN_LOAN_YEARS} years, ${formatMoney(amount + totalInterest)} in all. ${keepWords(share)}` };
  }
  const quote = quoteRaise(raiseTerms(state), amount);
  return { way, ok, name, figure: formatMoney(amount), note: `Nothing to pay each month. ${rateWords(quote.returnBps)} when you sell. You keep ${wholePercent(1 - quote.afterBps / WHOLE_BPS)}, not ${wholePercent(1 - share)}.` };
}

/** What the money does there: "Opens Elmford ($100,000) and leaves $830,000 to build with: past about 800 homes." Thin when that is hardly a street. Pure. */
export function buildsWords(state: GameState, name: string, money: number): { text: string; thin: boolean } {
  const left = leftToBuild(state, money);
  const homes = Math.floor(left / CPP_TARGET / 50) * 50;
  const opens = `Opens ${name} (${formatMoney(TOWN_OPEN_COST)})`;
  if (left <= 0) return { text: `${opens}, with nothing left to build with yet.`, thin: true };
  if (homes < 50) return { text: `${opens} and leaves ${formatMoney(left)} to build with: only a street or two.`, thin: true };
  return { text: `${opens} and leaves ${formatMoney(left)} to build with: past about ${formatNumber(homes)} homes, at ${formatMoney(CPP_TARGET)} each.`, thin: false };
}

/** What the investor is promised on `amount` after `years`. */
export const promisedAfter = (amount: number, returnBps: number, years: number): number =>
  promisedMoney({ day: years * 365, investor: { rounds: [{ day: 0, amount, valuation: 0, ownsBps: 0, returnBps }] } });

/** What each amount costs, one step a rate: "8% a year", "Up to 25%" of the company's value, "$2,400,000". Pure. */
export const rateSteps = ({ rates, valuation }: Pick<RaiseTerms, 'rates' | 'valuation'>): { bps: number; part: string; amount: string }[] =>
  rates.map(({ bps, upTo }) => ({ bps, part: `Up to ${wholePercent(upTo / valuation)}`, amount: formatMoney(upTo) }));

/** What the bank would want for the same money, or that it would not lend as much. Pure. */
export function bankInstead(state: GameState, amount: number): string {
  const [, loan] = payTerms(state);
  if (!loan.ok) return 'The bank would not lend you anything for it today.';
  if (amount > loan.max) return `The bank would lend you ${formatMoney(loan.max)} at most.`;
  return `The bank would want ${formatMoney(quoteTermLoan(state, amount, TOWN_LOAN_YEARS).payment)} a month for the same money.`;
}

/** The commands that bring the money and open the town. */
export function growCommands(way: PayWay, amount: number, town: number): Command[] {
  const open: Command = { type: 'openTown', town };
  if (way === 'loan') return [{ type: 'takeTermLoan', amount, termYears: TOWN_LOAN_YEARS }, open];
  if (way === 'investor') return [{ type: 'raiseMoney', amount }, open];
  return [open];
}

export interface GrowStart {
  /** The town picked in the Towns window; the smallest when none was. */
  town?: number;
  /** The way to show first; else the first that can pay. */
  way?: PayWay;
}

export class GrowSheet {
  private sheet: Sheet | null = null;

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** Show the ways to pay today and hold the clock; nothing while there is no town to open or no way to pay for one. True when it is on screen. */
  open(start: GrowStart = {}): boolean {
    const { state } = this.session;
    const towns = openTownIds(state).map((id) => ({ id, city: neighborCity(state, id) }));
    const ways = payTerms(state);
    const able = ways.filter((w) => w.ok);
    const [firstTown] = towns;
    const [firstWay] = able;
    if (this.isOpen) return true;
    if (!firstTown || !firstWay) return false;
    let town = towns.find((t) => t.id === start.town) ?? firstTown;
    let terms = able.find((w) => w.way === start.way) ?? firstWay;
    const amounts = new Map<PayWay, number>(ways.map((w) => [w.way, w.start]));
    const amountOf = (way: PayWay) => amounts.get(way) ?? 0;

    this.session.interrupt();
    const sheet = openSheet({
      title: 'Open another town',
      className: 'grow',
      onClose: () => {
        if (this.sheet === sheet) this.sheet = null;
        this.session.resume();
      },
    });
    this.sheet = sheet;
    sheet.dialog.dataset['testid'] = 'grow';

    const radio = (name: string, value: string, checked: boolean, pick: () => void) =>
      el('input', { attrs: { type: 'radio', name, value, ...(checked ? { checked: '' } : {}) }, on: { change: pick } });
    // Beside the buttons, so it is on screen wherever the window is scrolled to: a toast would be behind it.
    const said = el('div', { class: 'grow-said', attrs: { role: 'status', 'data-testid': 'grow-said' } });
    const tell = (who: CastId, text: string) => said.replaceChildren(faceEl(who, 'thinking'), el('p', { text }));
    const places = el('fieldset', { class: 'grow-towns' }, [
      el('legend', { text: 'Which town?' }),
      ...towns.map((t) =>
        el('label', { class: 'grow-pick' }, [
          radio('grow-town', String(t.id), t === town, () => {
            town = t;
            draw();
          }),
          el('b', { text: t.city.name }),
          el('small', { text: `${NEIGHBOR_SIZE[t.id] ?? ''}, ${formatNumber(Math.round(homesIn(t.city, state.day) / 50) * 50)} homes` }),
        ]),
      ),
    ]);
    const cards = new Map(
      ways.map((w) => {
        const figure = el('b', { class: 'num' });
        const note = el('small');
        const input = radio('grow-way', w.way, w === terms, () => {
          terms = w;
          draw();
        });
        input.disabled = !w.ok;
        const root = el('label', { class: `grow-pick grow-way${w.ok ? '' : ' is-off'}`, attrs: { 'data-way': w.way } }, [
          input,
          faceEl(WAY_FACE[w.way], w.ok ? 'friendly' : 'thinking'),
          el('span', { class: 'grow-way-name', text: wayView(state, w, w.start).name }),
          figure,
          note,
        ]);
        // Tapped while Preston cannot: what it still takes, in Preston's own words.
        if (!w.ok && w.way === 'investor') root.addEventListener('click', () => tell('investor', backing(state, raiseTerms(state))));
        return [w, { root, figure, note }] as const;
      }),
    );
    const money = el('b', { class: 'num', attrs: { 'data-testid': 'grow-amount' } });
    const upTo = el('small', { class: 'cap' });
    const slider = el('input', { class: 'ideas-slider', attrs: { type: 'range', 'aria-label': 'How much', 'data-testid': 'grow-slider' }, on: { input: () => move(Number(slider.value)) } });
    const nudge = (by: number, name: string, glyph: string) =>
      el('button', { class: 'btn ideas-nudge', text: glyph, attrs: { type: 'button', 'aria-label': name, title: name }, on: { click: () => move(amountOf(terms.way) + by * terms.step) } });
    const less = nudge(-1, 'Take less', '−');
    const more = nudge(1, 'Take more', '+');
    const spend = el('div', { class: 'ideas-spend', attrs: { role: 'group', 'aria-label': 'How much' } }, [
      el('div', { class: 'ideas-spend-line' }, [el('span', { text: 'How much' }), money, upTo]),
      el('div', { class: 'ideas-spend-line' }, [less, slider, more]),
    ]);
    const deal = el('div', { class: 'grow-deal', attrs: { 'data-testid': 'grow-deal' } });
    const go = el('button', { class: 'btn sheet-primary', attrs: { type: 'button', 'data-testid': 'grow-go' }, on: { click: () => this.go(state, terms.way, amountOf(terms.way), town.id, town.city.name, (reason) => tell('engineer', `${reason}.`)) } });

    const move = (wanted: number) => {
      amounts.set(terms.way, Math.min(terms.max, Math.max(terms.min, wanted)));
      draw();
    };
    const draw = () => {
      said.replaceChildren();
      const { way } = terms;
      const amount = amountOf(way);
      for (const [w, dom] of cards) {
        const view = wayView(state, w, amountOf(w.way));
        setText(dom.figure, view.figure);
        setText(dom.note, view.note);
      }
      spend.hidden = way === 'cash';
      if (way !== 'cash') {
        setText(money, formatMoney(amount));
        setText(upTo, `up to ${formatMoney(terms.max)}`);
        slider.min = String(terms.min);
        slider.max = String(terms.max);
        slider.step = String(terms.step);
        slider.value = String(amount);
        slider.setAttribute('aria-valuetext', formatMoney(amount));
        slider.style.setProperty('--fill', `${terms.max > terms.min ? ((amount - terms.min) / (terms.max - terms.min)) * 100 : 100}%`);
        less.disabled = amount <= terms.min;
        more.disabled = amount >= terms.max;
      }
      deal.replaceChildren(...dealEl(state, way, amount, town.city.name));
      setText(go, way === 'cash' ? `Open ${town.city.name}` : `${way === 'loan' ? 'Borrow' : 'Take'} ${formatMoney(amount)} and open`);
    };

    const payWays = el('fieldset', { class: 'grow-ways' }, [el('legend', { text: 'How do you want to pay?' }), ...[...cards.values()].map((c) => c.root)]);
    sheet.body.append(
      el('div', { class: 'grow-host' }, [
        faceEl('engineer', 'delighted', 'face-lg'),
        el('p', { text: `Fresh town, fresh blueprints! A new CO runs ${formatMoney(TOWN_OPEN_COST)} up front and ${formatMoney(TOWN_SITE_PER_MONTH)}/mo—we’ll break ground there while ${state.towns.length > 0 ? 'your other towns stay' : `${state.city.name} stays`} lit.` }),
      ]),
      ...(towns.length > 1 ? [places] : []),
      payWays,
      spend,
      deal,
    );
    sheet.actions.append(said, el('button', { class: 'btn sheet-secondary', text: 'Not yet', attrs: { type: 'button' }, on: { click: () => this.close() } }), go);
    draw();
    sheet.dialog.querySelector<HTMLButtonElement>('.sheet-close')?.focus();
    // Asked about one way to pay: on a small screen, start there.
    if (start.way) payWays.scrollIntoView({ block: 'start' });
    return true;
  }

  private go(state: GameState, way: PayWay, amount: number, town: number, name: string, refuse: (reason: string) => void): void {
    // Another game may have come into play meanwhile.
    if (state !== this.session.state) return this.close();
    // Never take the money for a town that would not open.
    const quote = quoteTown(state, town, amount);
    if (!quote.ok) return refuse(quote.reasons.join('; '));
    for (const command of growCommands(way, amount, town)) {
      const result = this.session.dispatch(command);
      if (!result.ok) return refuse(result.reason);
    }
    this.close();
    if (way === 'investor') {
      this.toasts.show(`Wired ${formatMoney(amount)} and added ${name} to the portfolio. Now let’s make it pay!`, 'ok', undefined, { who: 'investor', mood: 'delighted', pic: 'cash', text: 'Deal closed! Time to scale' });
      return;
    }
    this.toasts.show(`Welcome to ${name}! Your new CO is powered up—let’s get in the trenches and light the first blocks.`, 'ok', undefined, { who: 'engineer', mood: 'delighted', pic: 'co', text: `${name} is open` });
  }
}

const factEl = (what: PictureId, text: string, warn = false): HTMLElement => el('li', warn ? { class: 'is-warn' } : {}, [pic(warn ? 'warn' : what, 'pic-small'), el('p', { text })]);

/** What the way picked means, at `amount`. */
function dealEl(state: GameState, way: PayWay, amount: number, name: string): HTMLElement[] {
  const builds = buildsWords(state, name, amount);
  const facts = [factEl('house', builds.text, builds.thin)];
  const out: HTMLElement[] = [];
  if (way === 'loan') {
    const quote = quoteTermLoan(state, amount, TOWN_LOAN_YEARS);
    facts.push(factEl('bank', `${formatMoney(quote.payment)} a month from next month, at ${plainRate(quote.rate.effectiveRateBps)}. Over ${TOWN_LOAN_YEARS} years that is ${formatMoney(quote.totalInterest)} in interest.`));
    if (!covenantsWithin(quote.after, BANK_PREFILL_HEADROOM)) facts.push(factEl('warn', 'That stretches my limits. One weak month and I’ll have to lock the vault.', true));
  }
  if (way === 'investor') {
    const terms = raiseTerms(state);
    const quote = quoteRaise(terms, amount);
    const [before, after] = [quote.ownsBps / WHOLE_BPS, quote.afterBps / WHOLE_BPS];
    const owner = (when: string, share: number, worth: number) =>
      el('div', { class: 'raise-owner', attrs: { 'data-testid': `grow-${when.toLowerCase()}` } }, [el('b', { text: when }), ownersBar(share), el('small', { text: `Yours: ${wholePercent(1 - share)} of ${formatMoney(worth)}` })]);
    out.push(
      el('p', { class: 'grow-rates-by', text: 'What it costs, by share of the company’s value:' }),
      el('ol', { class: 'grow-rates', attrs: { 'aria-label': 'What the investor wants on it when you sell', 'data-testid': 'grow-rates' } }, rateSteps(terms).map((r) => {
        const on = r.bps === quote.returnBps;
        return el('li', { class: on ? 'is-on' : '', attrs: on ? { 'aria-current': 'true' } : {} }, [el('b', { class: 'num', text: rateWords(r.bps) }), el('small', { text: r.part }), el('small', { class: 'num', text: r.amount })]);
      })),
      el('div', { class: 'raise-owners' }, [
        owner('Now', before, terms.valuation),
        owner('After', after, terms.valuation + amount),
        el('p', { text: `${CAST.investor.name} values ${state.company.name} at ${formatMoney(terms.valuation)}: ${state.towns.length > 0 ? `${everyTown(state)}, with what you have built there` : 'what a buyer would pay today'}, plus your cash, less your loans.` }),
      ]),
    );
    facts.push(factEl('cash', `Nothing to pay until you sell. Then the investor gets that part, and never less than the money back plus ${rateWords(quote.returnBps)}: ${formatMoney(promisedAfter(amount, quote.returnBps, 5))} after 5 years.`));
    facts.push(factEl('bank', bankInstead(state, amount)));
  }
  facts.push(factEl('calendar', `Buyers want every town lit, so the next offer waits until ${name} is too.`));
  const { offer } = state.buyout;
  if (way === 'investor' && offer) facts.push(factEl('warn', `This turns down ${BUYER_NAME}’s offer of ${formatMoney(offer.price)}.`, true));
  return [...out, el('ul', { class: 'raise-facts' }, facts)];
}
