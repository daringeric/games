// Milestones: the goal of the game (selling the company, buyoutSheet.ts) with
// how close it is, over a shelf of trophies, gold when earned, grey inside a progress
// ring when not, with a title of a few words. A tap (or the tooltip) says what
// each takes, the date it was earned or how far there is to go; screen readers
// have that all along.
//
// Owner: ui-economy workstream.

import { CPP_TARGET } from '../sim/balance';
import { formatDate } from '../sim/calendar';
import { operatingCashFlow } from '../sim/metrics';
import {
  EFFICIENT_PASSINGS,
  FAVORITE_PASSINGS,
  FAVORITE_TAKE_RATE,
  FIRST_SUBSCRIBERS,
  MANY_SUBSCRIBERS,
  MILESTONES,
} from '../sim/milestones';
import { getService } from '../sim/network';
import { sumTowns } from '../sim/region';
import { subscriberUnits } from '../sim/sales';
import type { GameState, MilestoneId } from '../sim/types';
import { goalCard } from './buyoutSheet';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import type { GameSession } from './session';
import { el } from './dom';
import { formatMoney, formatNumber, formatPercent, formatSignedMoney } from './format';
import { pic } from './glance';
import type { PictureId } from './pictures';
import { toy } from './toys';
import './smallPanels.css';

export interface MilestoneRow {
  id: MilestoneId;
  title: string;
  description: string;
  /** Day achieved, or null. */
  day: number | null;
  /** "Feb 1, 2027" or "Not yet". */
  when: string;
  /** Where the player stands today, for milestones not yet achieved; null once achieved. */
  progress: string | null;
  /** How far along, 0..1 (1 once achieved): the ring. */
  share: number;
  /** `progress` as one figure: "778/1,000"; '' once achieved. */
  figure: string;
}

/** What each trophy is about, as a picture. */
const MILESTONE_PIC: Readonly<Record<MilestoneId, PictureId>> = {
  firstLight: 'house',
  passings1000UnderTarget: 'crew',
  subscribers100: 'people',
  cashFlowPositive: 'cash',
  subscribers1000: 'tower',
  takeRate30: 'happy',
};

/** Progress toward a milestone from today's figures (milestones are judged at month close). */
function progressHint(id: MilestoneId, state: GameState, passings: number, subscribers: number): string {
  const cpp = passings > 0 ? state.finance.capex.osp / passings : null;
  switch (id) {
    case 'firstLight':
      return passings > 0 ? `${formatNumber(passings)} passed now: counts at the next month close` : 'No homes passed yet';
    case 'passings1000UnderTarget': {
      const cost = cpp === null ? '' : `, cost per passing ${formatMoney(cpp)} (target ${formatMoney(CPP_TARGET)})`;
      return `${formatNumber(passings)} / ${formatNumber(EFFICIENT_PASSINGS)} passings${cost}`;
    }
    case 'subscribers100':
      return `${formatNumber(subscribers)} / ${formatNumber(FIRST_SUBSCRIBERS)} subscribers`;
    case 'subscribers1000':
      return `${formatNumber(subscribers)} / ${formatNumber(MANY_SUBSCRIBERS)} subscribers`;
    case 'cashFlowPositive': {
      const last = state.finance.reports.at(-1);
      return last ? `Last month: ${formatSignedMoney(operatingCashFlow(last))} operating cash flow` : 'No month closed yet';
    }
    case 'takeRate30':
      return passings > 0
        ? `Take rate ${formatPercent(subscribers / passings)} of ${formatPercent(FAVORITE_TAKE_RATE)}, on ${formatNumber(passings)} / ${formatNumber(FAVORITE_PASSINGS)} passings`
        : 'No homes passed yet';
  }
}

/** The ring's share and its figure: for a milestone with two conditions, the one furthest from done. */
function progressRing(id: MilestoneId, state: GameState, passings: number, subscribers: number): Pick<MilestoneRow, 'share' | 'figure'> {
  const ring = (share: number, figure: string) => ({ share: Math.min(1, Math.max(0, share)), figure });
  const of = (n: number, goal: number) => ring(n / goal, `${formatNumber(n)}/${formatNumber(goal)}`);
  switch (id) {
    case 'firstLight':
      return of(Math.min(1, passings), 1);
    case 'passings1000UnderTarget': {
      const cpp = passings > 0 ? state.finance.capex.osp / passings : 0;
      const cost = cpp > CPP_TARGET ? CPP_TARGET / cpp : 1;
      return cost < passings / EFFICIENT_PASSINGS ? ring(cost, `${formatMoney(cpp)}/home`) : of(passings, EFFICIENT_PASSINGS);
    }
    case 'subscribers100':
      return of(subscribers, FIRST_SUBSCRIBERS);
    case 'subscribers1000':
      return of(subscribers, MANY_SUBSCRIBERS);
    case 'cashFlowPositive': {
      const last = state.finance.reports.at(-1);
      if (!last) return ring(0, formatMoney(0));
      const flow = operatingCashFlow(last);
      const revenue = last.totals.revenue ?? 0;
      return ring(flow > 0 ? 1 : revenue / Math.max(1, revenue - flow), `${formatSignedMoney(flow)}/mo`);
    }
    case 'takeRate30': {
      const rate = passings > 0 ? subscribers / passings : 0;
      return passings / FAVORITE_PASSINGS < rate / FAVORITE_TAKE_RATE ? of(passings, FAVORITE_PASSINGS) : ring(rate / FAVORITE_TAKE_RATE, `${formatPercent(rate)}/${formatPercent(FAVORITE_TAKE_RATE)}`);
    }
  }
}

/** Every milestone in MILESTONES order, with its achievement date or today's progress. */
export function milestoneRows(state: GameState): MilestoneRow[] {
  const passings = sumTowns(state, (s) => getService(s).passings);
  const subscribers = sumTowns(state, subscriberUnits);
  return MILESTONES.map((def) => {
    const record = state.milestones.find((m) => m.id === def.id);
    return {
      id: def.id,
      title: def.title,
      description: def.description,
      day: record ? record.day : null,
      when: record ? formatDate(record.day) : 'Not yet',
      progress: record ? null : progressHint(def.id, state, passings, subscribers),
      ...(record ? { share: 1, figure: '' } : progressRing(def.id, state, passings, subscribers)),
    };
  });
}

/** After a press lets go, how long until its click has surely arrived. */
const PRESS_MS = 400;

export class MilestonesPanel {
  private sheet: Sheet | null = null;
  private goal: HTMLElement | null = null;
  private seen = { state: null as GameState | null, revision: -1 };
  /** A press on the goal card is under way until then: a button redrawn under the finger would lose its tap. */
  private pressedUntil = 0;

  constructor(
    private readonly getState: () => GameState,
    private readonly seeOffer: () => void,
    /** An investor's terms (GrowSheet). */
    private readonly raise: () => void,
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** Every frame, from main.ts: the goal follows the game while the window is open, so its buttons are only there while they work. */
  update(session: GameSession): void {
    const { goal } = this;
    if (!this.isOpen || !goal || performance.now() < this.pressedUntil || (session.state === this.seen.state && session.revision === this.seen.revision)) return;
    this.seen = { state: session.state, revision: session.revision };
    const next = this.goalEl();
    if (next.isEqualNode(goal)) return;
    const focused = goal.contains(document.activeElement) ? [...goal.querySelectorAll('button')].findIndex((b) => b === document.activeElement) : -1;
    goal.replaceWith(next);
    this.goal = next;
    if (focused >= 0) (next.querySelectorAll('button')[focused] ?? this.sheet?.dialog.querySelector<HTMLButtonElement>('.sheet-close'))?.focus({ preventScroll: true });
  }

  private goalEl(): HTMLElement {
    const leave = (then: () => void) => () => {
      this.close();
      then();
    };
    const card = goalCard(this.getState(), leave(this.seeOffer), leave(this.raise));
    card.addEventListener('pointerdown', () => {
      this.pressedUntil = Infinity;
      const release = () => {
        this.pressedUntil = performance.now() + PRESS_MS;
        window.removeEventListener('pointerup', release);
        window.removeEventListener('pointercancel', release);
      };
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
    });
    return card;
  }

  open(): void {
    if (this.sheet?.isOpen) return;
    const rows = milestoneRows(this.getState());
    const done = rows.filter((r) => r.day !== null).length;
    const sheet = openSheet({
      title: 'Milestones',
      className: 'milestones',
      page: 'milestones',
      onClose: () => {
        if (this.sheet !== sheet) return;
        this.sheet = null;
        this.goal = null;
      },
    });
    this.sheet = sheet;
    sheet.dialog.querySelector('.sheet-title')?.append(
      el('span', { class: 'milestone-count', attrs: { title: `${done} of ${rows.length} earned` } }, [
        el('b', { class: 'num', text: `${done}/${rows.length}`, attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'visually-hidden', text: `: ${done} of ${rows.length} achieved. Each is judged at a month close.` }),
      ]),
    );
    // One line under the shelf for the trophy tapped: its own words, not a copy for screen readers (each tile has them).
    const detail = el('div', { class: 'milestone-detail', attrs: { 'aria-hidden': 'true', hidden: '' } });
    const tiles = rows.map((row) => milestoneTile(row));
    for (const [i, row] of rows.entries()) {
      tiles[i]!.addEventListener('click', () => {
        const opening = tiles[i]!.getAttribute('aria-pressed') !== 'true';
        for (const [k, tile] of tiles.entries()) tile.setAttribute('aria-pressed', String(opening && k === i));
        detail.hidden = !opening;
        detail.replaceChildren(
          el('p', { class: 'milestone-desc', text: row.description }),
          el('p', {}, [pic(row.day !== null ? 'check' : 'clock', 'pic-small'), row.progress ?? row.when]),
        );
      });
    }
    this.pressedUntil = 0;
    this.goal = this.goalEl();
    sheet.body.append(
      this.goal,
      el('ol', { class: 'trophies' }, rows.map((row, i) => el('li', { attrs: { 'data-milestone': row.id } }, [tiles[i]!]))),
      detail,
    );
    sheet.dialog.querySelector<HTMLButtonElement>('.sheet-close')?.focus();
  }
}

const RING = 2 * Math.PI * 34;

/** How each is earned, in a few plain words (its whole rule is a tap away). */
const MILESTONE_HOW: Readonly<Record<MilestoneId, string>> = {
  firstLight: 'Light your first home',
  passings1000UnderTarget: `Pass ${formatNumber(EFFICIENT_PASSINGS)} homes at ${formatMoney(CPP_TARGET)} each or less`,
  subscribers100: `Reach ${formatNumber(FIRST_SUBSCRIBERS)} customers`,
  cashFlowPositive: 'Earn more in a month than running the business costs',
  subscribers1000: `Reach ${formatNumber(MANY_SUBSCRIBERS)} customers`,
  takeRate30: `Win ${formatPercent(FAVORITE_TAKE_RATE)} of the homes you pass (at least ${formatNumber(FAVORITE_PASSINGS)})`,
};

function milestoneTile(row: MilestoneRow): HTMLButtonElement {
  const earned = row.day !== null;
  const ring = earned
    ? ''
    : `<svg viewBox="0 0 76 76"><circle class="ring-track" cx="38" cy="38" r="34"/><circle class="ring-done" cx="38" cy="38" r="34" stroke-dasharray="${(row.share * RING).toFixed(1)} ${RING.toFixed(1)}" transform="rotate(-90 38 38)"/></svg>`;
  return el('button', { class: `trophy ${earned ? 'is-earned' : 'is-pending'}`, attrs: { type: 'button', 'aria-pressed': 'false', title: row.description } }, [
    el('span', { class: 'trophy-disc' }, [
      el('span', { class: 'trophy-ring', html: ring, attrs: { 'aria-hidden': 'true' } }),
      toy('trophy', 'trophy-cup'),
      pic(MILESTONE_PIC[row.id], 'trophy-about'),
    ]),
    el('span', { class: 'milestone-title', text: row.title }),
    el('span', { class: 'milestone-how', text: MILESTONE_HOW[row.id], attrs: { 'aria-hidden': 'true' } }),
    earned ? pic('check', 'trophy-check') : el('span', { class: 'trophy-figure num', text: row.figure, attrs: { 'aria-hidden': 'true' } }),
    el('span', { class: 'visually-hidden' }, [
      el('span', { text: `: ${row.description} ` }),
      el('span', { class: 'milestone-when', text: row.when }),
      row.progress ? el('span', { class: 'milestone-progress', text: ` ${row.progress}` }) : null,
    ]),
  ]);
}
