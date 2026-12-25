// The end of the game: the company ran out of cash or defaulted on its loans,
// or the player sold it, which wins. The save
// is finished (the sim rejects every command and the day is frozen); offer a
// way on: load the last manual save, start a new town, or export this one.
// A face and the figures say how it ended; the whole story is behind the "?".
//
// Owner: ui-economy workstream.

import { BUYER_NAME, townHomes } from '../sim/buyout';
import { investedMoney } from '../sim/investor';
import { MILESTONES } from '../sim/milestones';
import { sumTowns } from '../sim/region';
import { subscriberUnits } from '../sim/sales';
import type { GameOver, GameOverReason, GameState } from '../sim/types';
import { dateOf } from '../sim/calendar';
import { saleSum, saleSumEl } from './buyoutSheet';
import { faceEl } from './cast';
import { explain, openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, icon } from './dom';
import { formatMoney, formatNumber, formatPercent, plural } from './format';
import { factEl } from './glance';
import type { Fact } from './glance';
import { ICONS } from './icons';

export interface GameOverActions {
  /** Present only when a manual save exists. */
  loadLastSave?: () => void;
  startNewTown(): void;
  exportGame(): void;
  /** Tell friends about the sale (shareSale.ts). */
  shareSale(): void;
}

/** The dialog's subtitle: how the company ended (round 4b: by its name, GameState.company.name). */
export function gameOverSubtitle(reason: GameOverReason, companyName: string): string {
  if (reason === 'sold') return `${BUYER_NAME} is taking over ${companyName}.`;
  return reason === 'default' ? `${companyName} has defaulted on its loans.` : `${companyName} has gone bankrupt.`;
}

/** How it ended, in figures: the cash left (when given), how long the company lasted, and what an investor lost with it. */
export function gameOverFacts(over: GameOver, cash?: number, invested = 0): Fact[] {
  const start = dateOf(0);
  const end = dateOf(over.day);
  const months = (end.year - start.year) * 12 + end.month - start.month;
  const facts: Fact[] = [{ pic: 'calendar', value: plural(months, 'month'), cap: 'in business', label: 'in business' }];
  if (cash !== undefined) facts.unshift({ pic: 'cash', value: formatMoney(cash), cap: 'cash at end', label: 'in cash at the end', tone: cash < 0 ? 'bad' : 'plain' });
  if (invested > 0) facts.push({ pic: 'coin', value: formatMoney(invested), cap: 'investor’s loss', label: 'investor’s loss', tone: 'bad' });
  return facts;
}

/** How long the company lasted: "8 years", or "Under a year". */
export function yearsInBusiness(state: GameState): string {
  const [start, end] = [dateOf(0), dateOf(state.gameOver?.day ?? state.day)];
  const years = Math.floor(end.year - start.year + (end.month - start.month) / 12);
  return years > 0 ? plural(years, 'year') : 'Under a year';
}

/** The company you built, on the day you sold it. */
export function soldFacts(state: GameState): Fact[] {
  const lit = sumTowns(state, (s) => townHomes(s).lit);
  const share = lit / Math.max(1, sumTowns(state, (s) => townHomes(s).total));
  const customers = sumTowns(state, subscriberUnits);
  const last = state.finance.reports.at(-1);
  const rated = last?.customers ? last.customers.happy + last.customers.okay + last.customers.unhappy : 0;
  return [
    { pic: 'calendar', value: yearsInBusiness(state), cap: 'in business', label: 'in business' },
    { pic: 'house', value: formatNumber(lit), cap: 'homes lit', label: `homes lit, ${formatPercent(share)} of ${state.towns.length > 0 ? 'your towns' : 'the town'}` },
    { pic: 'people', value: formatNumber(customers), cap: 'customers', label: 'customers' },
    { pic: 'coin', value: formatMoney(last?.totals.revenue ?? 0), cap: 'a month', label: 'of revenue in the last month' },
    ...(last?.customers && rated > 0 ? [{ pic: 'happy', value: formatPercent(last.customers.happy / rated), cap: 'happy customers', label: 'of customers are happy' } as const] : []),
    { pic: 'trophy', value: `${state.milestones.length}/${MILESTONES.length}`, cap: 'milestones', label: 'milestones earned' },
  ];
}

const TEAM = ['crew', 'accountant', 'engineer', 'banker', 'care'] as const;

export class GameOverDialog {
  private sheet: Sheet | null = null;

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** Show (or refresh) the dialog for this ending. */
  show(over: GameOver, state: GameState, actions: GameOverActions): void {
    this.close();
    const { sale } = over;
    const sheet = openSheet({
      title: sale ? 'You sold the company!' : 'Game over',
      subtitle: gameOverSubtitle(over.reason, state.company.name),
      className: sale ? 'game-over is-sold' : 'game-over',
      // Esc and the close button leave the frozen town on screen; the menu still offers load, new and export.
      backdropCloses: false,
      onClose: () => {
        if (this.sheet === sheet) this.sheet = null;
      },
    });
    this.sheet = sheet;
    if (sale) {
      sheet.body.append(
        el('div', { class: 'sold-team' }, [...TEAM, ...(sale.investor > 0 ? (['investor'] as const) : [])].map((who) => faceEl(who, 'delighted', 'face-big'))),
        saleSumEl(saleSum(state, sale)),
        el('button', { class: 'btn sold-share', attrs: { type: 'button' }, on: { click: () => actions.shareSale() } }, [icon(ICONS.share), 'Share your sale']),
        el('div', { class: 'sold-facts' }, soldFacts(state).map(factEl)),
      );
    } else this.explainEnd(sheet, over, state);
    const button = (label: string, cls: string, run: () => void) =>
      el('button', { class: `btn ${cls}`, text: label, attrs: { type: 'button' }, on: { click: run } });
    const exportButton = button('Export', 'sheet-secondary', () => actions.exportGame());
    const buttons = [exportButton];
    if (actions.loadLastSave) {
      const load = actions.loadLastSave;
      buttons.push(button('Load last save', 'sheet-secondary', () => load()));
    }
    const fresh = button('Start a new town', 'sheet-primary', () => actions.startNewTown());
    buttons.push(fresh);
    sheet.actions.append(...buttons);
    // Start on the harmless close button: a Space meant for the clock must not start a new town.
    sheet.dialog.querySelector<HTMLButtonElement>('.sheet-close')?.focus();
  }

  /** Bankrupt or defaulted: who says so, the figures, and the story behind the "?". */
  private explainEnd(sheet: Sheet, over: GameOver, state: GameState): void {
    const about = explain('the end', [
      el('p', { text: over.message }),
      el('p', { text: 'This town is finished: the clock has stopped and nothing more can be built.' }),
    ]);
    sheet.body.append(
      el('div', { class: 'game-over-scene' }, [
        // The banker calls the loans; the accountant runs out of cash.
        faceEl(over.reason === 'default' ? 'banker' : 'accountant', 'alarmed', 'face-big'),
        el('div', { class: 'facts' }, gameOverFacts(over, state.finance.cash, investedMoney(state)).map(factEl)),
        about.button,
      ]),
      about.block,
    );
  }
}
