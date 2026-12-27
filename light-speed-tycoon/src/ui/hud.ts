// Top bar: speed controls, the company (round 4b) over the date with the town
// beside it as a secondary label, cash (with an overdraft warning), the
// pricing, customers (round 4c/4d), milestones and bank buttons, the menu, and a row of chips:
// passings, cost per passing, subscribers, MRR (the monthly run-rate: what
// subscribers pay per month today; never called ARR, which is the Bank's
// smoothed lending figure), OLT PON ports, the build queue, and (round 3)
// total debt and the bank's health while they matter. The debt and bank
// chips open the Bank panel.
//
// Round 4c/4d (spec H.8): the bank chip says the same plain words as the
// Bank and the month summary (ui/health.ts: "Bank: Watch", "Bank: Higher
// interest", "Bank: No more borrowing: 4 months to call", "Loans called: 2
// closes left"), shown while the bank's health isn't Good, with a plain
// tooltip. Spec E: on a phone a long company name gets a second line, and a
// tap on it shows the whole name.
//
// Owner: ui-bank workstream (round 4c/4d; the contract added the Customers button).

import { ACCELERATION_WARNING_CLOSES, CPP_AMBER_MULTIPLIER, CPP_TARGET, INSOLVENCY_GRACE_MONTHS } from '../sim/balance';
import { formatDate } from '../sim/calendar';
import { difficultyLevel, isDifficultyId } from '../sim/company';
import { acceleratedSchedule, bankHealth, cureFor, estimateSweep, totalDebt } from '../sim/debt';
import { runwayMonths } from '../sim/finance';
import { costPerPassing, cppBand } from '../sim/metrics';
import { getService, ponPortsUsed } from '../sim/network';
import { sumTowns } from '../sim/region';
import { monthlyRecurringRevenue, subscriberUnits } from '../sim/sales';
import type { CppBand, GameOverReason, GameState } from '../sim/types';
import { cureAdvice } from './bankPanel';
import { el, icon, setText } from './dom';
import { formatMoney, formatNumber, plural } from './format';
import { CALLED_WORD, HEALTH_TONE, HEALTH_WORD, healthSentence } from './health';
import { pic } from './glance';
import { toy } from './toys';
import type { ToyId } from './toys';
import { internetStatus } from './internetSection';
import { ICONS } from './icons';
import { pausedTag } from './confirm';
import { SPEEDS } from './session';
import type { GameSession, Speed } from './session';

export interface HudIdentity {
  /** The primary label: the company's name. */
  company: string;
  /** The secondary label: the town it is wiring up. */
  town: string;
  /** Tooltip: both, and the difficulty it started at. */
  tip: string;
}

/** Round 4b: who is playing where, for the HUD's company and town labels. */
export function hudIdentity(state: GameState): HudIdentity {
  const { name, difficulty } = state.company;
  const level = isDifficultyId(difficulty) ? difficultyLevel(difficulty) : null;
  const started = level ? ` Difficulty: ${level.name} (started with ${formatMoney(level.startCash)}).` : '';
  const others = state.towns.length > 0 ? ` Homes, customers and income up here are for ${state.city.name}; cash is for all ${state.towns.length + 1} towns.` : '';
  return { company: name, town: state.city.name, tip: `${name}, wiring up ${state.city.name}.${others}${started}` };
}

/** OLT PON ports at or above this share in use turn the HUD chip amber. */
export const PON_WARN_SHARE = 0.9;

export interface PonStatus {
  /** "PON 11/16" */
  text: string;
  level: 'ok' | 'warn' | 'full';
  tip: string;
}

/** The HUD's OLT chip: PON ports in use (one per splitter) out of the OLT's ports. */
export function ponStatus(state: GameState): PonStatus {
  const used = ponPortsUsed(state);
  const ports = state.network.olt.ponPorts;
  const level = used >= ports ? 'full' : used >= ports * PON_WARN_SHARE ? 'warn' : 'ok';
  const advice =
    level === 'full'
      ? ' All in use: add an OLT line card at the CO before the next cabinet or splitter.'
      : level === 'warn'
        ? ' Nearly full: plan an OLT line card at the CO.'
        : '';
  return {
    text: `PON ${formatNumber(used)}/${formatNumber(ports)}`,
    level,
    tip: `OLT PON ports in use: ${formatNumber(used)} of ${formatNumber(ports)} (laser ports at your central office — every cabinet splitter uses one).${advice}`,
  };
}

export interface CppStatus {
  /** "$812" */
  text: string;
  band: CppBand;
  tip: string;
}

/**
 * The HUD's cost-per-passing chip: lifetime outside-plant spend over today's
 * passings (the same formula as the monthly report's KPI, live), or null
 * while nothing is passed.
 */
export function cppStatus(state: GameState): CppStatus | null {
  // What was spent in every town, over the homes passed in every town.
  const passings = sumTowns(state, (s) => getService(s).passings);
  const cpp = costPerPassing(state.finance.capex.osp, passings);
  if (cpp === null) return null;
  return {
    text: formatMoney(cpp),
    band: cppBand(cpp),
    tip:
      `Cost per passing: ${formatMoney(cpp)} in outside plant (cable, cabinets and splitters) per home your live fiber can serve ` +
      `(${formatMoney(state.finance.capex.osp)} across ${plural(passings, 'passing')}). ` +
      `Target ${formatMoney(CPP_TARGET)}: green at or under it, amber up to ${formatMoney(CPP_TARGET * CPP_AMBER_MULTIPLIER)}, red above.`,
  };
}

export interface DebtStatus {
  /** "Debt $412,000" */
  text: string;
  total: number;
  /** What it is made of, in plain words, and where to see more. */
  tip: string;
}

/** The HUD's debt chip: everything owed, or null while nothing is (the chip hides). */
export function debtStatus(state: GameState): DebtStatus | null {
  const total = totalDebt(state);
  if (total <= 0) return null;
  const line = state.debt.credit.balance;
  const loans = state.debt.loans;
  const term = total - line;
  const count = loans.length > 0 ? ` (${plural(loans.length, 'loan')})` : '';
  return {
    text: `Debt ${formatMoney(total)}`,
    total,
    tip: `You owe ${formatMoney(total)}: ${formatMoney(line)} of emergency cash and ${formatMoney(term)} in loans${count}. Open the Bank to borrow or pay back.`,
  };
}

export interface CovenantStatus {
  /**
   * The bank's health in the Bank's own words while it isn't Good: "Bank:
   * Watch", "Bank: Warning", "Bank: Higher interest", "Bank: No more
   * borrowing: 4 months to call"; once the bank has asked for every loan
   * back, "Loans called: 2 closes left".
   */
  text: string;
  tone: 'warn' | 'danger';
  /** What it means, in plain words, and the verified cure when there is one. */
  tip: string;
}

/** What the bank chip's words start with. */
const BANK_PREFIX = 'Bank: ';

/** "Bank: No more borrowing: 4 months to call" (frozen with debt, not yet called), or "Bank: No more borrowing" otherwise. */
export function frozenChipText(closesUntilCall: number | null): string {
  const base = `${BANK_PREFIX}${HEALTH_WORD.frozen}`;
  if (closesUntilCall === null) return base;
  if (closesUntilCall <= 0) return `${base}: call at the next close`;
  return `${base}: ${plural(closesUntilCall, 'month')} to call`;
}

/** "Loans called: 2 closes left" */
export function calledChipText(closesLeft: number): string {
  return `${CALLED_WORD}: ${plural(Math.max(1, closesLeft), 'close')} left`;
}

/**
 * The HUD's bank chip (debt.bankHealth, worded by ui/health.ts like the Bank
 * and the month summary), or null while the bank's health is Good. Once the
 * bank has asked for every loan back, whatever the stage: the closes left to
 * repay everything, danger. Frozen with debt it counts the months left
 * before that call (debt.closesUntilAcceleration).
 */
export function covenantStatus(state: GameState): CovenantStatus | null {
  const owed = totalDebt(state);
  const call = state.debt.acceleration;
  if (call !== null && owed > 0) {
    const next = acceleratedSchedule(state)[0] ?? 0;
    return {
      text: calledChipText(call.closesLeft),
      tone: 'danger',
      tip:
        `The bank has asked for every loan back: ${formatMoney(owed)} in all, about ${formatMoney(next)} at the next month close. ` +
        "If a month close can't pay what's due, the game ends. Open the Bank to see each payment.",
    };
  }
  const health = bankHealth(state);
  if (health.level === 'good') return null;
  const word = HEALTH_WORD[health.level];
  const text = health.level === 'frozen' ? frozenChipText(health.closesUntilCalled) : `${BANK_PREFIX}${word}`;
  const sweep = health.level === 'frozen' && owed > 0 ? estimateSweep(state) : 0;
  const sweepText = sweep > 0 ? ` At the next month close it takes about ${formatMoney(sweep)} of your spare cash.` : '';
  const soon =
    health.closesUntilCalled !== null && health.closesUntilCalled <= ACCELERATION_WARNING_CLOSES ? ' That call is close.' : '';
  const cure = health.metrics.compliant ? '' : cureAdvice(cureFor(state));
  return {
    text,
    tone: HEALTH_TONE[health.level] === 'danger' ? 'danger' : 'warn',
    tip: `Bank health: ${word}. ${healthSentence(health)}${sweepText}${soon}${cure ? ` ${cure}` : ''} Open the Bank for the details.`,
  };
}

const GAME_OVER_TEXT: Readonly<Record<GameOverReason, string>> = {
  insolvent: 'Game over: out of cash',
  default: 'Game over: loan default',
  sold: 'You won: company sold',
};

export interface OverdraftStatus {
  /** "Overdrawn: 2 closes left" */
  text: string;
  tone: 'good' | 'warn' | 'danger';
  tip: string;
}

/**
 * The HUD's insolvency warning, or null while cash is at or above $0 and the
 * last month close was too. "Closes left" counts the negative month closes the
 * bank still tolerates (INSOLVENCY_GRACE_MONTHS in a row end the game). With
 * the credit line frozen and debt owed it tolerates none: a close in the red
 * cannot pay its loan payments, and a payment missed while frozen is a
 * default that ends the game.
 */
export function overdraftStatus(state: GameState): OverdraftStatus | null {
  const { cash, negativeMonths } = state.finance;
  if (state.gameOver) return { text: GAME_OVER_TEXT[state.gameOver.reason] ?? GAME_OVER_TEXT.insolvent, tone: state.gameOver.reason === 'sold' ? 'good' : 'danger', tip: state.gameOver.message };
  if (cash >= 0 && negativeMonths <= 0) return null;
  const owed = totalDebt(state) > 0;
  if (owed && (state.debt.covenant.stage === 'frozen' || state.debt.acceleration !== null)) {
    const why = state.debt.acceleration !== null ? 'The bank has called your loans' : 'Your credit line is frozen with debt owed';
    const rule =
      `${why}, so no close in the red is tolerated: a month close that cannot pay what falls due ` +
      'is a default, and the game ends. No draws or new loans now: keep cash above the payment due at the close.';
    return cash < 0
      ? { text: 'Overdrawn: no closes left', tone: 'danger', tip: `Cash is below $0. ${rule}` }
      : { text: 'Recovering: no closes left', tone: 'warn', tip: `Cash is back above $0: keep it there through the next month close. ${rule}` };
  }
  const left = Math.max(0, INSOLVENCY_GRACE_MONTHS - negativeMonths);
  const closes = plural(left, 'close');
  const rule =
    `${plural(INSOLVENCY_GRACE_MONTHS, 'month close')} in a row with cash below $0 and the bank shuts you down; ` +
    'a close with cash at or above $0 clears the count.';
  if (cash < 0) {
    const so = negativeMonths > 0 ? `${plural(negativeMonths, 'close')} in the red so far. ` : '';
    return { text: `Overdrawn: ${closes} left`, tone: 'danger', tip: `Cash is below $0. ${so}${rule}` };
  }
  return {
    text: `Recovering: ${closes} left`,
    tone: 'warn',
    tip: `Cash is back above $0 after ${plural(negativeMonths, 'close')} in the red: keep it there through the next month close. ${rule}`,
  };
}

/** Tooltip for the cash figure: months of runway at the monthly burn (finance.runwayMonths), when burning. */
export function runwayHint(state: GameState): string {
  const months = runwayMonths(state);
  if (months === null) return 'Cash on hand';
  if (state.debt.acceleration !== null && totalDebt(state) > 0) {
    return `Cash on hand: about ${plural(months, 'month')} of runway at last month's operating loss (storm repairs spread over the year) and the called loans' next payment`;
  }
  return `Cash on hand: about ${plural(months, 'month')} of runway at last month's burn (storm repairs spread over the year)`;
}

/** The MRR chip's tooltip: what the figure is, and that the Bank lends on a different one. */
export const MRR_TIP =
  'MRR (monthly recurring revenue): what your customers pay per month at today’s prices, price locks included. ' +
  'The Bank lends against lending ARR: your recent months’ annualized revenue, smoothed.';

export interface HudActions {
  /** Every town, and the next one to open. */
  towns(): void;
  pricing(): void;
  milestones(): void;
  /** Open the Bank panel (the bank button, the debt and covenant chips). */
  bank(): void;
  /** Round 4c/4d: open the Customers dashboard (the Customers button). */
  customers(): void;
  /** Open the Marketing panel (the megaphone). */
  marketing(): void;
  /** The CO and every cabinet. */
  office(): void;
  /** Jobs, repairs, and what to bury. */
  construction(): void;
  /** Watch the next job being built (the "in progress" chip). */
  crews(): void;
  /** Open folding screens: a tap on the figures, for the monthly report. */
  report(): void;
}

/** "What: how long" in two spans, so a narrow screen can show the half that matters (glance.css). */
function setParts(node: HTMLElement, text: string): void {
  if (node.textContent === text) return;
  const cut = text.indexOf(': ');
  if (cut < 0) return setText(node, text);
  const part = (cls: string, words: string) => el('span', { class: cls, text: words });
  node.replaceChildren(part('chip-what', text.slice(0, cut)), part('chip-sep', ': '), part('chip-when', text.slice(cut + 2)));
}

export class Hud {
  readonly root: HTMLElement;
  readonly menuButton: HTMLButtonElement;
  readonly pricingButton: HTMLButtonElement;
  /** Round 4c/4d: opens the Customers dashboard (data-testid hud-customers). */
  readonly customersButton: HTMLButtonElement;
  readonly marketingButton: HTMLButtonElement;
  readonly officeButton: HTMLButtonElement;
  readonly crewsButton: HTMLButtonElement;
  readonly milestonesButton: HTMLButtonElement;
  readonly bankButton: HTMLButtonElement;
  readonly townsButton: HTMLButtonElement;
  private readonly speedButtons = new Map<Speed, HTMLButtonElement>();
  /** Time stands still: the player paused, or a window is open. */
  private readonly paused = pausedTag();
  private readonly when: HTMLElement;
  /** Round 4c/4d (spec E): a button; a tap shows the whole name (a phone cuts a long one short). */
  private readonly company: HTMLButtonElement;
  private readonly companyFull: HTMLElement;
  private readonly companyFullName: HTMLElement;
  private readonly companyFullTip: HTMLElement;
  private nameTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly closeNameOutside = (e: Event) => {
    if (e.target instanceof Node && (this.company.contains(e.target) || this.companyFull.contains(e.target))) return;
    this.showName(false);
  };
  private readonly closeNameKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') this.showName(false);
  };
  private readonly town: HTMLElement;
  private readonly date: HTMLElement;
  private readonly cash: HTMLElement;
  private readonly alert: HTMLElement;
  private readonly alertText: HTMLElement;
  private readonly passings: HTMLElement;
  private readonly subs: HTMLElement;
  private readonly mrr: HTMLElement;
  /** Its amount; "/mo" follows, or the words under it say so (open folding screens). */
  private readonly mrrValue = el('span');
  private readonly pon: HTMLElement;
  private readonly ponChip: HTMLElement;
  /** How full the circuits to the exchange are, shown once they are nearly so. */
  private readonly net = el('span', { class: 'num' });
  private readonly netChip: HTMLButtonElement;
  private readonly building: HTMLElement;
  private readonly buildingChip: HTMLButtonElement;
  private readonly cpp: HTMLElement;
  private readonly cppChip: HTMLElement;
  private readonly debt: HTMLElement;
  private readonly debtChip: HTMLButtonElement;
  private readonly covenant: HTMLElement;
  /** "Bank: ", its own span so a narrow HUD can drop it from a long countdown (hud.css). */
  private readonly covenantPrefix: HTMLElement;
  private readonly covenantChip: HTMLButtonElement;
  /** Session revision and state the subscriber figures were last computed for. */
  private seen: { revision: number; state: GameState | null } = { revision: -1, state: null };
  private names = '';

  constructor(session: GameSession, actions: HudActions) {
    const speeds = el('div', { class: 'speed-group', attrs: { role: 'group', 'aria-label': 'Game speed' } });
    for (const speed of SPEEDS) {
      const label = speed === 0 ? 'Pause (Space)' : `${speed}x speed (${speed === 4 ? 3 : speed})`;
      const button = el(
        'button',
        {
          class: 'btn speed',
          attrs: { type: 'button', 'aria-label': label, 'aria-pressed': 'false', 'data-tip': label, 'data-speed': `${speed}` },
          on: { click: () => session.setSpeed(speed) },
        },
        [speed === 0 ? icon(ICONS.pause) : `${speed}x`],
      );
      this.speedButtons.set(speed, button);
      speeds.append(button);
    }
    this.paused.dataset['testid'] = 'hud-paused';
    this.paused.setAttribute('role', 'status');
    speeds.append(this.paused);

    this.company = el('button', {
      class: 'hud-company',
      attrs: { type: 'button', 'data-testid': 'hud-company', 'aria-expanded': 'false', 'aria-controls': 'hud-company-full' },
      on: { click: () => this.showName(this.companyFull.hidden) },
    });
    this.companyFullName = el('strong', { class: 'hud-company-full-name' });
    this.companyFullTip = el('span', { class: 'hud-company-full-tip' });
    this.companyFull = el('span', { class: 'hud-company-full', attrs: { id: 'hud-company-full', 'data-testid': 'hud-company-full', hidden: '' } }, [
      this.companyFullName,
      this.companyFullTip,
    ]);
    this.town = el('span', { class: 'hud-town', attrs: { 'data-testid': 'hud-town' } });
    this.date = el('span', { class: 'hud-date num', attrs: { 'data-testid': 'hud-date' } });
    // The company on top; the date with the town beside it (the town gives way first when there is no room).
    this.when = el('div', { class: 'hud-when' }, [this.company, this.companyFull, el('span', { class: 'hud-when-line' }, [this.date, this.town])]);
    this.cash = el('span', { class: 'hud-cash num', attrs: { 'data-testid': 'hud-cash' } });
    this.alertText = el('span');
    this.alert = el('span', { class: 'chip chip-alert hud-alert', attrs: { 'data-testid': 'hud-insolvency', role: 'status' } }, [
      icon(ICONS.warning),
      this.alertText,
    ]);
    this.alert.hidden = true;

    const action = (label: string, tip: string, object: ToyId, run: () => void) =>
      el('button', {
        class: `btn icon-btn hud-action hud-action-${label.toLowerCase()}`,
        attrs: { type: 'button', 'aria-label': label, 'data-tip': tip, 'aria-haspopup': 'dialog' },
        on: { click: run },
      }, [toy(object), el('span', { class: 'hud-name', text: label, attrs: { 'aria-hidden': 'true' } })]);
    this.pricingButton = action('Pricing', 'Pricing: plans and prices', 'tag', actions.pricing);
    this.customersButton = action('Customers', 'Customers: growth and happiness', 'customers', actions.customers);
    this.customersButton.setAttribute('data-testid', 'hud-customers');
    this.marketingButton = action('Marketing', 'Marketing: what works in this town', 'megaphone', actions.marketing);
    this.marketingButton.setAttribute('data-testid', 'hud-marketing');
    this.officeButton = action('CO', 'Central office: ports and every cabinet', 'co', actions.office);
    this.officeButton.setAttribute('data-testid', 'hud-office');
    this.crewsButton = action('Crews', 'Construction: jobs, repairs and what to bury', 'truck', actions.construction);
    this.crewsButton.setAttribute('data-testid', 'hud-crews');
    this.milestonesButton = action('Milestones', 'Milestones', 'trophy', actions.milestones);
    this.bankButton = action('Bank', 'Bank: credit line and loans', 'bank', actions.bank);
    this.townsButton = action('Towns', 'Towns: go to another one, or open the next', 'town', actions.towns);
    this.townsButton.setAttribute('data-testid', 'hud-towns');
    this.menuButton = el('button', {
      class: 'btn icon-btn menu-button',
      attrs: { type: 'button', 'aria-label': 'Menu', 'aria-haspopup': 'true', 'aria-expanded': 'false' },
    }, [icon(ICONS.menu), el('span', { class: 'hud-name', text: 'Menu', attrs: { 'aria-hidden': 'true' } })]);

    // A picture, a number and its name under it; the tooltip says the rest.
    const named = (figure: HTMLElement, name: string) => el('span', { class: 'stack' }, [figure, el('small', { class: 'cap chip-label', text: name })]);
    this.passings = el('span', { class: 'num', attrs: { 'data-testid': 'hud-passings' } });
    this.subs = el('span', { class: 'num', attrs: { 'data-testid': 'hud-subs' } });
    this.mrr = el('span', { class: 'num', attrs: { 'data-testid': 'hud-mrr' } }, [this.mrrValue, el('span', { class: 'per-month', text: '/mo' })]);
    this.pon = el('span', { class: 'num', attrs: { 'data-testid': 'hud-pon' } });
    this.building = el('span', { class: 'num', attrs: { 'data-testid': 'hud-building' } });
    this.cpp = el('span', { class: 'num', attrs: { 'data-testid': 'hud-cpp' } });
    this.cppChip = el('span', { class: 'chip chip-cpp', attrs: { hidden: '' } }, [
      el('span', { class: 'cpp-dot', attrs: { 'aria-hidden': 'true' } }),
      named(this.cpp, 'cost per home'),
    ]);
    this.netChip = el('button', { class: 'chip chip-button chip-net', attrs: { type: 'button', 'data-testid': 'hud-net', 'aria-haspopup': 'dialog', hidden: '' }, on: { click: actions.office } }, [pic('globe'), named(this.net, 'internet used')]);
    this.ponChip = el('button', { class: 'chip chip-button chip-pon', attrs: { type: 'button', 'aria-haspopup': 'dialog' }, on: { click: actions.office } }, [pic('co'), named(this.pon, 'CO ports used')]);
    // Counts every order not yet live: permitting as well as crews on site (the tooltip splits them).
    this.buildingChip = el('button', { class: 'chip chip-button chip-building', attrs: { type: 'button' }, on: { click: actions.crews } }, [
      pic('digger'),
      named(this.building, 'being built'),
    ]);
    // Debt and the covenant stage: buttons into the Bank, shown only while they matter.
    this.debt = el('span', { class: 'num' });
    this.debtChip = el(
      'button',
      {
        class: 'chip chip-button chip-debt',
        attrs: { type: 'button', 'data-testid': 'hud-debt', 'aria-haspopup': 'dialog', hidden: '' },
        on: { click: actions.bank },
      },
      [pic('bank'), named(this.debt, 'you owe')],
    );
    this.covenant = el('span');
    this.covenantPrefix = el('span', { class: 'chip-bank-prefix' });
    this.covenantChip = el(
      'button',
      {
        class: 'chip chip-button chip-covenant chip-warn',
        attrs: { type: 'button', 'data-testid': 'hud-covenant', 'aria-haspopup': 'dialog', hidden: '' },
        on: { click: actions.bank },
      },
      [icon(ICONS.warning), el('span', {}, [this.covenantPrefix, this.covenant])],
    );
    const stats = el('div', { class: 'hud-stats' }, [
      el('span', { class: 'chip chip-passings', attrs: { title: 'Homes and businesses your lit network passes' } }, [
        pic('house'),
        named(this.passings, 'homes passed'),
      ]),
      this.cppChip,
      el('span', { class: 'chip chip-subs', attrs: { title: 'Subscribers: homes, businesses and apartments with service' } }, [
        pic('people'),
        named(this.subs, 'customers'),
      ]),
      el('span', { class: 'chip chip-mrr', attrs: { title: MRR_TIP, 'data-testid': 'hud-mrr-chip' } }, [pic('coin'), named(this.mrr, 'income')]),
      this.ponChip,
      this.netChip,
      this.buildingChip,
      this.debtChip,
      this.covenantChip,
    ]);

    this.root = el('header', { class: 'hud pill-card', attrs: { 'aria-label': 'Game status' } }, [
      speeds,
      this.when,
      // Behind the figures, on open folding screens only (book.css): the report has no strip of its own there.
      el('button', { class: 'hud-report', attrs: { type: 'button', 'aria-label': 'Monthly report', 'aria-haspopup': 'dialog', 'data-testid': 'hud-report' }, on: { click: actions.report } }),
      el('span', { class: 'hud-money' }, [this.cash, el('small', { class: 'cap', text: 'cash', attrs: { 'aria-hidden': 'true' } })]),
      this.alert,
      el('div', { class: 'hud-actions' }, [this.pricingButton, this.customersButton, this.marketingButton, this.officeButton, this.crewsButton, this.milestonesButton, this.bankButton, this.townsButton]),
      this.menuButton,
      stats,
    ]);
  }

  update(session: GameSession): void {
    const state: GameState = session.state;
    const over = state.gameOver !== null;
    for (const [speed, button] of this.speedButtons) {
      const on = String(speed === session.speed);
      if (button.getAttribute('aria-pressed') !== on) button.setAttribute('aria-pressed', on);
      // The speed that comes back when the window closes.
      button.classList.toggle('is-next', session.held && speed !== 0 && speed === session.chosen);
      // The clock is frozen once the game is over.
      if (button.disabled !== over) button.disabled = over;
    }
    const paused = session.speed === 0 && !over;
    if (this.paused.hidden === paused) this.paused.hidden = !paused;
    if (this.seen.state !== state || this.names !== `${state.town}/${state.towns.length}`) {
      // Names only change with the game in play and the town in view.
      this.names = `${state.town}/${state.towns.length}`;
      this.root.classList.toggle('several-towns', state.towns.length > 0);
      const who = hudIdentity(state);
      setText(this.company, who.company);
      setText(this.companyFullName, who.company);
      setText(this.companyFullTip, who.tip.startsWith(who.company) ? who.tip.slice(who.company.length).replace(/^,\s*/, '').replace(/^./, (c) => c.toUpperCase()) : who.tip);
      setText(this.town, who.town);
      if (this.when.title !== who.tip) this.when.title = who.tip;
    }
    setText(this.date, formatDate(state.day));
    setText(this.cash, formatMoney(state.finance.cash));
    this.cash.classList.toggle('negative', state.finance.cash < 0);
    setText(this.passings, formatNumber(getService(state).passings));

    const overdraft = overdraftStatus(state);
    this.alert.hidden = overdraft === null;
    this.root.classList.toggle('alerting', overdraft !== null);
    if (overdraft) {
      setParts(this.alertText, overdraft.text);
      this.alert.classList.toggle('chip-danger', overdraft.tone === 'danger');
      this.alert.classList.toggle('chip-warn', overdraft.tone === 'warn');
      this.alert.classList.toggle('chip-good', overdraft.tone === 'good');
      if (this.alert.title !== overdraft.tip) this.alert.title = overdraft.tip;
    }

    // Subscriber figures walk every account: only when something happened.
    if (session.revision !== this.seen.revision || state !== this.seen.state) {
      this.seen = { revision: session.revision, state };
      setText(this.subs, formatNumber(subscriberUnits(state)));
      setText(this.mrrValue, formatMoney(monthlyRecurringRevenue(state)));
      const pon = ponStatus(state);
      setText(this.pon, pon.text.replace('PON ', ''));
      this.ponChip.classList.toggle('is-fine', pon.level === 'ok');
      this.ponChip.classList.toggle('chip-warn', pon.level === 'warn');
      this.ponChip.classList.toggle('chip-danger', pon.level === 'full');
      if (this.ponChip.title !== pon.tip) this.ponChip.title = pon.tip;
      const net = internetStatus(state);
      this.netChip.hidden = net.level === 'ok';
      setText(this.net, net.percent);
      this.netChip.classList.toggle('chip-warn', net.level === 'nearly');
      this.netChip.classList.toggle('chip-danger', net.level === 'slow');
      const netTip = `Internet used at the busiest hour: ${net.figure}. ${net.word}. ${net.detail}`;
      if (this.netChip.title !== netTip) this.netChip.title = netTip;
      const tip = runwayHint(state);
      if (this.cash.title !== tip) this.cash.title = tip;
      const cpp = cppStatus(state);
      this.cppChip.hidden = cpp === null;
      if (cpp) {
        setText(this.cpp, cpp.text);
        for (const band of ['green', 'amber', 'red'] as const) this.cppChip.classList.toggle(`band-${band}`, cpp.band === band);
        if (this.cppChip.title !== cpp.tip) this.cppChip.title = cpp.tip;
      }
      const debt = debtStatus(state);
      this.debtChip.hidden = debt === null;
      if (debt) {
        setText(this.debt, `-${formatMoney(debt.total)}`);
        if (this.debtChip.title !== debt.tip) this.debtChip.title = debt.tip;
        setLabel(this.debtChip, `${debt.text}: loans and payments`);
      }
      const covenant = covenantStatus(state);
      this.covenantChip.hidden = covenant === null;
      // Narrower screens drop the chip labels to make room for these two (see style.css).
      this.root.classList.toggle('has-debt', debt !== null || covenant !== null);
      if (covenant) {
        const prefix = covenant.text.startsWith(BANK_PREFIX) ? BANK_PREFIX : '';
        setText(this.covenantPrefix, prefix);
        setParts(this.covenant, covenant.text.slice(prefix.length));
        // A countdown is long: a narrow HUD drops its "Bank: " (the words still say it; the tooltip has it all).
        this.covenantChip.classList.toggle('is-countdown', / to call$/.test(covenant.text));
        this.covenantChip.classList.toggle('chip-warn', covenant.tone === 'warn');
        this.covenantChip.classList.toggle('chip-danger', covenant.tone === 'danger');
        if (this.covenantChip.title !== covenant.tip) this.covenantChip.title = covenant.tip;
        setLabel(this.covenantChip, `${covenant.text}: what it means`);
      }
    }

    let permitting = 0;
    let constructing = 0;
    for (const asset of [...state.network.spans, ...state.network.cabinets]) {
      if (asset.stage === 'permitting') permitting++;
      else if (asset.stage === 'constructing') constructing++;
    }
    setText(this.building, formatNumber(permitting + constructing));
    const busy = permitting + constructing > 0;
    this.root.classList.toggle('idle', !busy);
    const tip = `${formatNumber(permitting)} permitting, ${formatNumber(constructing)} with crews on site${busy ? '. Select to watch' : ''}`;
    if (this.buildingChip.title !== tip) this.buildingChip.title = tip;
    if (this.buildingChip.disabled === busy) this.buildingChip.disabled = !busy;
  }

  /**
   * Show or hide the whole company name under the label (spec E): a tap on
   * the name toggles it; a tap elsewhere, Escape or a few seconds hide it.
   */
  showName(show: boolean): void {
    if (this.nameTimer !== null) {
      clearTimeout(this.nameTimer);
      this.nameTimer = null;
    }
    this.companyFull.hidden = !show;
    this.company.setAttribute('aria-expanded', String(show));
    this.when.classList.toggle('name-open', show);
    if (show) {
      document.addEventListener('pointerdown', this.closeNameOutside, true);
      document.addEventListener('keydown', this.closeNameKey);
      this.nameTimer = setTimeout(() => this.showName(false), NAME_SHOWN_MS);
    } else {
      document.removeEventListener('pointerdown', this.closeNameOutside, true);
      document.removeEventListener('keydown', this.closeNameKey);
    }
  }
}

/** How long a tap shows the whole company name. */
export const NAME_SHOWN_MS = 6_000;

function setLabel(node: HTMLElement, label: string): void {
  if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
}
