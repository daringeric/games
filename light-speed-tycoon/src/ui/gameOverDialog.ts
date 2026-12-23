// Game over: the company ran out of cash, or defaulted on its loans. The save
// is finished (the sim rejects every command and the day is frozen); offer a
// way on: load the last manual save, start a new town, or export this one.
// A face and the figures say how it ended; the whole story is behind the "?".
//
// Owner: ui-economy workstream.

import type { GameOver, GameOverReason } from '../sim/types';
import { dateOf } from '../sim/calendar';
import { faceEl } from './cast';
import { explain, openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el } from './dom';
import { formatMoney, plural } from './format';
import { factEl } from './glance';
import type { Fact } from './glance';

export interface GameOverActions {
  /** Present only when a manual save exists. */
  loadLastSave?: () => void;
  startNewTown(): void;
  exportGame(): void;
}

/** The dialog's subtitle: how the company ended (round 4b: by its name, GameState.company.name). */
export function gameOverSubtitle(reason: GameOverReason, companyName: string): string {
  return reason === 'default' ? `${companyName} has defaulted on its loans.` : `${companyName} has gone bankrupt.`;
}

/** How it ended, in figures: the cash left (when given) and how long the company lasted. */
export function gameOverFacts(over: GameOver, cash?: number): Fact[] {
  const start = dateOf(0);
  const end = dateOf(over.day);
  const months = (end.year - start.year) * 12 + end.month - start.month;
  const facts: Fact[] = [{ pic: 'calendar', value: plural(months, 'month'), cap: 'in business', label: 'in business' }];
  if (cash !== undefined) facts.unshift({ pic: 'cash', value: formatMoney(cash), cap: 'cash at end', label: 'in cash at the end', tone: cash < 0 ? 'bad' : 'plain' });
  return facts;
}

export class GameOverDialog {
  private sheet: Sheet | null = null;

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** Show (or refresh) the dialog for this ending. */
  show(over: GameOver, companyName: string, actions: GameOverActions, cash?: number): void {
    this.close();
    const sheet = openSheet({
      title: 'Game over',
      subtitle: gameOverSubtitle(over.reason, companyName),
      className: 'game-over',
      // Esc and the close button leave the frozen town on screen; the menu still offers load, new and export.
      backdropCloses: false,
      onClose: () => {
        if (this.sheet === sheet) this.sheet = null;
      },
    });
    this.sheet = sheet;
    const about = explain('the end', [
      el('p', { text: over.message }),
      el('p', { text: 'This town is finished: the clock has stopped and nothing more can be built.' }),
    ]);
    sheet.body.append(
      el('div', { class: 'game-over-scene' }, [
        // The banker calls the loans; the accountant runs out of cash.
        faceEl(over.reason === 'default' ? 'banker' : 'accountant', 'alarmed', 'face-big'),
        el('div', { class: 'facts' }, gameOverFacts(over, cash).map(factEl)),
        about.button,
      ]),
      about.block,
    );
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
}
