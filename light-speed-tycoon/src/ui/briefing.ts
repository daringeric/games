// The month-end summary (round 4, the owner's own idea; still "the briefing"
// in code, the menu and the dialog's name): at a month close the game pauses
// and a sheet shows how the period went; Continue picks the game up at the
// speed the player had.
//
// The first view is read in three seconds (the owner: fewer words, more
// pictures): the accountant's face with a mood to match, the month, how much
// cash moved (an arrow, a sign and a color) and what is left; money in and
// money out as two thick bars on one scale, each part a picture and an
// amount (a tap on an amount opens its lines); the customers as people,
// joined, left and a ring for the share of homes; a fuel gauge only while the
// business burns cash; and one next step, said by the person whose job it is,
// with the figure that matters and one button. Every sentence that left the
// screen is still there for screen readers, and everything else is one tap
// away in "See the full books": what needs attention, the glance tiles, the
// itemized money, every notice, the look ahead, how often this shows, and
// "More figures" for the latest month (panel.reportRows), each trade term
// beside its plain meaning. The report panel opens these books on their own
// (openBooks): not a month-end briefing, Close returns to the game. No jargon
// on the first view (no leverage, covenant, DSCR, ARR, OCF, bps or ×); debt
// is never success green.
//
// The data is advisor.buildBriefing (pure sim: Briefing.story, money, cash,
// attention, advice); this file only turns it into words (summaryView, pure
// and unit-tested; it sums ledger lines and formats, never invents a money
// figure) and DOM (BriefingSheet). Snoozes go through deps.dispatch
// (snoozeAdvice), and a close-time briefing records what it showed
// (noteAdviceShown) once per report. How often it shows is a per-browser
// preference (localStorage 'lst:briefing'), never game state: every month,
// every quarter, or only at real trouble (default: troubles()). Pages
// opened with ?debug=1 (every e2e test) start with it off unless the URL
// asks for it with ?briefing=1 (the stored preference) or
// ?briefing=<frequency>; the debug hook's setBriefing switches it too.
//
// Owner: ui-summary workstream (round 4c/4d); ui-briefing / briefing-advisor-polish before.

import { briefingBuiltOn, buildBriefing, closeDayOf } from '../sim/advisor';
import { ADVICE_SNOOZE_MONTHS, ADVICE_SNOOZE_URGENT_MONTHS } from '../sim/balance';
import { MONTH_ABBR, dateOf, formatDate } from '../sim/calendar';
import { healthLevel } from '../sim/debt';
import type {
  AdviceAction,
  AdviceId,
  AdviceSeverity,
  AttentionItem,
  BankHealthLevel,
  Briefing,
  BriefingCash,
  BriefingChange,
  BriefingChangeKey,
  BriefingStory,
  Command,
  CommandResult,
  CppBand,
  CovenantStage,
  GameState,
  MoneyGroupKey,
  MoneyLine,
  MoneyLineKey,
  MonthlyReport,
  Notice,
} from '../sim/types';
import { faceEl } from './cast';
import type { CastId, Mood } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { DEBUG_PARAM } from './debugHook';
import { el, icon } from './dom';
import { formatMaybeMoney, formatMoney, formatMonthLong, formatNumber, formatPercent, formatPoints, formatSignedMoney, plural } from './format';
import { factEl, flagEl, pic, stackEl } from './glance';
import type { Fact, Flag, GlanceTone } from './glance';
import { HEALTH_TONE, HEALTH_WORD, healthTitleOf } from './health';
import type { HealthTone } from './health';
import { ICONS } from './icons';
import { noticeTone } from './overlays';
import type { ToastTone } from './overlays';
// panel.ts imports this module's view model too: both use each other's exports only inside functions.
import { reportRows, subscriberMovements } from './panel';
import type { ReportRow } from './panel';
import type { PictureId } from './pictures';

// ---------------------------------------------------------------------------
// The preference: how often the briefing shows
// ---------------------------------------------------------------------------

/** How often the briefing shows (the sheet's picture tiles). */
export type BriefingFrequency = 'monthly' | 'quarterly' | 'attention';
/** A page's setting: a frequency, or 'off' (debug pages and tests, unless asked). */
export type BriefingSetting = BriefingFrequency | 'off';

export const BRIEFING_FREQUENCIES: readonly BriefingFrequency[] = ['monthly', 'quarterly', 'attention'];
/** Each choice as the sheet shows it: a picture, a word or two, and the whole of it as its tooltip. */
export const FREQUENCY_LABEL: Readonly<Record<BriefingFrequency, { pic: PictureId; text: string; detail: string }>> = {
  monthly: { pic: 'calendar', text: 'Monthly', detail: 'At every month close' },
  quarterly: { pic: 'clock', text: 'Quarterly', detail: 'Every third month close: March, June, September and December' },
  attention: { pic: 'warn', text: 'Only trouble', detail: 'Only when cash or the bank is in real trouble' },
};
export const DEFAULT_BRIEFING_FREQUENCY: BriefingFrequency = 'attention';
/** localStorage key of the preference. */
export const BRIEFING_STORAGE_KEY = 'lst:briefing';
/** URL parameter that turns briefings on for a debug page: '1' (the stored preference) or a frequency; '0' / 'off' turn them off. */
export const BRIEFING_PARAM = 'briefing';
/** Months a quarterly briefing covers. */
export const QUARTER_MONTHS = 3;

export function isBriefingFrequency(value: unknown): value is BriefingFrequency {
  return typeof value === 'string' && (BRIEFING_FREQUENCIES as readonly string[]).includes(value);
}

/** Months a briefing at this setting covers: a quarter for 'quarterly', else one month. */
export function briefingSpan(setting: BriefingSetting): number {
  return setting === 'quarterly' ? QUARTER_MONTHS : 1;
}

/** Real trouble: what stops the game at a close when the player asked for trouble only. */
export type Trouble =
  /** Cash is below zero. */
  | 'cashGone'
  /** This close's loan payment was missed. */
  | 'missedPayment'
  /** The next loan payment is more than the cash expected then. */
  | 'cannotPay'
  /** The bank raised the interest, stopped the borrowing or called the loans, or its opinion got worse at this close. */
  | 'bank'
  /** Running the business empties the cash in under RUNWAY_TROUBLE_MONTHS months. */
  | 'runway';

export const RUNWAY_TROUBLE_MONTHS = 3;

type TroubleFigures = Pick<Briefing, 'headline' | 'forward' | 'report' | 'previous'>;

const STAGE_RANK: Readonly<Record<CovenantStage, number>> = { compliant: 0, warning: 1, penalty: 2, frozen: 3 };

/**
 * The trouble at a close, worst first; empty when it can wait. Money and the
 * bank only: storms, full cabinets and the cable company's promos have their
 * own faces on the map (events.ts), so they never stop the game.
 */
export function troubles(b: TroubleFigures): Trouble[] {
  const out: Trouble[] = [];
  if (b.headline.cash < 0) out.push('cashGone');
  if (b.report.debt?.missedPayment) out.push('missedPayment');
  if (b.forward.nextPayment > 0 && b.forward.projectedCash < 0) out.push('cannotPay');
  const health = briefingHealth(b);
  const now = STAGE_RANK[b.report.debt?.stage ?? 'compliant'];
  const before = STAGE_RANK[b.previous?.debt?.stage ?? 'compliant'];
  if (health.called || health.level === 'penalty' || health.level === 'frozen' || now > before) out.push('bank');
  if (b.forward.runwayMonths !== null && b.forward.runwayMonths < RUNWAY_TROUBLE_MONTHS) out.push('runway');
  return out;
}

/**
 * Whether the close of `report` gets a briefing at `setting`: monthly always;
 * quarterly at the close of a quarter's last month (Mar, Jun, Sep, Dec);
 * attention-only at real trouble (troubles; pass null before building the
 * briefing: false); off never.
 */
export function briefingDue(report: Pick<MonthlyReport, 'month'>, briefing: TroubleFigures | null, setting: BriefingSetting): boolean {
  switch (setting) {
    case 'monthly':
      return true;
    case 'quarterly':
      return report.month % QUARTER_MONTHS === 0;
    case 'attention':
      return briefing !== null && troubles(briefing).length > 0;
    case 'off':
      return false;
  }
}

/**
 * The briefing to show for the close that just wrote `report` (the latest),
 * or null when none is due at `setting` or the game has ended (the game-over
 * dialog shows instead). Pure: buildBriefing only reads the state.
 */
export function briefingAtClose(state: GameState, report: MonthlyReport, setting: BriefingSetting): Briefing | null {
  if (setting === 'off' || state.gameOver) return null;
  // Quarterly needs no briefing to decide; attention-only needs one built.
  if (setting === 'quarterly' && !briefingDue(report, null, setting)) return null;
  const briefing = buildBriefing(state, briefingSpan(setting));
  return briefing && briefingDue(report, briefing, setting) ? briefing : null;
}

/** The part of Storage the preference uses. */
export type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** window.localStorage, or null where reaching it throws (blocked storage) or there is none (node). */
export function browserStorage(): PreferenceStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The stored frequency; the default when there is none, it is unreadable, or storage throws. */
export function readBriefingFrequency(storage: () => PreferenceStorage | null = browserStorage): BriefingFrequency {
  try {
    const value = storage()?.getItem(BRIEFING_STORAGE_KEY);
    return isBriefingFrequency(value) ? value : DEFAULT_BRIEFING_FREQUENCY;
  } catch {
    return DEFAULT_BRIEFING_FREQUENCY;
  }
}

/** Store the frequency; false when storage is missing or throws (the choice then lasts for this page only). */
export function writeBriefingFrequency(frequency: BriefingFrequency, storage: () => PreferenceStorage | null = browserStorage): boolean {
  try {
    const target = storage();
    if (!target) return false;
    target.setItem(BRIEFING_STORAGE_KEY, frequency);
    return true;
  } catch {
    return false;
  }
}

/**
 * The setting a page starts with. `?briefing=1` uses the stored preference,
 * `?briefing=<frequency>` that frequency, `?briefing=0` / `off` none. Without
 * the parameter a debug page (`?debug=1`: every e2e test) starts off and any
 * other page uses the stored preference.
 */
export function startingBriefingSetting(search: string, stored: BriefingFrequency): BriefingSetting {
  const params = new URLSearchParams(search);
  const asked = params.get(BRIEFING_PARAM);
  const debug = params.get(DEBUG_PARAM) === '1';
  if (asked === '1') return stored;
  if (isBriefingFrequency(asked)) return asked;
  if (asked === '0' || asked === 'off') return 'off';
  return debug ? 'off' : stored;
}

/** The page's briefing setting, and the player's choice on the sheet (stored for the next visit). */
export class BriefingPreference {
  private remembered: BriefingFrequency;

  constructor(
    private setting: BriefingSetting,
    private readonly storage: () => PreferenceStorage | null = browserStorage,
  ) {
    this.remembered = setting === 'off' ? readBriefingFrequency(storage) : setting;
  }

  /** What the page does at a close now. */
  get current(): BriefingSetting {
    return this.setting;
  }

  /** The frequency the sheet's radio group shows (while off: the last one chosen or stored). */
  get frequency(): BriefingFrequency {
    return this.setting === 'off' ? this.remembered : this.setting;
  }

  /** The player chose on the sheet: use it from now on and store it; false if it could not be stored. */
  choose(frequency: BriefingFrequency): boolean {
    this.setting = frequency;
    this.remembered = frequency;
    return writeBriefingFrequency(frequency, this.storage);
  }

  /** Set this page's setting without storing it (the debug hook). */
  set(setting: BriefingSetting): void {
    this.setting = setting;
    if (setting !== 'off') this.remembered = setting;
  }
}


// ---------------------------------------------------------------------------
// The view model: a Briefing in plain words
// ---------------------------------------------------------------------------

/** "month" or "quarter": what the period is called. */
export type PeriodWord = 'month' | 'quarter';

function periodOf(b: Pick<Briefing, 'span'>): PeriodWord {
  return b.span > 1 ? 'quarter' : 'month';
}

/** "March 2028 briefing", or "Jan–Mar 2028 briefing" for a quarter: the dialog's accessible name. */
export function briefingTitle(briefing: Pick<Briefing, 'report' | 'span' | 'label'>): string {
  return `${periodLabel(briefing)} briefing`;
}

/** "The full books for March 2028": the dialog's accessible name when the report panel opens the books on their own. */
export function booksTitle(briefing: Pick<Briefing, 'report' | 'span' | 'label'>): string {
  return `The full books for ${periodLabel(briefing)}`;
}

/** "March 2028", or "Jan–Mar 2028" for a quarter. */
export function periodLabel(briefing: Pick<Briefing, 'report' | 'span' | 'label'>): string {
  if (briefing.span <= 1) return formatMonthLong(briefing.report.year, briefing.report.month);
  return briefing.label.replace(/-/g, '–');
}

/**
 * The header line over the headline: "July 2029 · Marten Run Fiber" (the
 * sheet sets it in capitals: "JULY 2029 · MARTEN RUN FIBER"), or
 * "Jul–Sep 2029 · ..." for a quarter; the period alone without a name.
 */
export function summaryKicker(b: Pick<Briefing, 'report' | 'span' | 'label'>, companyName: string): string {
  const name = companyName.trim();
  return name ? `${periodLabel(b)} · ${name}` : periodLabel(b);
}

/** The headline for each story but the bank's (spec G.1). */
export const STORY_HEADLINE: Readonly<Record<Exclude<BriefingStory, 'bank'>, string>> = {
  earned: 'You earned more than you spent',
  building: "You spent more than you earned, because you're building",
  billsShort: "Customer bills don't cover your running costs yet",
};

/** The bank's health as the summary words it (the same words as the Bank and the HUD chip: ui/health.ts). */
export interface HealthBadge {
  level: BankHealthLevel;
  /** HEALTH_WORD[level]: "Good", "Watch", "Warning", "Higher interest", "No more borrowing". */
  word: string;
  /** "Bank health: Warning", or "Bank health: Loans called". */
  text: string;
  /** HEALTH_TONE[level]; 'danger' once the loans are called. Never success green while there is trouble. */
  tone: HealthTone;
  /** The bank has called the loans (debt owed). */
  called: boolean;
}

/**
 * The bank's health at the briefing's figures: debt.healthLevel on its
 * covenant stage and figures (what debt.bankHealth(state).level says for a
 * briefing built at the close), and whether the loans are called.
 */
export function briefingHealth(b: Pick<Briefing, 'headline' | 'forward'>): HealthBadge {
  const h = b.headline;
  const level = healthLevel(h.stage, h.covenant, h.debt > 0);
  const called = b.forward.accelerationClosesLeft !== null && h.debt > 0;
  return {
    level,
    word: HEALTH_WORD[level],
    text: healthTitleOf({ level, called }),
    tone: called ? 'danger' : HEALTH_TONE[level],
    called,
  };
}

export interface SummaryHeadline {
  text: string;
  /** Amber while bills don't cover running costs; the bank's tone when the bank leads. */
  tone: 'warn' | 'danger' | null;
  /** The bank's health under the headline when the bank leads, else null. */
  health: HealthBadge | null;
}

/** The headline the period's story picks (spec G.1): the bank's trouble leads when there is any. */
export function summaryHeadline(b: Pick<Briefing, 'story' | 'headline' | 'forward'>): SummaryHeadline {
  if (b.story !== 'bank') return { text: STORY_HEADLINE[b.story], tone: b.story === 'billsShort' ? 'warn' : null, health: null };
  const health = briefingHealth(b);
  let text: string;
  if (health.called) text = 'The bank wants its loans paid back';
  else if (health.level === 'frozen') text = 'The bank has stopped your borrowing';
  else if (health.level === 'penalty') text = 'The bank raised the interest on your loans';
  else text = 'The bank is worried about your loans';
  return { text, tone: health.tone === 'ok' ? 'warn' : health.tone, health };
}

/** Every money line in plain words (the itemized lists; exhaustive, so a new key needs one). */
export const MONEY_LINE_LABEL: Readonly<Record<MoneyLineKey, string>> = {
  bills: 'Customer bills',
  borrowed: 'Borrowed',
  invested: 'From an investor',
  otherIn: 'Other',
  overheadBase: 'Base costs (any size)',
  overheadCustomers: 'Per customer (support and billing)',
  overheadPlant: 'Per cabinet and mile of cable',
  overhead: 'Overhead and support',
  payroll: 'Payroll',
  poleRent: 'Pole rent',
  internet: 'Internet circuits',
  marketing: 'Marketing',
  campaigns: 'Area pushes',
  referrals: 'Referral credits',
  repair: 'Storm and dig-in repairs',
  otherOut: 'Other',
  construction: 'New cable',
  equipment: 'Cabinets, splitters and OLT cards',
  install: 'Installs',
  refund: 'Refunds',
  interest: 'Interest and fees',
  principal: 'Paying back loans',
};

/** A line's name in a group's sub-label ("staff, customer support and pole rent"). */
export const MONEY_LINE_SHORT: Readonly<Record<MoneyLineKey, string>> = {
  bills: 'customer bills',
  borrowed: 'borrowing',
  invested: 'an investor',
  otherIn: 'other',
  overheadBase: 'base costs',
  overheadCustomers: 'customer support',
  overheadPlant: 'network upkeep',
  overhead: 'overhead and support',
  payroll: 'staff',
  poleRent: 'pole rent',
  internet: 'internet circuits',
  marketing: 'marketing',
  campaigns: 'area pushes',
  referrals: 'referral credits',
  repair: 'repairs',
  otherOut: 'other',
  construction: 'new cable',
  equipment: 'equipment',
  install: 'installs',
  refund: 'refunds',
  interest: 'interest',
  principal: 'loan payback',
};

/**
 * The order lines are listed in (spec G.3): running the business lists the
 * overhead's base / per-customer / per-plant lines (or the one overhead
 * line), then payroll, pole rent, marketing, repairs, other.
 */
const MONEY_LINE_ORDER: readonly MoneyLineKey[] = [
  'bills',
  'borrowed',
  'invested',
  'otherIn',
  'overheadBase',
  'overheadCustomers',
  'overheadPlant',
  'overhead',
  'payroll',
  'poleRent',
  'internet',
  'marketing',
  'campaigns',
  'referrals',
  'repair',
  'otherOut',
  'construction',
  'equipment',
  'install',
  'refund',
  'interest',
  'principal',
];

export const MONEY_GROUP_LABEL: Readonly<Record<MoneyGroupKey, string>> = {
  running: 'Running the business',
  building: 'Building fiber',
  loans: 'Loan payments',
};

/** One itemized line. */
export interface MoneyLineView {
  key: MoneyLineKey;
  label: string;
  amount: number;
  /** "$1,200" (a refund that nets a group reads "-$300"). */
  value: string;
}

/** A bar segment: a money-in source or a money-out group. */
export interface BarSegment {
  key: MoneyLineKey | MoneyGroupKey;
  label: string;
  amount: number;
  value: string;
  /** Its length as a share of the shared scale (0..1). */
  share: number;
}

export interface MoneyBar {
  total: number;
  /** "$25,748" */
  value: string;
  /** The bar's length as a share of the shared scale (0..1): the larger total is the full width. */
  share: number;
  segments: BarSegment[];
  /** Accessible text: "Money in $25,748: Customer bills $25,748." */
  description: string;
  /** Said instead of an empty bar ("No money came in this month."), else null. */
  empty: string | null;
}

/** A money-out group in the legend: a button that opens its lines. */
export interface MoneyGroupView {
  key: MoneyGroupKey;
  label: string;
  total: number;
  value: string;
  /** Its biggest parts in plain words ("staff, customer support and pole rent"), or "nothing this month". */
  sub: string;
  /** Building only: cost per home passed against the target, "$1,040 per home passed, target $1,000". */
  note: string | null;
  /** Its itemized lines, in MONEY_LINE_ORDER. */
  lines: MoneyLineView[];
}

/** "$1,040 per home passed, target $1,000", or "No homes passed yet, target $1,000 each". */
export function cppWords(cpp: number | null, target: number): string {
  if (cpp === null) return `No homes passed yet, target ${formatMoney(target)} each`;
  return `${formatMoney(cpp)} per home passed, target ${formatMoney(target)}`;
}

/** "a", "a and b", "a, b and c". */
function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

function lineView(line: MoneyLine): MoneyLineView {
  return { key: line.key, label: MONEY_LINE_LABEL[line.key], amount: line.amount, value: formatMoney(line.amount) };
}

function orderLines(lines: readonly MoneyLine[]): MoneyLineView[] {
  return [...lines].sort((a, b) => MONEY_LINE_ORDER.indexOf(a.key) - MONEY_LINE_ORDER.indexOf(b.key)).map(lineView);
}

/** Most parts a group's sub-label names. */
const SUB_PARTS_MAX = 3;

/**
 * What the money bars and groups read: the period's money, its span and the
 * cost per home passed. A Briefing has them all; the report panel builds
 * them for its one month from the sim (advisor.briefingMoney and the
 * report's KPIs) without the advisor's suggestions.
 */
export type MoneyFigures = Pick<Briefing, 'money' | 'span'> & { headline: Pick<Briefing['headline'], 'cpp' | 'cppTarget'> };

/** The money-out groups, always all three, with their sub-labels and lines (spec G.3). */
export function moneyGroups(b: MoneyFigures): MoneyGroupView[] {
  const period = periodOf(b);
  return (['running', 'building', 'loans'] as const).map((key) => {
    const group = b.money.groups.find((g) => g.key === key);
    const lines = group?.lines ?? [];
    const total = group?.total ?? 0;
    const biggest = [...lines].filter((l) => l.amount > 0).sort((x, y) => y.amount - x.amount);
    const parts = biggest.slice(0, SUB_PARTS_MAX).map((l) => MONEY_LINE_SHORT[l.key]);
    return {
      key,
      label: MONEY_GROUP_LABEL[key],
      total,
      value: formatMoney(total),
      sub: total > 0 && parts.length > 0 ? listWords(parts) : `nothing this ${period}`,
      note: key === 'building' ? cppWords(b.headline.cpp, b.headline.cppTarget) : null,
      lines: orderLines(lines),
    };
  });
}

/**
 * The two bars on one scale (the larger of money in and money out is the
 * full width), so their lengths compare honestly. Money in is split by
 * source (customer bills, borrowed, an investor, other: only those that are not zero);
 * money out by group.
 */
export function moneyBars(b: MoneyFigures): { scale: number; in: MoneyBar; out: MoneyBar; inLegend: boolean } {
  const { money } = b;
  const period = periodOf(b);
  const scale = Math.max(money.in, money.out);
  const share = (amount: number) => (scale > 0 ? amount / scale : 0);
  const sources = money.inLines.filter((l) => l.amount > 0);
  const inSegments: BarSegment[] = sources.map((l) => ({
    key: l.key,
    label: MONEY_LINE_LABEL[l.key],
    amount: l.amount,
    value: formatMoney(l.amount),
    share: share(l.amount),
  }));
  const groups = moneyGroups(b);
  const outSegments: BarSegment[] = groups
    .filter((g) => g.total > 0)
    .map((g) => ({ key: g.key, label: g.label, amount: g.total, value: g.value, share: share(g.total) }));
  const describe = (name: string, total: number, segments: BarSegment[]) =>
    segments.length === 0 ? `${name} ${formatMoney(total)}.` : `${name} ${formatMoney(total)}: ${segments.map((s) => `${s.label} ${s.value}`).join(', ')}.`;
  return {
    scale,
    in: {
      total: money.in,
      value: formatMoney(money.in),
      share: share(money.in),
      segments: inSegments,
      description: describe('Money in', money.in, inSegments),
      empty: money.in > 0 ? null : `No money came in this ${period}.`,
    },
    out: {
      total: money.out,
      value: formatMoney(money.out),
      share: share(money.out),
      segments: outSegments,
      description: describe('Money out', money.out, outSegments),
      empty: money.out > 0 ? null : `Nothing went out this ${period}.`,
    },
    // Customer bills alone are the total itself.
    inLegend: inSegments.length > 0 && !(inSegments.length === 1 && inSegments[0]!.key === 'bills'),
  };
}

/** A sentence in parts, some set in bold ("At this pace your cash lasts **about 10 months**."). */
export type Words = { text: string; strong?: boolean }[];

/** The words of a sentence in parts, joined. */
export function wordsText(words: Words): string {
  return words.map((w) => w.text).join('');
}

export interface CashCardView {
  /** "Cash went down $4,479" / "Cash went up $1,200" / "Cash stayed the same". */
  headline: string;
  /** "$43,753 left", or "$2,100 overdrawn". */
  left: string;
  direction: 'up' | 'down' | 'flat';
  /** The sentences under it (spec G.4). */
  lines: Words[];
}

/** Months of runway in plain words: "about 10 months", or "about 3 years" from two years on (a slow burn on a big purse is not "about 158 months"). */
export function runwayPhrase(months: number): string {
  return months >= 24 ? `about ${plural(Math.round(months / 12), 'year')}` : `about ${plural(months, 'month')}`;
}

/**
 * The cash card's heading and what is left: "Cash went down $4,479" and
 * "$43,753 left" (or "went up", "stayed the same", "$2,100 overdrawn").
 * Shared by the summary's cash card and the report panel's cash line.
 */
export function cashHeadline(cash: Pick<BriefingCash, 'change' | 'end'>): Pick<CashCardView, 'headline' | 'left' | 'direction'> {
  const change = cash.change;
  return {
    headline: change < 0 ? `Cash went down ${formatMoney(-change)}` : change > 0 ? `Cash went up ${formatMoney(change)}` : 'Cash stayed the same',
    left: cash.end < 0 ? `${formatMoney(-cash.end)} overdrawn` : `${formatMoney(cash.end)} left`,
    direction: change < 0 ? 'down' : change > 0 ? 'up' : 'flat',
  };
}

/**
 * The cash card (spec G.4): how much cash moved and what is left; when it
 * fell, how long it lasts at this pace (BriefingCash.paceMonths: the
 * period's own pace, building included, as the mockup reads); when the
 * period built fiber, what running the business alone made
 * (BriefingCash.withoutBuilding), or plainly that the bills don't cover the
 * running costs yet; when it rose, how much a month (and how much of it was
 * borrowed or an investor's).
 */
export function cashCard(b: Pick<Briefing, 'cash' | 'money' | 'story' | 'span'>): CashCardView {
  const { cash } = b;
  const period = periodOf(b);
  const change = cash.change;
  const { headline, left, direction } = cashHeadline(cash);
  const lines: Words[] = [];
  const outside = outsideMoney(b);
  if (change < 0 && cash.paceMonths !== null) {
    lines.push(
      cash.paceMonths <= 0
        ? [{ text: 'At this pace your cash runs out ' }, { text: 'before the next month close', strong: true }, { text: '.' }]
        : [{ text: 'At this pace your cash lasts ' }, { text: runwayPhrase(cash.paceMonths), strong: true }, { text: '.' }],
    );
  }
  if (change > 0) {
    if (outside.total > 0) {
      const own = change - outside.total;
      const amount = formatMoney(outside.total);
      const from = outside.invested === 0 ? 'you borrowed' : outside.borrowed === 0 ? 'your investor put in' : 'you borrowed or your investor put in';
      lines.push(
        own > 0
          ? [{ text: 'That includes ' }, { text: amount, strong: true }, { text: ` ${from}; without it you'd still have added ${formatMoney(own)}.` }]
          : [
              { text: outside.invested === 0 ? 'You borrowed ' : outside.borrowed === 0 ? 'Your investor put in ' : 'Your loans and your investor brought ' },
              { text: amount, strong: true },
              { text: own < 0 ? `; without it your cash would have gone down ${formatMoney(-own)}.` : '; without it your cash would have stayed the same.' },
            ],
      );
    } else {
      lines.push([{ text: 'At this pace you add ' }, { text: `about ${formatMoney(cash.perMonth)}`, strong: true }, { text: ' a month.' }]);
    }
  }
  if (cash.building && b.story !== 'earned') {
    if (cash.withoutBuilding > 0) {
      lines.push([{ text: "Building is your choice: without it you'd have made " }, { text: formatMoney(cash.withoutBuilding), strong: true }, { text: ` this ${period}.` }]);
    } else if (cash.withoutBuilding < 0) {
      lines.push([
        { text: "Customer bills don't cover your running costs yet: even without building you'd have lost " },
        { text: formatMoney(-cash.withoutBuilding), strong: true },
        { text: ` this ${period}.` },
      ]);
    } else {
      lines.push([{ text: "Without building you'd have just broken even: customer bills barely cover your running costs." }]);
    }
  }
  return { headline, left, direction, lines };
}

/** The customers line (spec G.5): "**372 customers** (+9). 38% of the homes you pass buy from you." Null without subscriber figures (an old report). */
export function customersLine(b: Pick<Briefing, 'headline' | 'changes'>): Words | null {
  const subs = b.headline.subscribers;
  if (subs === null) return null;
  const delta = b.changes.find((c) => c.key === 'subscribers')?.delta ?? null;
  const moved = delta === null ? '' : ` (${delta >= 0 ? '+' : '-'}${formatNumber(Math.abs(delta))})`;
  const take = b.headline.takeRate;
  return [
    { text: plural(subs, 'customer'), strong: true },
    { text: `${moved}. ` },
    { text: take === null ? 'No homes passed yet.' : `${formatPercent(take)} of the homes you pass buy from you.` },
  ];
}

/** "See customers": the Customers dashboard (main.ts opens it for this action). */
export const SEE_CUSTOMERS: AdviceAction = { kind: 'openPanel', panel: 'customers' };

export interface AttentionLine {
  kind: AttentionItem['kind'];
  /** One short plain line. */
  text: string;
  /** "Open the Bank" for the bank's lines, "Show me" for a place. */
  button: string;
  action: AdviceAction;
  tone: 'warn' | 'danger';
}

const BANK_ATTENTION: ReadonlySet<AttentionItem['kind']> = new Set(['bankStage', 'bankWatch', 'loansCalled']);

/** CovenantStage -> its health level (compliant reads Good here: a step-up is never to compliant). */
function stageLevel(stage: CovenantStage | null): BankHealthLevel {
  return stage === null || stage === 'compliant' ? 'good' : stage;
}

/** A "Needs attention" item in one short plain line, with its button (spec G.6). */
export function attentionLine(item: AttentionItem): AttentionLine {
  const bank = BANK_ATTENTION.has(item.kind);
  const button = bank ? 'Open the Bank' : 'Show me';
  const place = item.place;
  let text: string;
  let tone: 'warn' | 'danger' = 'warn';
  switch (item.kind) {
    case 'bankStage': {
      const level = stageLevel(item.stage);
      text = `Bank health is now ${HEALTH_WORD[level]}: you went over a bank limit at the month close.`;
      tone = HEALTH_TONE[level] === 'danger' ? 'danger' : 'warn';
      break;
    }
    case 'bankWatch':
      text = `Bank health: ${HEALTH_WORD.watch}. If the month closed today you'd fail a bank check.`;
      break;
    case 'loansCalled':
      text = item.count === null ? 'The bank has asked for every loan back.' : `The bank wants every loan back within ${plural(item.count, 'month close')}.`;
      tone = 'danger';
      break;
    case 'outage': {
      const n = item.count ?? 1;
      if (place === null) text = `${plural(n, 'cable span')} ${n === 1 ? 'is' : 'are'} out of service.`;
      else text = n === 1 ? `Cable is out of service on ${place}.` : `${plural(n, 'cable span')} are out of service, one on ${place}.`;
      tone = 'danger';
      break;
    }
    case 'storm': {
      const n = item.count ?? 1;
      const where = place === null ? '' : ` near ${place}`;
      text = n === 1 ? `A storm hit${where}. The damage is repaired.` : `${plural(n, 'storm')} hit, the last${where}. The damage is repaired.`;
      break;
    }
    case 'cabinetFull': {
      const at = place === null ? 'A cabinet' : `The cabinet at ${place}`;
      text = item.count !== null && item.count > 0 ? `${at} is full: ${plural(item.count, 'home')} waiting.` : `${at} is full and turning signups away.`;
      break;
    }
  }
  return { kind: item.kind, text, button, action: item.action, tone };
}

/** The longest anyone may talk (docs/light-speed-tycoon/characters.md). */
export const SAY_WORDS = 8;

const wordCount = (text: string) => text.split(/\s+/).filter((w) => /[a-z\d]/i.test(w)).length;

/** Who brings each kind of suggestion, what it is about, and what they say when its title is too long. */
const STEP: Readonly<Record<AdviceId, { who: CastId; pic: PictureId; say: string }>> = {
  paymentShort: { who: 'banker', pic: 'bank', say: 'Raise cash for the loan payment' },
  loansCalled: { who: 'banker', pic: 'bank', say: 'Pay back what you owe' },
  covenantCure: { who: 'banker', pic: 'bank', say: "Pass the bank's checks again" },
  frozenSweep: { who: 'banker', pic: 'bank', say: 'Get your borrowing back' },
  cashRunway: { who: 'accountant', pic: 'clock', say: 'Stretch every cent of cash' },
  addSplitter: { who: 'engineer', pic: 'splitter', say: 'Time to split more light' },
  addOltCard: { who: 'engineer', pic: 'dots', say: 'Slot a fresh OLT line card' },
  orderCircuit: { who: 'engineer', pic: 'globe', say: 'Order an internet circuit' },
  outages: { who: 'crew', pic: 'down', say: 'Cable is down' },
  stormUnderground: { who: 'crew', pic: 'ground', say: 'Bury this storm-hit line' },
  incumbentPromo: { who: 'rival', pic: 'megaphone', say: 'My cable promo is coaxing them back!' },
  takeRate: { who: 'care', pic: 'house', say: 'Sign up more homes' },
  pricing: { who: 'care', pic: 'tag', say: 'Change a plan price' },
  lineup: { who: 'care', pic: 'tag', say: 'Offer a cheaper plan' },
  support: { who: 'care', pic: 'happy', say: 'Change your support level' },
  growCustomers: { who: 'care', pic: 'join', say: 'Sign up more homes' },
  redCpp: { who: 'banker', pic: 'house', say: 'Build where homes cost less' },
  firstBuild: { who: 'engineer', pic: 'cabinet', say: 'Let’s light your first blocks!' },
  expand: { who: 'engineer', pic: 'cabinet', say: 'Build your next cabinet' },
  openTown: { who: 'engineer', pic: 'house', say: 'Ready to light another town!' },
};

/** An advice title in at most SAY_WORDS words (the rival boasts instead): whole, else its first street only ("Elm St & 3rd Ave" is on the map anyway), else the kind's own words. */
export function stepSays(a: Pick<Briefing['advice'][number], 'id' | 'title'>): string {
  if (STEP[a.id].who === 'rival') return STEP[a.id].say;
  if (wordCount(a.title) <= SAY_WORDS) return a.title;
  const street = a.title.replace(/ & .*$/, '');
  return wordCount(street) <= SAY_WORDS ? street : STEP[a.id].say;
}

/** What a suggestion costs each month rather than once. */
const MONTHLY_COST = /^(support:|growCustomers:(marketing|referrals)$)/;

/** The figure that matters for a suggestion: what it costs, else what it is about; null when a number says nothing. */
export function stepFigure(a: Pick<Briefing['advice'][number], 'id' | 'key' | 'cost'>, b: StepFigures): Fact | null {
  if (a.cost !== null && a.cost > 0) {
    const monthly = MONTHLY_COST.test(a.key);
    return { pic: 'coin', value: `${formatMoney(a.cost)}${monthly ? '/mo' : ''}`, cap: 'cost', label: monthly ? 'a month' : 'to do it' };
  }
  const { headline: h, forward: f } = b;
  switch (a.id) {
    case 'paymentShort':
      return { pic: 'cash', value: formatMoney(f.projectedCash), cap: 'cash after payment', label: 'cash expected after the next loan payment', tone: f.projectedCash < 0 ? 'bad' : 'warn' };
    case 'loansCalled':
    case 'covenantCure':
    case 'frozenSweep':
      return { pic: 'cash', value: formatMoney(h.debt), cap: 'you owe', label: 'owed to the bank', tone: 'warn' };
    case 'cashRunway':
      return f.runwayMonths === null ? null : { pic: 'cash', value: shortMonths(f.runwayMonths), cap: 'cash lasts', label: 'until the cash is gone', tone: runwayTone(f.runwayMonths) };
    case 'outages': {
      const out = b.attention.find((i) => i.kind === 'outage')?.count ?? null;
      return out === null ? null : { pic: 'air', value: formatNumber(out), cap: 'cables down', label: `cable ${out === 1 ? 'span' : 'spans'} out of service`, tone: 'bad' };
    }
    case 'takeRate':
    case 'growCustomers':
      return h.takeRate === null ? null : { pic: 'house', value: formatPercent(h.takeRate), cap: 'of homes buy', label: 'of the homes you pass buy from you' };
    case 'redCpp':
      return h.cpp === null ? null : { pic: 'coin', value: formatMoney(h.cpp), cap: 'cost per home', label: `per home passed; the target is ${formatMoney(h.cppTarget)}`, tone: 'warn' };
    default:
      return null;
  }
}

type StepFigures = Pick<Briefing, 'headline' | 'forward' | 'attention'>;

function stepMood(a: Pick<Briefing['advice'][number], 'id' | 'severity'>): Mood {
  if (a.id === 'incumbentPromo') return 'delighted';
  if (a.severity === 'urgent') return 'alarmed';
  return a.severity === 'important' ? 'explaining' : 'friendly';
}

/** A suggestion as the summary shows it: the next step, or one of the more tips. */
export interface StepCard {
  id: AdviceId;
  /** Advice.key: what Later snoozes. */
  key: string;
  severity: AdviceSeverity;
  who: CastId;
  mood: Mood;
  /** What it is about. */
  pic: PictureId;
  /** The title in at most SAY_WORDS words. */
  say: string;
  figure: Fact | null;
  title: string;
  why: string;
  /** The longer reasoning behind the card's own disclosure, or null. */
  detail: string | null;
  /** "Show me", "Open Pricing", ...: Advice.actionLabel. */
  actionLabel: string;
  action: AdviceAction;
  /** Later's tooltip: "Hide this for 3 months", or "until next month" for urgent advice. */
  snoozeHint: string;
}

/** How long Later hides a suggestion: "Hide this for 3 months" (ADVICE_SNOOZE_MONTHS), or "Hide this until next month" (urgent: ADVICE_SNOOZE_URGENT_MONTHS). */
export function snoozeHint(severity: AdviceSeverity): string {
  const months = Math.max(1, severity === 'urgent' ? ADVICE_SNOOZE_URGENT_MONTHS : ADVICE_SNOOZE_MONTHS);
  return months === 1 ? 'Hide this until next month' : `Hide this for ${months} months`;
}

function stepCard(a: Briefing['advice'][number], b: StepFigures): StepCard {
  return {
    id: a.id,
    key: a.key,
    severity: a.severity,
    who: STEP[a.id].who,
    mood: stepMood(a),
    pic: STEP[a.id].pic,
    say: stepSays(a),
    figure: stepFigure(a, b),
    title: a.title,
    why: a.why,
    detail: a.detail && a.detail.trim() ? a.detail : null,
    actionLabel: a.actionLabel,
    action: a.action,
    snoozeHint: snoozeHint(a.severity),
  };
}

export interface NextStepView {
  /** advice[0], or null when the advisor has nothing. */
  next: StepCard | null;
  /** The rest of the advice. */
  tips: StepCard[];
  /** "2 more tips" / "1 more tip", or null with none. */
  tipsLabel: string | null;
  snoozed: number;
  /** "1 snoozed suggestion", or null with none. */
  snoozedText: string | null;
  /** Said instead of a card when there is no advice (never "Nothing pressing" while cash falls), else null. */
  empty: string | null;
  /** The same in at most SAY_WORDS words, or null. */
  emptySays: string | null;
}

/** "Your next step" and the more tips (spec G.7). */
export function nextStep(b: Pick<Briefing, 'advice' | 'snoozed' | 'cash'> & StepFigures): NextStepView {
  const cards = b.advice.map((a) => stepCard(a, b));
  const tips = cards.slice(1);
  let empty: string | null = null;
  let emptySays: string | null = null;
  if (cards.length === 0) {
    emptySays = b.cash.change < 0 ? 'No tips this time.' : 'All green lights. Keep building!';
    empty = b.cash.change < 0 ? 'No suggestion right now. See the full books for where the money goes.' : 'Nothing pressing right now. Keep building and signing people up.';
  }
  return {
    next: cards[0] ?? null,
    tips,
    tipsLabel: tips.length > 0 ? plural(tips.length, 'more tip') : null,
    snoozed: b.snoozed,
    snoozedText: b.snoozed > 0 ? plural(b.snoozed, 'snoozed suggestion') : null,
    empty,
    emptySays,
  };
}

// --- The month at a glance -----------------------------------------------------

/** "2 months", "3 years" from two years on, "<1 month". */
function shortMonths(months: number): string {
  if (months < 1) return '<1 month';
  return months >= 24 ? plural(Math.round(months / 12), 'year') : plural(months, 'month');
}

const runwayTone = (months: number): GlanceTone => (months < RUNWAY_TROUBLE_MONTHS ? 'bad' : months <= 6 ? 'warn' : 'plain');

/** The fuel gauge is full at a year of cash. */
const GAUGE_FULL_MONTHS = 12;

/** How long the cash lasts, drawn as a fuel gauge. */
export interface FuelGauge {
  /** Where the needle points (0 empty .. 1 full). */
  at: number;
  text: string;
  label: string;
  tone: GlanceTone;
}

/** Money that came in from outside the business: borrowed, or put in by an investor. */
function outsideMoney(b: Pick<Briefing, 'money'>): { borrowed: number; invested: number; total: number } {
  const of = (key: MoneyLineKey) => b.money.inLines.find((l) => l.key === key)?.amount ?? 0;
  const borrowed = of('borrowed');
  const invested = of('invested');
  return { borrowed, invested, total: borrowed + invested };
}

/** The period in one look: the accountant's mood, the cash that moved, what is left and what to know about it. */
export interface MonthLook {
  mood: Mood;
  direction: 'up' | 'down' | 'flat';
  /** "+$1,200" / "-$4,479" / "$0" */
  change: string;
  /** Good, or bad; careful when the cash went into building, or only rose because it was borrowed or an investor's. */
  tone: GlanceTone;
  left: Fact;
  /** Why, in a word or two each: building, bills that do not cover the costs, the bank. */
  flags: Flag[];
  /** Only while running the business burns cash. */
  fuel: FuelGauge | null;
}

/** The first view's top. Pure. */
export function monthLook(b: Pick<Briefing, 'cash' | 'money' | 'story' | 'span'> & TroubleFigures): MonthLook {
  const { cash } = b;
  const trouble = troubles(b);
  const health = briefingHealth(b);
  const { direction } = cashHeadline(cash);
  const outside = outsideMoney(b).total;
  const months = cash.runwayMonths;
  const flags: Flag[] = [];
  const headline = summaryHeadline(b);
  if (trouble.includes('missedPayment')) flags.push({ pic: 'bank', text: 'Payment missed', tone: 'bad', detail: 'The loan payment at this close was missed' });
  else if (trouble.includes('cannotPay')) flags.push({ pic: 'bank', text: 'Payment at risk', tone: 'bad', detail: `Not enough cash expected for the ${formatMoney(b.forward.nextPayment)} loan payment at the next month close` });
  if (b.story === 'bank') flags.push({ pic: 'bank', text: health.called ? 'Loans called' : health.word, tone: health.tone === 'danger' ? 'bad' : 'warn', detail: `${headline.text}. ${health.text}` });
  else if (flags.length > 0) {
    // The payment is the news.
  } else if (b.story === 'building') flags.push({ pic: 'digger', text: 'Building', tone: 'warn', detail: headline.text });
  else if (b.story === 'billsShort') flags.push({ pic: 'people', text: 'Revenue too low', tone: 'warn', detail: headline.text });
  const alarming = trouble.some((t) => t !== 'bank') || health.tone === 'danger';
  return {
    mood: alarming ? 'alarmed' : trouble.length > 0 || b.story === 'billsShort' || b.story === 'bank' ? 'worried' : b.story === 'building' ? 'explaining' : cash.change > 0 ? 'delighted' : 'friendly',
    direction,
    change: cash.change === 0 ? formatMoney(0) : formatSignedMoney(cash.change),
    tone: direction === 'flat' ? 'plain' : direction === 'up' ? (cash.change > outside ? 'good' : 'plain') : b.story === 'building' ? 'warn' : 'bad',
    left: { pic: 'cash', value: formatMoney(cash.end), cap: cash.end < 0 ? 'overdrawn' : 'cash left', label: cash.end < 0 ? 'overdrawn' : 'in the bank', ...(cash.end < 0 ? { tone: 'bad' as const } : {}) },
    flags,
    fuel:
      months === null
        ? null
        : { at: Math.min(1, months / GAUGE_FULL_MONTHS), text: shortMonths(months), label: `At what running the business costs, your cash lasts ${months < 1 ? 'less than a month' : runwayPhrase(months)}`, tone: runwayTone(months) },
  };
}

/** The customers in pictures: how many, who joined and left, and the share of homes. */
export interface PeopleLook {
  facts: Fact[];
  /** Share of the homes you pass (0..1), or null with none passed. */
  share: number | null;
}

/** Null without subscriber figures (an old report). A quarter has only its total change: one figure, joined or left. */
export function peopleLook(b: Pick<Briefing, 'headline' | 'changes' | 'report' | 'span'>): PeopleLook | null {
  const subs = b.headline.subscribers;
  if (subs === null) return null;
  const facts: Fact[] = [{ pic: 'people', value: formatNumber(subs), cap: subs === 1 ? 'customer' : 'customers', label: subs === 1 ? 'customer' : 'customers' }];
  const joined = (n: number, label: string): Fact => ({ pic: 'join', value: `+${formatNumber(n)}`, cap: 'joined', label, tone: n > 0 ? 'good' : 'plain' });
  const left = (n: number, label: string): Fact => ({ pic: 'leave', value: n > 0 ? `-${formatNumber(n)}` : '0', cap: 'left', label, tone: n > 0 ? 'bad' : 'plain' });
  const stats = b.report.stats;
  if (b.span === 1 && stats) {
    facts.push(joined(stats.grossAdds, 'joined this month'), left(stats.churned + stats.lostService, 'left this month'));
  } else {
    const delta = b.changes.find((c) => c.key === 'subscribers')?.delta ?? null;
    if (delta !== null) facts.push(delta < 0 ? left(-delta, `fewer than the ${periodOf(b)} before`) : joined(delta, `more than the ${periodOf(b)} before`));
  }
  return { facts, share: b.headline.takeRate };
}

/** A money line or group as a picture: people pay, crews run, diggers build, the bank lends and is paid. */
export const MONEY_PIC: Readonly<Partial<Record<MoneyLineKey | MoneyGroupKey, PictureId>>> = {
  bills: 'people',
  borrowed: 'bank',
  invested: 'cash',
  otherIn: 'refund',
  running: 'wrench',
  building: 'digger',
  loans: 'bank',
};

// --- The full books ----------------------------------------------------------

export type GlanceKey = 'net' | 'cash' | 'subscribers' | 'passings' | 'takeRate' | 'cpp' | 'debt';

/** The full books' tiles, in order: each also carries its change against the period before. */
export const GLANCE_KEYS: readonly GlanceKey[] = ['net', 'cash', 'subscribers', 'passings', 'takeRate', 'cpp', 'debt'];

export type ChangeDirection = 'up' | 'down' | 'flat';

/** A tile's change against the period before, in words (never color alone). */
export interface TileChange {
  direction: ChangeDirection | null;
  /** "up $1,200", "down 2.1 pts", "no change". */
  text: string;
  /** "was $9,800" for the earlier figure, or null. */
  before: string | null;
  /** Good or bad news by BriefingChange.upIsGood; debt is always neutral. */
  tone: 'good' | 'bad' | 'neutral';
}

export interface GlanceTile {
  key: GlanceKey;
  label: string;
  value: string;
  /** Small print under the value (the cost-per-home band and target, the bank's health, the month's subscriber moves), or null. */
  detail: string | null;
  /** Coloring, always alongside words: negative money, the cost-per-home band, or the bank's tone. Never success green on debt. */
  tone: 'negative' | CppBand | 'warn' | 'danger' | null;
  /** Its change against the period before (null on the first briefing, or with nothing to compare). */
  change: TileChange | null;
}

export interface ChangeRow {
  key: BriefingChangeKey;
  label: string;
  /** This period's figure ('–' when it does not exist). */
  value: string;
  direction: ChangeDirection | null;
  /** The change in words: "up $1,200", "down 2.1 pts", "no change", or "–". */
  change: string;
  before: string | null;
  tone: 'good' | 'bad' | 'neutral';
}

export interface NoticeRow {
  id: number;
  tone: ToastTone;
  /** Spoken before the text (the tone icon is decoration): "Good news", "Heads up", "Problem". */
  toneLabel: string;
  /** "Mar 4" */
  when: string;
  text: string;
  /** Identical notices of the period folded into this row. */
  count: number;
}

export type ForwardKey = 'nextClose' | 'payment' | 'projectedCash' | 'runway' | 'called' | 'acceleration';

export interface ForwardRow {
  key: ForwardKey;
  label: string;
  value: string;
  detail: string | null;
  tone: 'negative' | 'warn' | 'danger' | null;
}

export interface BooksView {
  tiles: GlanceTile[];
  /** What changed that is not a tile (revenue, operating cash flow); empty with nothing to compare. */
  changes: ChangeRow[];
  /** "March" / "the quarter before", or null. */
  comparedWith: string | null;
  /** Money in, itemized. */
  moneyIn: MoneyLineView[];
  /** Money out by group, itemized (every group, even at $0). */
  moneyOut: MoneyGroupView[];
  inTotal: string;
  outTotal: string;
  /** The period's cash change ("+$1,200" / "-$4,479"): money in less money out. */
  net: string;
  netNegative: boolean;
  /** Every notice of the period, identical ones folded together. */
  notices: NoticeRow[];
  noticeCount: number;
  forward: ForwardRow[];
  /** "More figures for March 2028": the latest report's own month, even in a quarter. */
  moreTitle: string;
  /**
   * The rest of the latest report (panel.reportRows: average bill, marketing
   * per new customer, outages, the bank's figures, ...), the rows with
   * nothing to say left out: with the tiles and the money above, every figure
   * the old report panel listed.
   */
  more: ReportRow[];
}

const TONE_LABEL: Readonly<Record<ToastTone, string>> = { ok: 'Good news', warn: 'Heads up', err: 'Problem' };

/** Words beside the cost-per-home color (never color alone): "Far over the $1,000 target". */
export const CPP_BAND_TEXT: Readonly<Record<CppBand, string>> = {
  green: 'Within',
  amber: 'Over',
  red: 'Far over',
};

/** "Within the $1,000 target" for a band, or "Target $1,000" with nothing passed. */
export function cppTargetText(band: CppBand | null, target: number): string {
  return band === null ? `Target ${formatMoney(target)}` : `${CPP_BAND_TEXT[band]} the ${formatMoney(target)} target`;
}

/** "Mar 4" */
function shortDate(day: number): string {
  const d = dateOf(day);
  return `${MONTH_ABBR[d.month - 1]} ${d.day}`;
}

/** A notice longer than this is cut to its first sentence (or to this many characters). */
export const NOTICE_TEXT_MAX = 150;

/**
 * A notice in at most NOTICE_TEXT_MAX characters: whole when short; else its
 * first sentence, or that sentence's headline before a colon, else cut at a
 * word. The Bank and the map keep the full text.
 */
export function condenseNotice(message: string): string {
  if (message.length <= NOTICE_TEXT_MAX) return message;
  const end = message.indexOf('. ');
  if (end > 0 && end < NOTICE_TEXT_MAX) return message.slice(0, end + 1);
  const colon = message.indexOf(': ');
  if (colon >= 20 && colon < NOTICE_TEXT_MAX) return `${message.slice(0, colon)}.`;
  const cut = message.lastIndexOf(' ', NOTICE_TEXT_MAX - 1);
  return `${message.slice(0, cut > 0 ? cut : NOTICE_TEXT_MAX - 1)}…`;
}

/** The period's notices, identical ones folded together, oldest first: every one of them. */
export function noticeRows(notices: readonly Notice[], townOf: (notice: Notice) => string | null = () => null): NoticeRow[] {
  const rows: NoticeRow[] = [];
  const byText = new Map<string, NoticeRow>();
  for (const notice of notices) {
    const town = townOf(notice);
    const text = `${town === null ? '' : `${town}: `}${condenseNotice(notice.message)}`;
    const key = `${notice.kind}|${text}`;
    const seen = byText.get(key);
    if (seen) {
      seen.count++;
      continue;
    }
    const tone = noticeTone(notice);
    const row: NoticeRow = { id: notice.id, tone, toneLabel: TONE_LABEL[tone], when: shortDate(notice.day), text, count: 1 };
    byText.set(key, row);
    rows.push(row);
  }
  return rows;
}

function changeValue(change: BriefingChange, amount: number): string {
  switch (change.unit) {
    case 'money':
      return change.key === 'net' || change.key === 'operatingCashFlow' ? formatSignedMoney(amount) : formatMoney(amount);
    case 'count':
      return formatNumber(amount);
    case 'ratio':
      return formatPercent(amount);
  }
}

/**
 * One change in words: the figure, its direction and size, and whether that
 * is good news. Debt is never good or bad news by itself: its tone is
 * neutral whatever upIsGood says.
 */
export function changeRow(change: BriefingChange): ChangeRow {
  const value = change.now === null ? '–' : changeValue(change, change.now);
  const before = change.before === null ? null : `was ${changeValue(change, change.before)}`;
  if (change.delta === null) return { key: change.key, label: change.label, value, direction: null, change: '–', before, tone: 'neutral' };
  const size = change.unit === 'ratio' ? formatPoints(change.delta) : change.unit === 'money' ? formatMoney(Math.abs(change.delta)) : formatNumber(Math.abs(change.delta));
  const shownZero = change.unit === 'ratio' ? Math.round(Math.abs(change.delta) * 1000) === 0 : Math.round(Math.abs(change.delta)) === 0;
  if (shownZero) return { key: change.key, label: change.label, value, direction: 'flat', change: 'no change', before, tone: 'neutral' };
  const direction: ChangeDirection = change.delta > 0 ? 'up' : 'down';
  const tone = change.key === 'debt' || change.upIsGood === null ? 'neutral' : (direction === 'up') === change.upIsGood ? 'good' : 'bad';
  return { key: change.key, label: change.label, value, direction, change: `${direction} ${size}`, before, tone };
}

function tileChange(b: Briefing, key: GlanceKey): TileChange | null {
  if (!b.previous) return null;
  const change = b.changes.find((c) => c.key === key);
  if (!change) return null;
  const row = changeRow(change);
  if (row.direction === null) return null;
  return { direction: row.direction, text: row.change, before: row.before, tone: row.tone };
}

/** The debt tile's tone: none in good health, amber (watch, warning) or red (higher interest, no more borrowing, loans called). Never success green. */
export function debtTone(b: Pick<Briefing, 'headline' | 'forward'>): 'warn' | 'danger' | null {
  const health = briefingHealth(b);
  return health.tone === 'ok' ? null : health.tone;
}

function glanceTiles(b: Briefing): GlanceTile[] {
  const h = b.headline;
  const quarter = b.span > 1;
  const health = briefingHealth(b);
  const debtDetail = h.debt <= 0 && h.stage === 'compliant' ? 'No loans' : health.text;
  const tiles: Omit<GlanceTile, 'change'>[] = [
    { key: 'net', label: quarter ? 'Net this quarter' : 'Net this month', value: formatSignedMoney(h.net), detail: null, tone: h.net < 0 ? 'negative' : null },
    { key: 'cash', label: 'Cash', value: formatMoney(h.cash), detail: null, tone: h.cash < 0 ? 'negative' : null },
    {
      key: 'subscribers',
      label: 'Customers',
      value: h.subscribers === null ? '–' : formatNumber(h.subscribers),
      detail: quarter ? null : subscriberMovements(b.report),
      tone: null,
    },
    { key: 'passings', label: 'Homes passed', value: formatNumber(h.passings), detail: null, tone: null },
    { key: 'takeRate', label: 'Take rate', value: h.takeRate === null ? '–' : formatPercent(h.takeRate), detail: 'Homes passed that buy from you', tone: null },
    { key: 'cpp', label: 'Cost per home passed', value: formatMaybeMoney(h.cpp), detail: cppTargetText(h.cppBand, h.cppTarget), tone: h.cppBand },
    { key: 'debt', label: 'Debt', value: formatMoney(h.debt), detail: debtDetail, tone: debtTone(b) },
  ];
  return tiles.map((tile) => ({ ...tile, change: tileChange(b, tile.key) }));
}

function forwardRows(b: Briefing): ForwardRow[] {
  const f = b.forward;
  const close = formatDate(f.nextCloseDay);
  const rows: ForwardRow[] = [
    { key: 'nextClose', label: 'Next month close', value: close, detail: null, tone: null },
    {
      key: 'payment',
      label: 'Loan payment at that close',
      value: f.nextPayment > 0 ? formatMoney(f.nextPayment) : 'None due',
      detail: f.nextPayment > 0 ? `due ${close}: interest and payback, estimated` : null,
      tone: null,
    },
    {
      key: 'projectedCash',
      label: 'Cash expected at that close',
      value: formatMoney(f.projectedCash),
      detail:
        f.sweep > 0
          ? `after the loan payment and the spare cash the bank takes (about ${formatMoney(f.sweep)})`
          : f.nextPayment > 0
            ? 'after the loan payment'
            : 'at today’s pace',
      tone: f.projectedCash < 0 ? 'negative' : null,
    },
    {
      key: 'runway',
      label: 'Cash lasts',
      value: f.runwayMonths === null ? 'Not burning cash' : runwayPhrase(f.runwayMonths),
      detail: f.runwayMonths === null ? null : 'at what running the business costs each month',
      tone: f.runwayMonths === null ? null : f.runwayMonths <= 2 ? 'danger' : f.runwayMonths <= 6 ? 'warn' : null,
    },
  ];
  if (f.closesUntilCalled !== null) {
    rows.push({
      key: 'called',
      label: 'The bank asks for every loan back',
      value: f.closesUntilCalled <= 0 ? 'at the next close' : `in ${plural(f.closesUntilCalled, 'close')}`,
      detail: 'if you still can’t borrow by then',
      tone: f.closesUntilCalled <= 2 ? 'danger' : 'warn',
    });
  }
  if (f.accelerationClosesLeft !== null) {
    rows.push({
      key: 'acceleration',
      label: 'Loans called',
      value: `everything due within ${plural(f.accelerationClosesLeft, 'close')}`,
      detail: 'if you cannot pay at month end, the game ends',
      tone: 'danger',
    });
  }
  return rows;
}

/** The full books (spec G.8): everything the first view leaves out, one tap away. Pure. */
export function booksView(b: Briefing): BooksView {
  const quarter = b.span > 1;
  const tileKeys = new Set<string>(GLANCE_KEYS);
  const notices = noticeRows(b.notices, (n) => (n.town === undefined ? null : (b.townNames?.[n.town] ?? null)));
  return {
    tiles: glanceTiles(b),
    changes: b.previous ? b.changes.filter((c) => !tileKeys.has(c.key)).map(changeRow) : [],
    comparedWith: b.previous ? (quarter ? 'the quarter before' : formatMonthLong(b.previous.year, b.previous.month).split(' ')[0]!) : null,
    moneyIn: orderLines(b.money.inLines.filter((l) => l.amount !== 0)),
    moneyOut: moneyGroups(b),
    inTotal: formatMoney(b.money.in),
    outTotal: formatMoney(b.money.out),
    net: formatSignedMoney(b.money.cashChange),
    netNegative: b.money.cashChange < 0,
    notices,
    noticeCount: b.notices.length,
    forward: forwardRows(b),
    moreTitle: `More figures for ${formatMonthLong(b.report.year, b.report.month)}`,
    more: reportRows(b.report).filter((row) => !row.quiet),
  };
}

/** Everything the summary shows, in words. Pure. */
export interface SummaryView {
  /** "March 2028 briefing" / "Jan–Mar 2028 briefing" (the dialog's accessible name). */
  title: string;
  /** "March 2028 · Otter Junction Fiber" (set in capitals). */
  kicker: string;
  period: PeriodWord;
  headline: SummaryHeadline;
  look: MonthLook;
  bars: ReturnType<typeof moneyBars>;
  groups: MoneyGroupView[];
  cash: CashCardView;
  customers: Words | null;
  people: PeopleLook | null;
  /** Shown first in the full books. */
  attention: AttentionLine[];
  steps: NextStepView;
  books: BooksView;
  /** Real trouble at this close (troubles). */
  trouble: Trouble[];
}

/** The whole summary for a briefing; `companyName` leads the header. Pure. */
export function summaryView(b: Briefing, companyName = ''): SummaryView {
  return {
    title: briefingTitle(b),
    kicker: summaryKicker(b, companyName),
    period: periodOf(b),
    headline: summaryHeadline(b),
    look: monthLook(b),
    bars: moneyBars(b),
    groups: moneyGroups(b),
    cash: cashCard(b),
    customers: customersLine(b),
    people: peopleLook(b),
    attention: b.attention.map(attentionLine),
    steps: nextStep(b),
    books: booksView(b),
    trouble: troubles(b),
  };
}

/** Every string of the first view, on screen or spoken (the group lines left closed and the more tips excepted), for the no-jargon check. */
export function firstViewText(view: SummaryView): string[] {
  const out: string[] = [view.kicker, view.headline.text, view.look.change];
  const facts = [view.look.left, ...(view.people?.facts ?? []), ...(view.steps.next?.figure ? [view.steps.next.figure] : [])];
  for (const f of facts) out.push(f.value, f.label);
  for (const f of view.look.flags) out.push(f.text, f.detail ?? '');
  if (view.look.fuel) out.push(view.look.fuel.text, view.look.fuel.label);
  if (view.headline.health) out.push(view.headline.health.text);
  for (const bar of [view.bars.in, view.bars.out]) {
    out.push(bar.value, bar.description);
    if (bar.empty) out.push(bar.empty);
    for (const s of bar.segments) out.push(s.label, s.value);
  }
  for (const g of view.groups) out.push(g.label, g.value, g.sub, ...(g.note ? [g.note] : []));
  out.push(view.cash.headline, view.cash.left, ...view.cash.lines.map(wordsText));
  if (view.customers) out.push(wordsText(view.customers));
  const { next, tipsLabel, snoozedText, empty, emptySays } = view.steps;
  if (next) out.push(next.say, next.title, next.why, next.actionLabel);
  for (const t of [tipsLabel, snoozedText, empty, emptySays]) if (t) out.push(t);
  return out;
}
// ---------------------------------------------------------------------------
// Show me: where an advice points
// ---------------------------------------------------------------------------

/**
 * The map point (grid units) a "Show me" action points at: a node, a
 * cabinet's node, or the midpoint of a segment's two nodes; null for a panel,
 * or a place that is gone (a cabinet removed since).
 */
export function actionPoint(state: GameState, action: AdviceAction): { x: number; y: number } | null {
  const { city } = state;
  switch (action.kind) {
    case 'focusNode': {
      const node = city.nodes[action.node];
      return node ? { x: node.x, y: node.y } : null;
    }
    case 'focusCabinet': {
      const cabinet = state.network.cabinets.find((c) => c.id === action.cabinet);
      const node = cabinet ? city.nodes[cabinet.node] : undefined;
      return node ? { x: node.x, y: node.y } : null;
    }
    case 'focusSegment': {
      const segment = city.segments[action.segment];
      const a = segment ? city.nodes[segment.a] : undefined;
      const b = segment ? city.nodes[segment.b] : undefined;
      return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
    }
    case 'openPanel':
      return null;
  }
}

/** How long the Show me ring stays (it fades over the last FADE_MS). */
export const HIGHLIGHT_MS = 2500;
const HIGHLIGHT_FADE_MS = 400;

/**
 * The pulsing ring "Show me" puts on the map: a DOM element (aria-hidden)
 * placed each frame at `project(world point)` (CSS client pixels), so it
 * follows the camera until it fades.
 */
export class PlaceHighlight {
  private ring: HTMLElement | null = null;
  private point: { x: number; y: number } | null = null;
  private timers: number[] = [];

  constructor(private readonly project: (x: number, y: number) => { x: number; y: number }) {}

  get isShowing(): boolean {
    return this.ring !== null;
  }

  /** Ring the map point (x, y) (grid units) for HIGHLIGHT_MS. */
  show(x: number, y: number): void {
    this.clear();
    const ring = el('div', { class: 'briefing-ring', attrs: { 'aria-hidden': 'true' } }, [el('span', { class: 'briefing-ring-pulse' })]);
    this.ring = ring;
    this.point = { x, y };
    document.body.append(ring);
    this.update();
    this.timers.push(
      window.setTimeout(() => ring.classList.add('leaving'), HIGHLIGHT_MS - HIGHLIGHT_FADE_MS),
      window.setTimeout(() => this.clear(), HIGHLIGHT_MS),
    );
  }

  /** Every frame: follow the camera. */
  update(): void {
    if (!this.ring || !this.point) return;
    const p = this.project(this.point.x, this.point.y);
    this.ring.style.left = `${Math.round(p.x)}px`;
    this.ring.style.top = `${Math.round(p.y)}px`;
  }

  clear(): void {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers = [];
    this.ring?.remove();
    this.ring = null;
    this.point = null;
  }
}


// ---------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------

export interface BriefingSheetDeps {
  preference: BriefingPreference;
  /** Continue, Esc, the backdrop or the close button: the game picks up its speed again. */
  onContinue(): void;
  /** A Show me / Open the Bank / See customers button: the sheet has closed; do the action (the game stays paused). */
  onAction(action: AdviceAction): void;
  /** The frequency could not be stored (blocked storage): it lasts for this page only. */
  onStoreFailed?(): void;
  /**
   * Send a command through the session (snoozeAdvice for Not now,
   * noteAdviceShown once per close-time briefing); the sheet never touches
   * the game state itself. main.ts wires session.dispatch.
   */
  dispatch?(cmd: Command): CommandResult;
  /** The briefing rebuilt from today's state for `span` months (after a snooze), or null. main.ts wires advisor.buildBriefing. */
  rebuild?(span: number): Briefing | null;
}

/**
 * Whether `briefing` is the close-time one: built (advisor.briefingBuiltOn)
 * on its report's close day (advisor.closeDayOf). The menu's "Latest
 * briefing" later in the month is built on a later day; a copy of a briefing
 * (not built by buildBriefing) is never close-time.
 */
export function isCloseTimeBriefing(briefing: Briefing): boolean {
  const day = briefingBuiltOn(briefing);
  return day !== null && day === closeDayOf(briefing.report);
}

/** How the open sheet closes: Continue (resume), an action, or quietly (a game replaced). */
type Exit = { kind: 'continue' } | { kind: 'action'; action: AdviceAction } | { kind: 'quiet' };

/** Which view the sheet shows: the summary (first view) or the full books. */
export type BriefingMode = 'summary' | 'books';

const TONE_ICON: Readonly<Record<ToastTone, string>> = { ok: ICONS.spark, warn: ICONS.warning, err: ICONS.close };
const ARROW: Readonly<Record<ChangeDirection, string>> = { up: '▲', down: '▼', flat: '•' };
const ATTENTION_PIC: Readonly<Record<AttentionItem['kind'], PictureId>> = {
  bankStage: 'bank',
  bankWatch: 'bank',
  loansCalled: 'bank',
  outage: 'down',
  storm: 'storm',
  cabinetFull: 'cabinetFull',
};

/** The fuel gauge: red under three months, amber under six, green from there, and a needle. */
function fuelEl(fuel: FuelGauge): HTMLElement {
  const arc = (cls: string, from: number, to: number) => `<path class="${cls}" d="M5 24a19 19 0 0138 0" pathLength="100" stroke-dasharray="${to - from} 100" stroke-dashoffset="${-from}"/>`;
  const low = (100 * RUNWAY_TROUBLE_MONTHS) / GAUGE_FULL_MONTHS;
  return el('span', { class: `fact briefing-fuel${fuel.tone === 'plain' ? '' : ` is-${fuel.tone}`}`, attrs: { title: fuel.label } }, [
    el('span', {
      class: 'briefing-gauge',
      attrs: { 'aria-hidden': 'true' },
      html: `<svg viewBox="0 0 48 28">${arc('gauge-low', 0, low - 2)}${arc('gauge-mid', low, 2 * low - 2)}${arc('gauge-high', 2 * low, 100)}<g transform="rotate(${(fuel.at * 180 - 90).toFixed(0)} 24 24)"><path class="gauge-needle" d="M24 24V9"/></g><circle cx="24" cy="24" r="3.4"/></svg>`,
    }),
    stackEl(el('b', { class: 'num', text: fuel.text }), 'cash lasts'),
    el('span', { class: 'visually-hidden', text: ` ${fuel.label}` }),
  ]);
}

/** A share as a ring around a picture, the percentage, and the words that name it. `label` says in full what it is a share of. */
export function shareRingEl(share: number, picture: PictureId, cap: string, label = ''): HTMLElement {
  const full = (100 * Math.max(0, Math.min(1, share))).toFixed(1);
  return el('span', { class: 'fact share-ring-fact', attrs: label ? { title: label } : {} }, [
    el('span', { class: 'share-ring', attrs: { 'aria-hidden': 'true' } }, [
      el('span', { html: `<svg viewBox="0 0 40 40"><circle class="ring-all" cx="20" cy="20" r="17"/><circle class="ring-share" cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="${full} 100" transform="rotate(-90 20 20)"/></svg>` }),
      pic(picture),
    ]),
    stackEl(el('b', { class: 'num', text: formatPercent(share) }), cap),
  ]);
}

/** Ids for each render's headings and controls, unique on the page. */
let renders = 0;

/** Sentence parts as DOM (bold parts in <b>). */
function wordsNodes(words: Words): Node[] {
  return words.map((w) => (w.strong ? el('b', { text: w.text }) : document.createTextNode(w.text)));
}

function percent(share: number): string {
  return `${Math.max(0, Math.min(100, share * 100)).toFixed(2)}%`;
}

export class BriefingSheet {
  /** The sheet on screen and how it is closing (its close event comes later, so each sheet keeps its own). */
  private current: { sheet: Sheet; exit: Exit } | null = null;
  private shown: Briefing | null = null;
  /** The company name the open briefing's header leads with (kept for a re-render after a snooze). */
  private companyName = '';
  private renderId = 0;
  private modeNow: BriefingMode = 'summary';
  private booksOnlyNow = false;
  /** Reports whose close-time briefing recorded its suggestions (noteAdviceShown): never twice. */
  private readonly noted = new WeakSet<MonthlyReport>();
  private nextSection: HTMLElement | null = null;

  constructor(private readonly deps: BriefingSheetDeps) {}

  /** The <dialog> is open (false as soon as it starts closing). */
  get isOpen(): boolean {
    return this.current?.sheet.dialog.open ?? false;
  }

  /** The briefing on screen, or null. */
  get briefing(): Briefing | null {
    return this.isOpen ? this.shown : null;
  }

  /** The view on screen: the summary or the full books. */
  get mode(): BriefingMode {
    return this.modeNow;
  }

  /**
   * The open sheet shows the full books on their own (the report panel's "See
   * the full books"), not a month-end briefing: false while a briefing or
   * nothing is open.
   */
  get booksOnly(): boolean {
    return this.isOpen && this.booksOnlyNow;
  }

  /**
   * Show a briefing (the caller has paused the game); `companyName` leads the
   * header. Over one already open (a later close while it shows, or the books
   * the report panel opened), the content is replaced in place, back on the
   * summary. A close-time briefing (isCloseTimeBriefing) records the
   * suggestions it shows (noteAdviceShown) once per report; the menu's
   * reopened one does not.
   */
  open(briefing: Briefing, companyName: string): void {
    this.show(briefing, companyName, false);
    this.noteShown(briefing);
  }

  /**
   * The report panel's "See the full books": the books view of `briefing`
   * (its latest report's month) opened directly (the caller has paused the
   * game). It is not a month-end briefing: it records nothing (no
   * noteAdviceShown), has no summary to go back to, and Close (or Esc, or the
   * backdrop) returns to the game through deps.onContinue. Ignored while a
   * sheet is already open.
   */
  openBooks(briefing: Briefing, companyName: string): void {
    if (this.isOpen) return;
    this.show(briefing, companyName, true);
  }

  private show(briefing: Briefing, companyName: string, booksOnly: boolean): void {
    const view = summaryView(briefing, companyName);
    const title = booksOnly ? booksTitle(briefing) : view.title;
    this.shown = briefing;
    this.companyName = companyName;
    this.modeNow = booksOnly ? 'books' : 'summary';
    this.booksOnlyNow = booksOnly;
    let entry = this.current;
    if (!entry || !entry.sheet.dialog.open) {
      const created: { sheet: Sheet | null; exit: Exit } = { sheet: null, exit: { kind: 'continue' } };
      const sheet = openSheet({
        title,
        subtitle: view.headline.text,
        className: 'briefing',
        onClose: () => {
          if (this.current?.sheet === sheet) this.current = null;
          const exit = created.exit;
          if (exit.kind === 'continue') this.deps.onContinue();
          else if (exit.kind === 'action') this.deps.onAction(exit.action);
        },
      });
      created.sheet = sheet;
      entry = created as { sheet: Sheet; exit: Exit };
      this.current = entry;
    }
    entry.sheet.dialog.classList.toggle('briefing-books-only', booksOnly);
    this.header(entry.sheet, view, title);
    this.render(entry.sheet, view);
  }

  /** Close without resuming (the game in play was replaced, or ended). */
  dismiss(): void {
    this.finish({ kind: 'quiet' });
  }

  private finish(exit: Exit): void {
    const entry = this.current;
    if (!entry || !entry.sheet.dialog.open) return;
    entry.exit = exit;
    entry.sheet.close();
  }

  /** Record the suggestions a close-time briefing shows, once per report. */
  private noteShown(briefing: Briefing): void {
    if (!this.deps.dispatch || this.noted.has(briefing.report) || !isCloseTimeBriefing(briefing)) return;
    this.noted.add(briefing.report);
    this.deps.dispatch({ type: 'noteAdviceShown', keys: briefing.advice.map((a) => a.key) });
  }

  /**
   * The header: the accountant's face with the month, how much cash moved and
   * what is left. The dialog's name (`name`: briefingTitle, or booksTitle for
   * the books on their own) and its description (the headline and the cash
   * card's sentences) are for screen readers.
   */
  private header(sheet: Sheet, view: SummaryView, name: string): void {
    const heading = sheet.dialog.querySelector('.sheet-heading');
    const title = sheet.dialog.querySelector('.sheet-title');
    const subtitle = sheet.dialog.querySelector<HTMLElement>('.sheet-subtitle');
    if (!heading || !title || !subtitle) return;
    setTextOf(title, name);
    const { headline, look } = view;
    subtitle.className = 'sheet-subtitle briefing-headline visually-hidden';
    setTextOf(subtitle, [headline.text, ...(headline.health ? [headline.health.text] : []), view.cash.headline, view.cash.left].join('. ').concat('.'));
    heading.querySelector('.briefing-hero')?.remove();
    const [period = '', company] = view.kicker.split(' · ');
    subtitle.after(
      el('div', { class: `briefing-hero is-${look.tone}` }, [
        faceEl('accountant', look.mood, 'face-big'),
        el('div', { class: 'briefing-hero-text' }, [
          el('p', { class: 'briefing-kicker' }, [period, company ? el('span', { class: 'visually-hidden', text: ` · ${company}` }) : null]),
          el('p', { class: 'briefing-hero-change', attrs: { title: headline.text } }, [
            el('span', { class: 'briefing-hero-arrow', text: ARROW[look.direction], attrs: { 'aria-hidden': 'true' } }),
            el('b', { class: 'num', text: look.change }),
            el('small', { class: 'cap', text: look.direction === 'flat' ? 'no change in cash' : look.direction === 'up' ? 'more cash' : 'less cash', attrs: { 'aria-hidden': 'true' } }),
          ]),
          el('div', { class: 'facts briefing-hero-facts' }, [factEl(look.left), look.fuel ? fuelEl(look.fuel) : null]),
          look.flags.length > 0 ? el('ul', { class: 'flags' }, look.flags.map(flagEl)) : null,
        ]),
      ]),
    );
    sheet.dialog.classList.toggle('briefing-attention', view.trouble.length > 0);
  }

  /** Fill the body and the footer for the current mode; focus Continue (or, back from the books, the button that opened them; in the books, their heading). */
  private render(sheet: Sheet, view: SummaryView, backFromBooks = false): void {
    this.renderId = ++renders;
    const { body, actions } = sheet;
    sheet.dialog.dataset.mode = this.modeNow;
    const go = el('button', {
      class: 'btn sheet-primary briefing-continue',
      text: 'Continue',
      attrs: { type: 'button' },
      on: { click: () => this.finish({ kind: 'continue' }) },
    });
    if (this.modeNow === 'summary') {
      this.nextSection = this.next(view);
      body.replaceChildren(
        this.moneyIn(view),
        this.moneyOut(view),
        ...(view.people ? [this.people(view.people, view.customers)] : []),
        this.nextSection,
      );
      const books = el('button', {
        class: 'btn sheet-secondary briefing-books-open',
        text: 'See the full books',
        attrs: { type: 'button' },
        on: { click: () => this.switchTo('books') },
      });
      actions.replaceChildren(books, go);
      body.scrollTop = 0;
      if (backFromBooks) books.focus({ preventScroll: true });
      else go.focus({ preventScroll: true });
    } else {
      this.nextSection = null;
      const section = this.books(view);
      body.replaceChildren(section);
      if (this.booksOnlyNow) {
        // Opened on their own from the report panel: no summary to go back to; Close returns to the game.
        actions.replaceChildren(
          el('button', {
            class: 'btn sheet-primary briefing-continue briefing-close',
            text: 'Close',
            attrs: { type: 'button' },
            on: { click: () => this.finish({ kind: 'continue' }) },
          }),
        );
      } else {
        const back = el('button', {
          class: 'btn sheet-secondary briefing-back',
          text: 'Back',
          attrs: { type: 'button', 'aria-label': 'Back to the summary' },
          on: { click: () => this.switchTo('summary') },
        });
        actions.replaceChildren(back, go);
      }
      body.scrollTop = 0;
      section.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
    }
  }

  /** See the full books / Back: the other view, from the briefing on screen. */
  private switchTo(mode: BriefingMode): void {
    const entry = this.current;
    const shown = this.shown;
    if (!entry || !shown || !entry.sheet.dialog.open) return;
    this.modeNow = mode;
    this.render(entry.sheet, summaryView(shown, this.companyName), mode === 'summary');
  }

  private id(name: string): string {
    return `briefing-${name}-${this.renderId}`;
  }

  /** A segment shows its picture where it is wide enough (briefing.css); the whole bar has its figures as its label. */
  private bar(bar: MoneyBar, kind: 'in' | 'out'): HTMLElement {
    const track = el('div', { class: `briefing-bar briefing-bar-${kind}`, attrs: { role: 'img', 'aria-label': bar.description } });
    for (const segment of bar.segments) {
      const picture = MONEY_PIC[segment.key];
      const seg = el('span', { class: `briefing-seg seg-${segment.key}`, attrs: { 'data-key': segment.key, title: `${segment.label} ${segment.value}` } }, [picture ? pic(picture) : null]);
      seg.style.width = percent(segment.share);
      track.append(seg);
    }
    return track;
  }

  /** A bar's heading and total (money in that includes borrowing is never success green: debt is not earnings). */
  private moneyHead(id: string, label: string, value: string, kind: 'in' | 'out', borrowed = false): HTMLElement {
    return el('div', { class: 'briefing-money-head' }, [
      el('h3', { class: 'briefing-money-title', text: label, attrs: { id } }),
      el('span', { class: `num briefing-money-total total-${kind}${borrowed ? ' total-borrowed' : ''}`, text: value }),
    ]);
  }

  private moneyIn(view: SummaryView): HTMLElement {
    const id = this.id('in');
    const bar = view.bars.in;
    return el('section', { class: 'briefing-money briefing-money-in', attrs: { 'aria-labelledby': id } }, [
      this.moneyHead(id, 'Money in', bar.value, 'in', bar.segments.some((seg) => seg.key === 'borrowed' || seg.key === 'invested')),
      bar.empty ? el('p', { class: 'briefing-empty visually-hidden', text: bar.empty }) : this.bar(bar, 'in'),
      // One source is the total itself; more are told apart by picture and amount.
      view.bars.inLegend
        ? el(
            'ul',
            { class: 'briefing-in-legend' },
            bar.segments.map((s) =>
              el('li', { class: `briefing-part-chip chip-${s.key}`, attrs: { 'data-key': s.key, title: s.label } }, [
                el('i', { class: `briefing-swatch seg-${s.key}`, attrs: { 'aria-hidden': 'true' } }),
                pic(MONEY_PIC[s.key] ?? 'coin'),
                el('span', { class: 'stack' }, [el('b', { class: 'num', text: s.value }), ' ', el('small', { class: 'cap', text: s.label })]),
              ]),
            ),
          )
        : null,
    ]);
  }

  /** Money out: each part's picture and amount is a button that says what it is and opens its lines. */
  private moneyOut(view: SummaryView): HTMLElement {
    const id = this.id('out');
    const bar = view.bars.out;
    const open = view.groups.filter((group) => group.total > 0);
    return el('section', { class: 'briefing-money briefing-money-out', attrs: { 'aria-labelledby': id } }, [
      this.moneyHead(id, 'Money out', bar.value, 'out'),
      bar.empty ? el('p', { class: 'briefing-empty visually-hidden', text: bar.empty }) : this.bar(bar, 'out'),
      open.length === 0
        ? null
        : el(
            'ul',
            { class: 'briefing-legend' },
            open.map((group) => {
              const linesId = this.id(`lines-${group.key}`);
              const lines = el('div', { class: 'briefing-group-lines', attrs: { id: linesId, hidden: '' } }, [
                el('p', { class: 'briefing-group-name' }, [pic(MONEY_PIC[group.key] ?? 'coin'), el('b', { text: group.label })]),
                this.lineList(group.lines, 'briefing-lines-group'),
                group.note ? el('p', { class: 'briefing-group-note', text: group.note }) : null,
              ]);
              const button = el(
                'button',
                {
                  class: 'briefing-group briefing-part-chip',
                  attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': linesId, 'data-key': group.key, title: `${group.label}: ${group.sub}` },
                  on: {
                    click: () => {
                      const opening = button.getAttribute('aria-expanded') !== 'true';
                      button.setAttribute('aria-expanded', String(opening));
                      lines.hidden = !opening;
                    },
                  },
                },
                [
                  el('i', { class: `briefing-swatch seg-${group.key}`, attrs: { 'aria-hidden': 'true' } }),
                  pic(MONEY_PIC[group.key] ?? 'coin'),
                  el('span', { class: 'stack' }, [el('b', { class: 'num briefing-group-total', text: group.value }), ' ', el('small', { class: 'cap', text: group.label })]),
                  el('span', { class: 'visually-hidden', text: `: ${group.sub}` }),
                  el('span', { class: 'briefing-chevron', attrs: { 'aria-hidden': 'true' } }),
                ],
              );
              return el('li', { class: `briefing-group-item group-${group.key}` }, [button, lines]);
            }),
          ),
    ]);
  }

  /** The customers: a row of pictures and figures that opens the Customers dashboard. */
  private people(look: PeopleLook, words: Words | null): HTMLElement {
    return el(
      'button',
      {
        class: 'briefing-people',
        attrs: { type: 'button', 'aria-label': `See customers: ${words ? wordsText(words) : ''}`.trim(), title: 'See customers' },
        on: { click: () => this.finish({ kind: 'action', action: SEE_CUSTOMERS }) },
      },
      [...look.facts.map(factEl), look.share === null ? null : shareRingEl(look.share, 'houseCustomer', 'of homes passed', 'Share of the homes you pass that buy from you'), el('span', { class: 'briefing-chevron is-side', attrs: { 'aria-hidden': 'true' } })],
    );
  }

  private attention(view: SummaryView): HTMLElement {
    const id = this.id('attention');
    return el('section', { class: 'briefing-attention-list', attrs: { 'aria-labelledby': id } }, [
      el('h3', { text: 'Needs attention', attrs: { id } }),
      el(
        'ul',
        {},
        view.attention.map((line) =>
          el('li', { class: `briefing-alert alert-${line.tone}`, attrs: { 'data-kind': line.kind } }, [
            pic(ATTENTION_PIC[line.kind], 'briefing-alert-icon'),
            el('span', { class: 'briefing-alert-text', text: line.text }),
            el('button', {
              class: 'btn sheet-secondary briefing-alert-action',
              text: line.button,
              attrs: { type: 'button', ...(line.button === 'Show me' ? { 'aria-label': `Show me: ${line.text}` } : {}) },
              on: { click: () => this.finish({ kind: 'action', action: line.action }) },
            }),
          ]),
        ),
      ),
    ]);
  }

  private stepActions(card: StepCard, onSnooze: (() => void) | null): HTMLElement {
    return el('div', { class: 'briefing-card-actions' }, [
      el('button', {
        class: 'btn briefing-show',
        text: card.actionLabel,
        attrs: { type: 'button', 'aria-label': `${card.actionLabel}: ${card.title}` },
        on: { click: () => this.finish({ kind: 'action', action: card.action }) },
      }),
      onSnooze
        ? el('button', {
            class: 'btn briefing-snooze',
            text: 'Later',
            attrs: { type: 'button', 'aria-label': `Later: ${card.title}`, title: card.snoozeHint },
            on: { click: onSnooze },
          })
        : null,
    ]);
  }

  /** Who says it, what they say (at most SAY_WORDS words) and the figure that matters; the reasons are behind the "?". */
  private stepText(card: StepCard, label: HTMLElement | null): HTMLElement {
    return el('div', { class: 'briefing-card-top' }, [
      faceEl(card.who, card.mood, label ? 'face-big' : ''),
      el('div', { class: 'briefing-card-text' }, [
        label,
        el('h4', { class: 'briefing-card-title', attrs: { title: card.title } }, [
          el('span', { text: card.say, attrs: card.say === card.title ? {} : { 'aria-hidden': 'true' } }),
          card.say === card.title ? null : el('span', { class: 'visually-hidden', text: card.title }),
        ]),
        el('div', { class: 'facts briefing-card-facts' }, [pic(card.pic, 'briefing-card-pic'), card.figure ? factEl(card.figure) : null]),
      ]),
      el('details', { class: 'briefing-card-detail' }, [
        el('summary', { attrs: { 'aria-label': 'More about this', title: 'More about this' } }, [el('span', { text: '?', attrs: { 'aria-hidden': 'true' } })]),
        el('p', { class: 'briefing-card-why', text: card.why }),
        card.detail ? el('p', { text: card.detail }) : null,
      ]),
    ]);
  }

  /** "Your next step" and the more tips (Later snoozes through deps.dispatch, then this section re-renders in place). */
  private next(view: SummaryView, tipsOpen = false): HTMLElement {
    const id = this.id('next');
    const { next, tips, tipsLabel, snoozedText, empty, emptySays } = view.steps;
    const canSnooze = this.deps.dispatch !== undefined && this.deps.rebuild !== undefined;
    const children: (Node | null)[] = [];
    if (next) {
      children.push(
        el('div', { class: `briefing-card briefing-card-main severity-${next.severity}`, attrs: { 'data-key': next.key } }, [
          this.stepText(next, el('h3', { class: 'briefing-step-label', text: 'Your next step', attrs: { id, tabindex: '-1' } })),
          this.stepActions(next, canSnooze ? () => this.snooze(next.key, 'main', 0) : null),
        ]),
      );
    } else {
      children.push(
        el('div', { class: 'briefing-card briefing-card-main' }, [
          el('div', { class: 'briefing-card-top' }, [
            faceEl('engineer', 'friendly', 'face-big'),
            el('div', { class: 'briefing-card-text' }, [
              el('h3', { class: 'briefing-step-label', text: 'Your next step', attrs: { id, tabindex: '-1' } }),
              el('p', { class: 'briefing-card-title', text: emptySays ?? '', attrs: { title: empty ?? '' } }),
              el('p', { class: 'briefing-empty visually-hidden', text: empty ?? '' }),
            ]),
          ]),
        ]),
      );
    }
    if (tipsLabel) {
      const details = el('details', { class: 'briefing-tips' }, [
        el('summary', { class: 'briefing-tips-summary', attrs: { 'aria-label': tipsLabel, title: tipsLabel } }, [pic('bulb'), el('b', { text: tipsLabel })]),
        el(
          'ol',
          { class: 'briefing-tip-list' },
          tips.map((card, index) =>
            el('li', { class: `briefing-card briefing-card-tip severity-${card.severity}`, attrs: { 'data-key': card.key } }, [
              this.stepText(card, null),
              this.stepActions(card, canSnooze ? () => this.snooze(card.key, 'tip', index) : null),
            ]),
          ),
        ),
      ]);
      details.open = tipsOpen;
      children.push(details);
    }
    if (snoozedText) children.push(el('p', { class: 'briefing-snoozed', attrs: { title: snoozedText } }, [pic('clock', 'pic-small'), el('span', { text: snoozedText })]));
    return el('section', { class: 'briefing-next', attrs: { 'aria-labelledby': id } }, children);
  }

  /** Later: the command, then "Your next step" re-rendered in place from a rebuilt briefing, focus kept nearby. */
  private snooze(key: string, where: 'main' | 'tip', index: number): void {
    const entry = this.current;
    const shown = this.shown;
    if (!entry || !shown || !this.deps.dispatch) return;
    this.deps.dispatch({ type: 'snoozeAdvice', key });
    const fresh = this.deps.rebuild?.(shown.span) ?? null;
    if (!fresh) return;
    this.shown = fresh;
    const view = summaryView(fresh, this.companyName);
    const wasOpen = this.nextSection?.querySelector<HTMLDetailsElement>('.briefing-tips')?.open ?? false;
    const section = this.next(view, where === 'tip' && wasOpen);
    this.nextSection?.replaceWith(section);
    this.nextSection = section;
    let target: HTMLElement | null = null;
    if (where === 'tip') {
      const tips = section.querySelectorAll<HTMLElement>('.briefing-card-tip');
      target = tips[Math.min(index, tips.length - 1)]?.querySelector<HTMLElement>('.briefing-show') ?? section.querySelector<HTMLElement>('.briefing-tips-summary');
    }
    target ??= section.querySelector<HTMLElement>('.briefing-card-main .briefing-show') ?? section.querySelector<HTMLElement>('h3');
    target?.focus({ preventScroll: false });
  }

  // --- The full books -------------------------------------------------------

  private books(view: SummaryView): HTMLElement {
    const id = this.id('books');
    const books = view.books;
    const quarter = view.period === 'quarter';
    return el('section', { class: 'briefing-books', attrs: { 'aria-labelledby': id } }, [
      el('div', { class: 'briefing-books-head' }, [
        el('h3', { text: 'The full books', attrs: { id, tabindex: '-1' } }),
        books.comparedWith ? el('span', { class: 'briefing-vs', text: `▲▼ against ${books.comparedWith}` }) : null,
      ]),
      ...(view.attention.length > 0 ? [this.attention(view)] : []),
      this.tiles(books),
      this.booksMoney(view, quarter),
      this.more(books),
      this.notices(books, quarter),
      this.forward(books),
      this.frequency(),
    ]);
  }

  /** The rest of the latest report's figures (panel.reportRows), each with its plain explanation as a tooltip. */
  private more(books: BooksView): HTMLElement {
    if (books.more.length === 0) return this.part('more', books.moreTitle, [el('p', { class: 'briefing-empty', text: 'Nothing more to report.' })]);
    return this.part('more', books.moreTitle, [
      el(
        'dl',
        { class: 'briefing-figures' },
        books.more.map((row) =>
          el('div', { class: 'briefing-figure', attrs: { 'data-key': row.key, title: row.hint } }, [
            el('dt', {}, [el('span', { text: row.label }), row.detail ? el('small', { text: row.detail }) : null]),
            el('dd', { class: `num${row.tone === 'negative' ? ' tone-negative' : row.tone === 'breach' ? ' tone-danger' : ''}`, text: row.value }),
          ]),
        ),
      ),
    ]);
  }

  /** How often it shows: three pictures to pick from (kept in this browser). */
  private frequency(): HTMLElement {
    const name = this.id('frequency');
    return el('fieldset', { class: 'briefing-frequency', attrs: { role: 'radiogroup', title: 'Kept in this browser. Reopen the latest briefing from the menu.' } }, [
      el('legend', { text: 'Show this briefing' }),
      ...BRIEFING_FREQUENCIES.map((frequency) => {
        const { pic: picture, text, detail } = FREQUENCY_LABEL[frequency];
        const input = el('input', { class: 'visually-hidden', attrs: { type: 'radio', name, value: frequency } });
        input.checked = this.deps.preference.frequency === frequency;
        input.addEventListener('change', () => {
          if (input.checked && !this.deps.preference.choose(frequency)) this.deps.onStoreFailed?.();
        });
        return el('label', { class: 'briefing-often', attrs: { title: detail } }, [input, pic(picture), el('span', { text }), el('span', { class: 'visually-hidden', text: `: ${detail}` })]);
      }),
    ]);
  }

  private tiles(books: BooksView): HTMLElement {
    return el(
      'dl',
      { class: 'briefing-tiles' },
      books.tiles.map((tile) =>
        el('div', { class: `briefing-tile briefing-tile-${tile.key}`, attrs: { 'data-key': tile.key } }, [
          el('dt', { text: tile.label }),
          el('dd', {}, [
            el('span', { class: `num briefing-tile-value${tile.tone ? ` tone-${tile.tone}` : ''}`, text: tile.value }),
            tile.change
              ? el('small', { class: `briefing-tile-change change-${tile.change.tone}`, attrs: tile.change.before ? { title: tile.change.before } : {} }, [
                  tile.change.direction ? el('span', { class: 'briefing-arrow', text: ARROW[tile.change.direction], attrs: { 'aria-hidden': 'true' } }) : null,
                  el('span', { text: tile.change.text }),
                  tile.change.before ? el('span', { class: 'visually-hidden', text: ` (${tile.change.before})` }) : null,
                ])
              : null,
            tile.detail
              ? el('small', { class: 'briefing-tile-detail' }, [
                  tile.key === 'cpp' && tile.tone ? el('span', { class: `band-swatch cpp-bg-${tile.tone}`, attrs: { 'aria-hidden': 'true' } }) : null,
                  el('span', { text: tile.detail }),
                ])
              : null,
          ]),
        ]),
      ),
    );
  }

  private part(name: string, title: string, children: (Node | null)[]): HTMLElement {
    const id = this.id(name);
    return el('div', { class: `briefing-part briefing-part-${name}`, attrs: { role: 'group', 'aria-labelledby': id } }, [el('h4', { text: title, attrs: { id } }), ...children]);
  }

  private lineList(lines: MoneyLineView[], cls: string): HTMLElement {
    return el(
      'dl',
      { class: `briefing-lines ${cls}` },
      lines.map((line) =>
        el('div', { class: 'briefing-line', attrs: { 'data-key': line.key } }, [
          el('dt', { text: line.label }),
          el('dd', { class: `num${line.amount < 0 ? ' negative' : ''}`, text: line.value }),
        ]),
      ),
    );
  }

  private booksMoney(view: SummaryView, quarter: boolean): HTMLElement {
    const { books } = view;
    const changes =
      books.changes.length === 0
        ? null
        : el('ul', { class: 'briefing-changes', attrs: { 'aria-label': `Against ${books.comparedWith ?? 'last time'}` } }, [
            ...books.changes.map((row) =>
              el('li', { class: `briefing-change change-${row.tone}`, attrs: { 'data-key': row.key } }, [
                el('span', { class: 'briefing-change-label', text: row.label }),
                el('span', { class: 'num briefing-change-value', text: row.value }),
                el('span', { class: 'briefing-change-delta', attrs: row.before ? { title: row.before } : {} }, [
                  row.direction ? el('span', { class: 'briefing-arrow', text: ARROW[row.direction], attrs: { 'aria-hidden': 'true' } }) : null,
                  el('span', { text: row.change }),
                  row.before ? el('span', { class: 'visually-hidden', text: ` (${row.before})` }) : null,
                ]),
              ]),
            ),
          ]);
    return this.part('money', quarter ? 'Money in and out this quarter' : 'Money in and out', [
      changes,
      el('p', { class: 'briefing-subtotal' }, [el('span', { text: 'Money in' }), el('span', { class: 'num', text: books.inTotal })]),
      books.moneyIn.length > 0 ? this.lineList(books.moneyIn, 'briefing-lines-in') : el('p', { class: 'briefing-empty', text: 'Nothing came in.' }),
      el('p', { class: 'briefing-subtotal' }, [el('span', { text: 'Money out' }), el('span', { class: 'num', text: books.outTotal })]),
      ...books.moneyOut.map((group) =>
        el('div', { class: `briefing-books-group group-${group.key}`, attrs: { 'data-key': group.key } }, [
          el('p', { class: 'briefing-books-group-head' }, [el('span', { text: group.label }), el('span', { class: 'num', text: group.value })]),
          group.lines.length > 0 ? this.lineList(group.lines, 'briefing-lines-out') : null,
        ]),
      ),
      el('p', { class: 'briefing-money-net' }, [
        el('span', { text: 'Cash change' }),
        el('span', { class: `num${books.netNegative ? ' negative' : ''}`, text: books.net }),
      ]),
      ...view.cash.lines.map((line) => el('p', { class: 'briefing-cash-line' }, wordsNodes(line))),
    ]);
  }

  private notices(books: BooksView, quarter: boolean): HTMLElement {
    const title = `${quarter ? 'This quarter’s notices' : 'This month’s notices'} (${formatNumber(books.noticeCount)})`;
    if (books.notices.length === 0) return this.part('notices', title, [el('p', { class: 'briefing-empty', text: `No notices this ${quarter ? 'quarter' : 'month'}.` })]);
    return this.part('notices', title, [
      el(
        'ul',
        { class: 'briefing-notices' },
        books.notices.map((row) =>
          el('li', { class: `briefing-notice notice-${row.tone}` }, [
            icon(TONE_ICON[row.tone], 'icon briefing-notice-icon'),
            el('span', { class: 'visually-hidden', text: `${row.toneLabel}: ` }),
            el('span', { class: 'briefing-notice-when', text: row.when }),
            el('span', { class: 'briefing-notice-text', text: row.count > 1 ? `${row.text} (${plural(row.count, 'time')})` : row.text }),
          ]),
        ),
      ),
    ]);
  }

  private forward(books: BooksView): HTMLElement {
    return this.part('forward', 'Looking ahead', [
      el(
        'dl',
        { class: 'briefing-forward' },
        books.forward.map((row) =>
          el('div', { class: 'briefing-forward-row', attrs: { 'data-key': row.key } }, [
            el('dt', {}, [el('span', { text: row.label }), row.detail ? el('small', { text: row.detail }) : null]),
            el('dd', { class: `num${row.tone ? ` tone-${row.tone}` : ''}`, text: row.value }),
          ]),
        ),
      ),
    ]);
  }
}

function setTextOf(node: Element | null, text: string): void {
  if (node && node.textContent !== text) node.textContent = text;
}
