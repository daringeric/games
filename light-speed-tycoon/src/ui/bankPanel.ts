// The Bank, readable at a glance: Sterling's face, the bank's health in one
// plain word (debt.bankHealth, worded by ui/health.ts) and a gauge of the five
// steps from Good to No more borrowing; the verified cure with its button
// (debt.cureFor) when a check fails; what is owed as one bar; the next payment
// and whether the cash covers it; and two big buttons, Borrow and Pay back,
// that open in place. Borrowing shows what it does as pictures: the pointer,
// the cash and the monthly payment, before and after (bankGlance.ts).
// The rule for the first view: pictures and figures a player acts on, a few
// words, no sentences. Every sentence and every other figure is one tap away:
// a flag opens to its sentence, and "Checks", "If I slip" and "Letters" hold
// the two checks, the steps down and the bank's messages. The bank's own words
// ("leverage", "coverage", "lending ARR", "×") appear only in there, next to
// their plain meaning.
//
// Every figure comes from debt.ts (bankHealth, healthLevel, stageAfterClose,
// creditOffer, quoteDraw, quoteRepay, quoteTermLoan, maxSafeTermLoan,
// quotePrepay, cureFor, estimateNextDebtService, estimateSweep,
// closesUntilAcceleration, acceleratedSchedule) and finance.estimateCashAtClose;
// the panel only words and lays them out, and changes the game only through
// drawCredit / repayCredit / takeTermLoan / prepayLoan. The quote functions
// run only while the panel is open.
//
// The sheet is modal, but the clock keeps running behind it: main.ts calls
// update() every frame and the figures refresh in place on each new day or
// command, never rebuilding an input (focus and typed amounts survive).
//
// Owner: ui-bank workstream.

import {
  ACCELERATION_CLOSES,
  ACCELERATION_WARNING_CLOSES,
  ARR_SPIKE_CAP,
  ARR_TRAILING_MONTHS,
  BANK_PREFILL_HEADROOM,
  BANK_WATCH_HEADROOM,
  COVENANT_CURE_CLOSES,
  COVENANT_MAX_LEVERAGE,
  COVENANT_MIN_COVERAGE,
  CPP_TARGET,
  CREDIT_LIMIT_ARR_MULTIPLE,
  DRAW_PRESETS,
  FROZEN_ACCELERATION_CLOSES,
  LOAN_ROUNDING,
  PENALTY_STEP_UP_BPS,
  TERM_CAPACITY_ARR_MULTIPLE,
  TERM_LOAN_MIN,
  TERM_LOAN_YEARS,
  UNDERWRITING_MIN_MARGIN,
} from '../sim/balance';
import { MONTH_ABBR, dateOf, dayOf, formatDate, formatMonth } from '../sim/calendar';
import {
  acceleratedSchedule,
  bankHealth,
  perDollarWords,
  yearsOfProfitWords,
  closesUntilAcceleration,
  covenantsWithin,
  creditOffer,
  cureFor,
  estimateNextDebtService,
  estimateSweep,
  finalPayment,
  repayAllCure,
  healthLevel,
  maxSafeTermLoan,
  quoteDraw,
  quotePrepay,
  quoteRepay,
  quoteTermLoan,
  repayAllCommands,
  stageAfterClose,
  termCapacity,
  totalDebt,
} from '../sim/debt';
import { estimateCashAtClose } from '../sim/finance';
import type {
  BankHealth,
  BankHealthLevel,
  Command,
  CovenantMetrics,
  CovenantStage,
  CreditOffer,
  CureOption,
  DebtStats,
  DrawQuote,
  GameState,
  LoanId,
  Notice,
  NoticeKind,
  PrepayQuote,
  RateBreakdown,
  RepayQuote,
  TermLoan,
  TermLoanQuote,
  TermYears,
} from '../sim/types';
import { HEALTH_MOOD, HealthGauge, OutcomeCard, cashChangeEl, healthPoint, letterPic, pencilPic, pointAfter, ringPic } from './bankGlance';
import type { Outcome } from './bankGlance';
import { faceEl } from './cast';
import type { Mood } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, setText } from './dom';
import type { News } from './events';
import { formatBpsDelta, formatMoney, formatNumber, formatPercent, formatPercentFine, formatRatio, plural } from './format';
import { factEl, pic } from './glance';
import type { Fact, Flag, GlanceTone } from './glance';
import { CALLED_WORD, HEALTH_ICON, HEALTH_TONE, HEALTH_WORD, healthSentence, healthTitleOf, healthWordOf, stepBackText } from './health';
import type { HealthTone } from './health';
import { noticeTone } from './overlays';
import { revealWhenOpened } from './mapPanel';
import type { Toasts, ToastTone } from './overlays';
import type { PictureId } from './pictures';
import { TapFlag, refusalNews } from './tapFlag';
import { parseNumberField } from './pricingPanel';
import type { GameSession } from './session';

// ---------------------------------------------------------------------------
// The old stage words (the month summary and the advisor may still name a stage)
// ---------------------------------------------------------------------------

export type BankTone = 'ok' | 'warn' | 'danger';

export const STAGE_LABEL: Readonly<Record<CovenantStage, string>> = {
  compliant: 'Compliant',
  warning: 'Warning',
  penalty: 'Penalty rate',
  frozen: 'Frozen',
};

export const STAGE_TONE: Readonly<Record<CovenantStage, BankTone>> = {
  compliant: 'ok',
  warning: 'warn',
  penalty: 'warn',
  frozen: 'danger',
};

/** Label of the covenant badge while the stage is compliant but today's figures break a covenant (the Bank now says "Watch"). */
export const AT_RISK_LABEL = 'At risk';

// ---------------------------------------------------------------------------
// Plain numbers
// ---------------------------------------------------------------------------

/** "0.5×", "3×": a multiple of lending ARR (the rate card and the disclosures). */
export function formatMultiple(x: number): string {
  return `${Math.round(x * 100) / 100}×`;
}

/** Up to two decimals, trailing zeros dropped: 5 -> "5", 4.5 -> "4.5", 3.456 -> "3.46". */
export function trimNumber(x: number): string {
  return String(Math.round(x * 100) / 100);
}

/** A yearly rate in basis points, plainly: 640 -> "6.4%", 725 -> "7.25%", 600 -> "6%". */
export function plainRate(bps: number): string {
  return `${trimNumber(Math.round(bps) / 100)}%`;
}

/** Dollars earned per $1 of loan payments: 1.54 -> "$1.54", -0.3 -> "-$0.30" (debt.perDollarWords: the advisor words it alike). */
export function perDollar(x: number): string {
  return perDollarWords(x);
}

/**
 * The bank's first check in plain words: "3.4 years of profit". One decimal,
 * two where one would hide which side of the limit it is on (5.04 is over a
 * limit of 5: "5.04 years", never "5 years"); "under 0.1 years" for a sliver
 * (debt.yearsOfProfitWords: the advisor words it alike).
 */
export function yearsOfProfit(leverage: number): string {
  return yearsOfProfitWords(leverage);
}

/** Leverage as the bank sees it, for the disclosures: "not measurable" when there is debt and no cash flow to measure it against. */
export function formatLeverage(leverage: number | null): string {
  return leverage === null ? 'not measurable' : formatRatio(leverage);
}

// ---------------------------------------------------------------------------
// Health status and the cure
// ---------------------------------------------------------------------------

export interface HealthView {
  level: BankHealthLevel;
  word: string;
  /** "Bank health: Good" */
  title: string;
  sentence: string;
  tone: HealthTone;
  icon: (typeof HEALTH_ICON)[BankHealthLevel];
}

export function healthView(health: BankHealth): HealthView {
  // Once the bank has asked for every loan back the title says so, whatever the stage (as the HUD chip and the month summary do).
  return {
    level: health.level,
    word: healthWordOf(health),
    title: healthTitleOf(health),
    sentence: healthSentence(health),
    tone: health.called ? 'danger' : HEALTH_TONE[health.level],
    icon: health.called ? HEALTH_ICON.frozen : HEALTH_ICON[health.level],
  };
}

/**
 * The verified cure (debt.cureFor) in plain words, or '' for none (no debt,
 * the checks pass today, or the loans are called and cash cannot repay them
 * all). `called`: the bank has asked for every loan back; a cure short of
 * repaying everything then lifts the freeze but not the call.
 */
export function cureAdvice(option: CureOption | null | undefined, called = false): string {
  if (!option) return '';
  const stands = called && option.kind !== 'repayAll' ? ' The bank still wants every loan back on schedule.' : '';
  const leaves = ` That leaves ${formatMoney(option.cashAfter)} in cash.`;
  switch (option.kind) {
    case 'repayCredit':
      return `To pass both checks again, pay back ${formatMoney(option.amount)} of emergency cash.${leaves}${stands}`;
    case 'prepayLoan':
      return `To pass both checks again, pay ${formatMoney(option.amount)} off loan ${option.loan ?? ''} early.${leaves}${stands}`;
    case 'repayAll':
      return `To clear things with the bank, pay back everything you owe (${formatMoney(option.amount)}): with no debt it clears everything at the next month close.${leaves}`;
    case 'grow':
      return `No repayment fixes it: you'd need about ${formatMoney(option.amount)} a year more profit to pass both checks.${stands}`;
  }
}

export interface CureAction {
  /** "Pay back $42,000" */
  label: string;
  /** The toast once done: "Paid back $42,000 of emergency cash". */
  done: string;
  /** What the button sends, in order. */
  commands: Command[];
}

/** The cure's button: the commands that make it (none for growth, which no command makes). */
export function cureAction(option: CureOption | null | undefined, state: GameState): CureAction | null {
  if (!option) return null;
  switch (option.kind) {
    case 'repayCredit':
      return {
        label: `Pay back ${formatMoney(option.amount)}`,
        done: `Paid back ${formatMoney(option.amount)} of emergency cash`,
        commands: [{ type: 'repayCredit', amount: option.amount }],
      };
    case 'prepayLoan':
      return option.loan === null
        ? null
        : {
            label: `Pay ${formatMoney(option.amount)} off loan ${option.loan}`,
            done: `Paid ${formatMoney(option.amount)} off loan ${option.loan}`,
            commands: [{ type: 'prepayLoan', loan: option.loan, amount: option.amount }],
          };
    case 'repayAll':
      return { label: 'Pay back everything', done: `Paid back everything you owed (${formatMoney(option.amount)})`, commands: repayAllCommands(state) };
    case 'grow':
      return null;
  }
}

/**
 * Off a good standing but passing both checks today: how it steps back
 * ("You pass both checks today. 2 good month closes in a row move you back
 * one step (1 of 2 so far)."), or that the bank clears everything when
 * nothing is owed; '' in good standing or while a check fails.
 */
export function recoveringLine(stage: CovenantStage, compliantCloses: number, passingToday: boolean, owed: number, called = false): string {
  if (stage === 'compliant' || !passingToday || called) return '';
  if (owed <= 0) return '';
  const progress = compliantCloses > 0 ? ` (${compliantCloses} of ${COVENANT_CURE_CLOSES} so far)` : '';
  return `You pass both checks today. ${plural(COVENANT_CURE_CLOSES, 'good month close')} in a row move you back one step${progress}.`;
}

// ---------------------------------------------------------------------------
// The two checks
// ---------------------------------------------------------------------------

/** The debt bar runs from 0 to this many years of profit (6 for a limit of 5). */
export const DEBT_BAR_MAX = Math.max(6, Math.ceil(COVENANT_MAX_LEVERAGE * 1.2));
/** The earnings bar runs from $0 to this per $1 of loan payments ($2.50 for a minimum of $1.20). */
export const COVERAGE_BAR_MAX = Math.max(2.5, Math.ceil(COVENANT_MIN_COVERAGE * 4) / 2);

export type CheckStatus = 'pass' | 'near' | 'over' | 'none';

export interface TextPart {
  text: string;
  strong?: boolean;
}

export interface CheckView {
  key: 'debt' | 'coverage';
  /** The sentence, with the figure to bold. */
  parts: TextPart[];
  sentence: string;
  status: CheckStatus;
  /** "Passed", "Close to the limit", "Over the bank's limit", "Not needed" (words beside the color). */
  statusText: string;
  /** Share of the bar filled, 0..1. */
  fill: number;
  /** Where the limit marker sits, 0..1. */
  marker: number;
  markerLabel: string;
  scaleStart: string;
  scaleEnd: string;
  /** The bar for a screen reader. */
  barLabel: string;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function check(key: CheckView['key'], parts: TextPart[], status: CheckStatus, statusText: string, fill: number, extra: Omit<CheckView, 'key' | 'parts' | 'sentence' | 'status' | 'statusText' | 'fill'>): CheckView {
  return { key, parts, sentence: parts.map((p) => p.text).join(''), status, statusText, fill: clamp01(fill), ...extra };
}

/** "Your debt is 3.4 years of profit. The bank's limit is 5." on a 0..DEBT_BAR_MAX bar. */
export function debtCheck(m: CovenantMetrics): CheckView {
  const limit = trimNumber(COVENANT_MAX_LEVERAGE);
  const scale = {
    marker: COVENANT_MAX_LEVERAGE / DEBT_BAR_MAX,
    markerLabel: `limit ${limit}`,
    scaleStart: '0 years',
    scaleEnd: `${trimNumber(DEBT_BAR_MAX)} years`,
  };
  if (m.totalDebt <= 0) {
    return check('debt', [{ text: 'You owe nothing, so this check passes.' }], 'none', 'Passed', 0, { ...scale, barLabel: `No debt. The bank's limit is ${limit} years of profit.` });
  }
  if (m.leverage === null) {
    return check(
      'debt',
      [{ text: 'You have no profit yet to measure your debt against.' }, { text: ` The bank's limit is ${limit} years of profit.` }],
      'over',
      "Over the bank's limit",
      1,
      { ...scale, barLabel: `Debt can't be measured against profit: over the limit of ${limit} years.` },
    );
  }
  const years = yearsOfProfit(m.leverage);
  const status: CheckStatus = !m.leverageOk ? 'over' : m.leverage > COVENANT_MAX_LEVERAGE * (1 - BANK_WATCH_HEADROOM) ? 'near' : 'pass';
  const statusText = status === 'over' ? "Over the bank's limit" : status === 'near' ? 'Close to the limit' : 'Passed';
  return check('debt', [{ text: 'Your debt is ' }, { text: years, strong: true }, { text: `. The bank's limit is ${limit}.` }], status, statusText, m.leverage / DEBT_BAR_MAX, {
    ...scale,
    barLabel: `${years}, on a scale to ${trimNumber(DEBT_BAR_MAX)} years. The limit is ${limit}. ${statusText}.`,
  });
}

/** "You earn $1.54 for every $1 of loan payments. The bank wants at least $1.20." on a $0..COVERAGE_BAR_MAX bar. */
export function coverageCheck(m: CovenantMetrics): CheckView {
  const min = perDollar(COVENANT_MIN_COVERAGE);
  const scale = {
    marker: COVENANT_MIN_COVERAGE / COVERAGE_BAR_MAX,
    markerLabel: `at least ${min}`,
    scaleStart: '$0',
    scaleEnd: perDollar(COVERAGE_BAR_MAX),
  };
  if (m.coverage === null || m.annualDebtService <= 0) {
    return check('coverage', [{ text: 'No loan payments yet.' }], 'none', 'Not needed', 0, { ...scale, barLabel: `No loan payments. The bank wants at least ${min} for every $1 of them.` });
  }
  if (m.coverage <= 0) {
    return check(
      'coverage',
      [{ text: "You don't earn enough yet to make your loan payments." }, { text: ` The bank wants at least ${min} for every $1.` }],
      'over',
      "Under the bank's minimum",
      0,
      { ...scale, barLabel: `Nothing earned toward the loan payments. The minimum is ${min}. Under the bank's minimum.` },
    );
  }
  const earn = `${perDollar(m.coverage)} for every $1`;
  const status: CheckStatus = !m.coverageOk ? 'over' : m.coverage < COVENANT_MIN_COVERAGE * (1 + BANK_WATCH_HEADROOM) ? 'near' : 'pass';
  const statusText = status === 'over' ? "Under the bank's minimum" : status === 'near' ? 'Close to the minimum' : 'Passed';
  return check('coverage', [{ text: 'You earn ' }, { text: earn, strong: true }, { text: ` of loan payments. The bank wants at least ${min}.` }], status, statusText, m.coverage / COVERAGE_BAR_MAX, {
    ...scale,
    barLabel: `${earn} of loan payments, on a scale to ${perDollar(COVERAGE_BAR_MAX)}. The minimum is ${min}. ${statusText}.`,
  });
}

// ---------------------------------------------------------------------------
// What a change would do to the bank's health, in words
// ---------------------------------------------------------------------------

export type PreviewTone = 'ok' | 'warn' | 'danger';

export interface Preview {
  tone: PreviewTone;
  text: string;
}

/** What going over a limit leads to at the next close, from this stage (debt.stageAfterClose). */
export function overLimitConsequence(stage: CovenantStage): string {
  switch (stageAfterClose(stage, false)) {
    case 'warning':
      return "you'd get a warning at the next month close";
    case 'penalty':
      return 'your interest would go up at the next month close';
    case 'frozen':
    case 'compliant':
      return 'the bank would stop lending at the next month close';
  }
}

/**
 * What figures `after` (a quote's) would mean against today's `before`, in a
 * few words: "still Good", "Watch. You'd be close to the bank's limit",
 * "this would put you over the bank's limit: you'd get a warning at the next
 * month close", "you'd pass both checks again", "you'd owe nothing".
 */
export function effectWords(stage: CovenantStage, before: CovenantMetrics, after: CovenantMetrics): Preview {
  if (!after.compliant) {
    return before.compliant
      ? { tone: 'danger', text: `this would put you over the bank's limit: ${overLimitConsequence(stage)}` }
      : { tone: 'danger', text: `you'd still be over the bank's limit: ${overLimitConsequence(stage)}` };
  }
  if (after.totalDebt <= 0) {
    return { tone: 'ok', text: stage === 'compliant' ? "you'd owe nothing" : "you'd owe nothing, and the bank clears everything at the next month close" };
  }
  const near = !covenantsWithin(after, BANK_WATCH_HEADROOM);
  if (!before.compliant) return near ? { tone: 'warn', text: "you'd pass both checks again, but close to a limit" } : { tone: 'ok', text: "you'd pass both checks again" };
  if (stage !== 'compliant') return near ? { tone: 'warn', text: "you'd still pass both checks, but close to a limit" } : { tone: 'ok', text: "you'd still pass both checks" };
  const was = healthLevel(stage, before, before.totalDebt > 0);
  const now = healthLevel(stage, after, true);
  if (near) return { tone: 'warn', text: `${was === 'watch' ? 'still ' : ''}${HEALTH_WORD.watch}. You'd be close to the bank's limit` };
  return { tone: 'ok', text: was === now ? `still ${HEALTH_WORD[now]}` : `back to ${HEALTH_WORD[now]}` };
}

/** "Debt becomes 3.8 years of profit, you'd earn $1.37 per $1." for pro forma figures. */
export function afterFigures(after: CovenantMetrics): string {
  if (after.totalDebt <= 0) return '';
  const debt = after.leverage === null ? "Your debt couldn't be measured against your profit" : `Debt becomes ${yearsOfProfit(after.leverage)}`;
  const earn =
    after.coverage === null ? '' : after.coverage <= 0 ? ", and you wouldn't earn enough to make the loan payments" : `, you'd earn ${perDollar(after.coverage)} per $1`;
  return `${debt}${earn}.`;
}

/** The problem with a typed amount, or '' when there is none ("Enter an amount in whole dollars."). */
function amountProblem(amount: number, min: number, max: number, overMax: string): string {
  if (!Number.isInteger(amount) || amount < 1) return 'Enter an amount in whole dollars.';
  if (amount < min) return `The smallest loan is ${formatMoney(min)}.`;
  if (amount > max) return overMax;
  return '';
}

// ---------------------------------------------------------------------------
// Borrow more
// ---------------------------------------------------------------------------

export interface AmountChip {
  amount: number;
  /** "$25,000" */
  label: string;
  share: 'third' | 'twoThirds' | 'safe';
}

/**
 * The amount chips (spec H.4): about a third, about two thirds and all of
 * the largest safe amount (the builder's start, prefillTermAmount), each
 * rounded down to LOAN_ROUNDING, duplicates dropped, none below
 * TERM_LOAN_MIN; none at all when nothing is safe.
 */
export function borrowChips(safeAmount: number): AmountChip[] {
  const round = (x: number) => Math.floor(x / LOAN_ROUNDING) * LOAN_ROUNDING;
  const candidates: AmountChip['share'][] = ['third', 'twoThirds', 'safe'];
  const amounts = [round(safeAmount / 3), round((safeAmount * 2) / 3), round(safeAmount)];
  const out: AmountChip[] = [];
  candidates.forEach((share, i) => {
    const amount = amounts[i] ?? 0;
    if (amount < TERM_LOAN_MIN || out.some((c) => c.amount === amount)) return;
    out.push({ amount, label: formatMoney(amount), share });
  });
  return out;
}

/**
 * Where the builder starts, given the largest loan it may start at:
 * that amount, or TERM_LOAN_MIN when there is none (the preview then says
 * it would put the player over a limit).
 */
export function defaultTermAmount(safeMaxAmount: number): number {
  return safeMaxAmount >= TERM_LOAN_MIN ? safeMaxAmount : TERM_LOAN_MIN;
}

/**
 * The builder's starting amount for `termYears`: the largest loan that leaves
 * the checks BANK_PREFILL_HEADROOM inside their limits (debt.maxSafeTermLoan
 * with that headroom), so the default is never right on a limit; TERM_LOAN_MIN
 * when even that is 0. The largest chip is this amount.
 */
export function prefillTermAmount(state: GameState, termYears: TermYears): number {
  return defaultTermAmount(maxSafeTermLoan(state, termYears, BANK_PREFILL_HEADROOM));
}

/**
 * Why nothing can be borrowed, in one plain sentence, or '' when something
 * can (`maxAmount` > 0, the quote's or debt.termCapacity).
 */
export function borrowBlocked(maxAmount: number, health: Pick<BankHealth, 'level' | 'called' | 'metrics'>): string {
  if (maxAmount > 0) return '';
  if (health.called) return "The bank has asked for every loan back, so it won't lend more until it's all repaid.";
  if (health.level === 'frozen') return "No more borrowing for now: the bank won't lend again until it moves you back a step.";
  if (health.metrics.arr <= 0) return 'The bank lends once customers are paying you: sign up customers first.';
  return `You've borrowed all the bank will lend against customer bills for now (the smallest loan is ${formatMoney(TERM_LOAN_MIN)}).`;
}

/**
 * The live line under the chips: "If you borrow $50,000: still Good. Debt
 * becomes 3.8 years of profit, you'd earn $1.37 per $1. $976 a month for 5
 * years at 6.4%." Danger words when the loan would put the player over a
 * limit (and what the next close would then bring), warn words near one, a
 * plain problem for an amount the bank won't lend; null when nothing can be
 * borrowed (borrowBlocked says why).
 */
export function borrowPreview(quote: TermLoanQuote, stage: CovenantStage): Preview | null {
  if (quote.maxAmount <= 0) return null;
  const problem = amountProblem(quote.amount, TERM_LOAN_MIN, quote.maxAmount, `The most the bank will lend now is ${formatMoney(quote.maxAmount)}.`);
  if (problem) return { tone: 'warn', text: problem };
  if (!quote.ok || quote.payment <= 0) return { tone: 'warn', text: quote.reasons[0] ?? 'The bank cannot lend that now.' };
  const effect = effectWords(stage, quote.before, quote.after);
  const penalty = quote.rate.penaltyBps > 0 ? ', with the higher interest while it lasts' : '';
  const cost = `${formatMoney(quote.payment)} a month for ${quote.termYears} years at ${plainRate(quote.rate.effectiveRateBps)}${penalty}.`;
  return { tone: effect.tone, text: `If you borrow ${formatMoney(quote.amount)}: ${effect.text}. ${afterFigures(quote.after)} ${cost}` };
}

/** "Loan 1, taken this month, would go from 6.5% to 7.25%: $1,200 to $1,265 a month. ..." for each same-month loan the quote re-prices. */
export function repricedLines(repriced: TermLoanQuote['repriced']): string[] {
  return repriced.map(
    (r) =>
      `Loan ${r.loan}, taken this month, would go from ${plainRate(r.rateBps)} to ${plainRate(r.rateBpsAfter)}: ` +
      `${formatMoney(r.payment)} to ${formatMoney(r.paymentAfter)} a month. Loans taken in the same month share one rate.`,
  );
}

/**
 * The builder's line about the safe amount, for "How the rate is set": the
 * exact largest amount that still passes both checks (the largest chip stops
 * BANK_PREFILL_HEADROOM inside it), or why there is none; '' when nothing can
 * be borrowed.
 */
export function safeAmountLine(safeMaxAmount: number, maxAmount: number, years: TermYears): string {
  if (maxAmount <= 0) return '';
  if (safeMaxAmount >= TERM_LOAN_MIN) {
    const all = safeMaxAmount >= maxAmount ? ', all the bank will lend' : '';
    return `The most you can borrow over ${years} years and still pass both checks: ${formatMoney(safeMaxAmount)}${all}.`;
  }
  return `No ${years}-year loan passes both checks at today's figures: even the smallest, ${formatMoney(TERM_LOAN_MIN)}, would put you over a limit at the next month close.`;
}

/** "The largest amount button stops 15% inside the limits ($X)." when it is below the exact safe maximum; '' otherwise. */
export function prefillLine(prefill: number, safeMaxAmount: number): string {
  if (prefill < TERM_LOAN_MIN || safeMaxAmount < TERM_LOAN_MIN || prefill >= safeMaxAmount) return '';
  return `The largest amount button, ${formatMoney(prefill)}, stops ${formatPercent(BANK_PREFILL_HEADROOM)} inside the bank's limits to leave you room.`;
}

/** Everything else about a loan, one tap away in "How the rate is set". */
export function termDetailLines(quote: TermLoanQuote, prefill: number): string[] {
  if (quote.maxAmount <= 0) return [];
  const lines = [
    safeAmountLine(quote.safeMaxAmount, quote.maxAmount, quote.termYears),
    prefillLine(prefill, quote.safeMaxAmount),
    `The most the bank will lend now: ${formatMoney(quote.maxAmount)} (${formatMultiple(TERM_CAPACITY_ARR_MULTIPLE)} your yearly bills as it counts them, its "lending ARR", less the loans you have).`,
  ];
  if (quote.ok && quote.payment > 0) {
    const last = quote.lastPayment !== quote.payment ? ` The last payment is ${formatMoney(quote.lastPayment)}.` : '';
    const penalty = quote.rate.penaltyBps > 0 ? ' Total interest counts the higher interest for the whole loan, as if it lasted.' : '';
    lines.push(
      `For ${formatMoney(quote.amount)}: ${formatMoney(quote.stubInterest)} of interest at this month's close (for the days left this month), ` +
        `then ${formatMoney(quote.payment)} a month.${last} Total interest ${formatMoney(quote.totalInterest)}.${penalty} Cash after: ${formatMoney(quote.cashAfter)}.`,
    );
  }
  return lines.filter((l) => l !== '');
}

// ---------------------------------------------------------------------------
// The rate's parts ("How the rate is set")
// ---------------------------------------------------------------------------

/** "Jun 2027": the close that priced the line (null before the first close); "Aug 1, 2027": the next close, which re-prices it. */
export interface LinePricing {
  close: string | null;
  next: string;
}

export interface RateRowView {
  key: 'base' | 'leverage' | 'cpp' | 'product' | 'penalty';
  label: string;
  value: string;
  /** Small print under the row. */
  note: string;
}

/** The plain line under the cost-per-passing spread. `when` dates a figure that is not today's ("at the Jun 2027 close"). */
export function cppLine(rate: Pick<RateBreakdown, 'cpp' | 'cppBand' | 'cppBps'>, when?: string): string {
  const spread = rate.cppBps > 0 ? formatBpsDelta(rate.cppBps) : 'no CPP spread';
  if (rate.cpp === null || rate.cppBand === null) return when ? `Nothing passed ${when}: no CPP spread` : 'Nothing passed yet: no CPP spread';
  const cpp = `${formatMoney(rate.cpp)}${when ? ` ${when}` : ''}`;
  switch (rate.cppBand) {
    case 'green':
      return `Cost per passing ${cpp} is ${Math.round(rate.cpp) < CPP_TARGET ? 'under' : 'on'} target: ${spread}`;
    case 'amber':
      return `Cost per passing ${cpp} is over target (amber): ${spread}`;
    case 'red':
      return `Cost per passing ${cpp} is far over target (red): ${spread}`;
  }
}

/** The leverage the leverage spread was priced on, in words; `when` dates it ("at the Jun 2027 close"). */
export function leverageNote(leverage: number | null, when?: string): string {
  if (leverage === null) return `leverage not measurable${when ? ` ${when}` : ''}: the top spread`;
  if (leverage === 0) return when ? `no debt ${when}` : 'no debt yet';
  return `at ${formatRatio(leverage)} leverage${when ? ` ${when}` : ''}`;
}

/**
 * The rate's parts, in order, each with its plain name and the bank's; the
 * penalty only while it applies. A term quote is priced on today's figures;
 * the credit line on the last close's (`pricing`), and its notes say so.
 */
export function rateRows(rate: RateBreakdown, product: { kind: 'line' } | { kind: 'term'; years: TermYears }, pricing?: LinePricing): RateRowView[] {
  const when = product.kind === 'line' && pricing?.close ? `at the ${pricing.close} close` : undefined;
  const floats =
    pricing === undefined
      ? 'take and repay any time; the rate floats'
      : `take and repay any time; the rate floats: re-priced at every month close, next on ${pricing.next}`;
  const rows: RateRowView[] = [
    { key: 'base', label: 'Base rate', value: plainRate(rate.baseBps), note: 'what every loan starts from' },
    { key: 'leverage', label: 'For how much you owe (leverage)', value: formatBpsDelta(rate.leverageBps), note: leverageNote(rate.leverage, when) },
    { key: 'cpp', label: 'For your building cost per home (cost per passing)', value: formatBpsDelta(rate.cppBps), note: cppLine(rate, when) },
    product.kind === 'line'
      ? { key: 'product', label: 'For emergency cash (line premium)', value: formatBpsDelta(rate.productBps), note: floats }
      : { key: 'product', label: `For a ${product.years}-year loan (term premium)`, value: formatBpsDelta(rate.productBps), note: `${product.years}-year term, fixed for its life` },
  ];
  if (rate.penaltyBps > 0) {
    rows.push({ key: 'penalty', label: 'Higher interest (penalty)', value: formatBpsDelta(rate.penaltyBps), note: "on every balance until you're back in good standing" });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Emergency cash (the credit line)
// ---------------------------------------------------------------------------

export interface Preset {
  label: string;
  amount: number;
  /** The amount can't be used now (0, or more than allowed). */
  disabled: boolean;
}

/** Fixed presets (balance.DRAW_PRESETS, whole dollars), then half and all of what is available. */
export function drawPresets(available: number): Preset[] {
  const half = Math.floor(available / 2);
  return [
    ...DRAW_PRESETS.map((amount) => ({ label: formatMoney(amount), amount, disabled: amount > available })),
    { label: 'Half', amount: half, disabled: half < 1 },
    { label: 'All', amount: available, disabled: available < 1 },
  ];
}

/** Pay back half of the balance or all of it, never more than maxRepay (cash on hand). */
export function repayPresets(offer: Pick<CreditOffer, 'balance' | 'maxRepay'>): Preset[] {
  const half = Math.min(offer.maxRepay, Math.ceil(offer.balance / 2));
  return [
    // With little cash, half would be the same amount as the most: one button is enough.
    { label: 'Half', amount: half, disabled: half < 1 || half >= offer.maxRepay },
    { label: offer.maxRepay < offer.balance ? 'Max' : 'All', amount: offer.maxRepay, disabled: offer.maxRepay < 1 },
  ];
}

export interface CreditView {
  /** "Borrow and repay any time, up to $60,000. Using now: $12,000." ('' before there is any). */
  summary: string;
  /** "It costs 8.25% a year on what you use, charged at each month close." */
  rate: string;
  canDraw: boolean;
  /** Why nothing can be taken now, or ''. */
  why: string;
  canRepay: boolean;
  /** "You're using $12,000 of emergency cash." ('' with nothing used). */
  using: string;
  /** Why the balance can't be paid back now (no cash), or ''. */
  repayWhy: string;
}

export function creditView(offer: CreditOffer, health: Pick<BankHealth, 'level' | 'called'>): CreditView {
  let why = '';
  if (offer.available <= 0) {
    if (health.called) why = "The bank has asked for every loan back, so no more emergency cash until it's all repaid.";
    else if (offer.frozen) why = 'No emergency cash while the bank has stopped lending. You can still pay it back.';
    else if (offer.limit <= 0) why = 'No emergency cash yet: the bank sets it from the bills your customers pay, so sign up customers first.';
    else why = offer.balance > offer.limit ? `You're using more than the ${formatMoney(offer.limit)} it allows now: pay some back to take more.` : `You're using all ${formatMoney(offer.limit)} of it.`;
  }
  return {
    summary: offer.limit > 0 || offer.balance > 0 ? `Borrow and repay any time, up to ${formatMoney(offer.limit)}. Using now: ${formatMoney(offer.balance)}.` : '',
    rate: `It costs ${plainRate(offer.rate.effectiveRateBps)} a year on what you use, charged at each month close.`,
    canDraw: offer.available > 0,
    why,
    canRepay: offer.balance > 0 && offer.maxRepay > 0,
    using: offer.balance > 0 ? `You're using ${formatMoney(offer.balance)} of emergency cash.` : '',
    repayWhy: offer.balance > 0 && offer.maxRepay <= 0 ? 'No cash to pay it back with right now.' : '',
  };
}

/** "Limit 0.5× your lending ARR (...)": where the limit comes from, for the line's rate disclosure. */
export function creditLimitNote(offer: Pick<CreditOffer, 'limit' | 'arr'>): string {
  if (offer.limit <= 0) return '';
  return `The limit is ${formatMultiple(CREDIT_LIMIT_ARR_MULTIPLE)} yearly customer bills as the bank counts them (lending ARR, ${formatMoney(offer.arr)} a year), set again at each month close.`;
}

/**
 * The preview under the emergency-cash amount: "If you take $20,000: still
 * Good. Debt becomes ..., you'd earn ... per $1. About $85 of interest if
 * you keep it to the month end." or the problem with the amount.
 */
export function drawPreview(quote: DrawQuote, stage: CovenantStage, available: number): Preview {
  if (!Number.isInteger(quote.amount) || quote.amount < 1) return { tone: 'warn', text: 'Enter an amount in whole dollars.' };
  if (!quote.ok) {
    if (available > 0 && quote.amount > available) return { tone: 'warn', text: `You can take up to ${formatMoney(available)} now.` };
    return { tone: 'warn', text: quote.reasons[0] ?? "The bank won't lend that now." };
  }
  const effect = effectWords(stage, quote.before, quote.after);
  return {
    tone: effect.tone,
    text: `If you take ${formatMoney(quote.amount)}: ${effect.text}. ${afterFigures(quote.after)} About ${formatMoney(quote.interestToClose)} of interest if you keep it to the month end.`,
  };
}

/** The preview under the pay-back amount: what paying back `quote.amount` of emergency cash would do, or the problem with it. */
export function repayPreview(quote: RepayQuote, stage: CovenantStage, offer: Pick<CreditOffer, 'balance' | 'maxRepay'>): Preview {
  if (!Number.isInteger(quote.amount) || quote.amount < 1) return { tone: 'warn', text: 'Enter an amount in whole dollars.' };
  if (!quote.ok) {
    if (offer.balance <= 0) return { tone: 'warn', text: 'You have no emergency cash to pay back.' };
    if (quote.amount > offer.balance) return { tone: 'warn', text: `You're using ${formatMoney(offer.balance)}: that's the most you can pay back.` };
    return { tone: 'warn', text: `You can pay back up to ${formatMoney(offer.maxRepay)} with the cash you have.` };
  }
  const effect = effectWords(stage, quote.before, quote.after);
  const figures = afterFigures(quote.after);
  return { tone: effect.tone, text: `If you pay back ${formatMoney(quote.amount)}: ${effect.text}.${figures ? ` ${figures}` : ''} Leaves ${formatMoney(quote.cashAfter)} in cash.` };
}

// ---------------------------------------------------------------------------
// Pay back: the loans
// ---------------------------------------------------------------------------

export interface LoanRowView {
  id: LoanId;
  /** "Loan 1" */
  title: string;
  /** "$40,000" */
  balance: string;
  /** " left · $790 a month · 51 months left": the line after the balance. */
  rest: string;
  /** "Loan 1: $40,000 left · $790 a month · 51 months left" */
  line: string;
  /** The small print: its term and rate, a first interest-only payment, the last payment, the higher interest. */
  note: string;
}

/** True in the month a loan was taken: that close charges only interest for the days it was held. */
export function inFirstMonth(loan: Pick<TermLoan, 'originatedDay'>, day: number): boolean {
  const taken = dateOf(loan.originatedDay);
  const now = dateOf(day);
  return taken.year === now.year && taken.month === now.month;
}

/**
 * A loan as one row. `lastPayment`: what the final payment will be at today's
 * rate (debt.finalPayment); named when it differs from the level payment, and
 * the payment itself when only one is left.
 */
export function loanRow(loan: TermLoan, day: number, penaltyBps: number, lastPayment: number = loan.payment): LoanRowView {
  const first = inFirstMonth(loan, day);
  const lastOnly = !first && loan.monthsLeft <= 1;
  const title = `Loan ${loan.id}`;
  const balance = formatMoney(loan.balance);
  const rest = lastOnly
    ? ` left · last payment ${formatMoney(lastPayment)}`
    : ` left · ${formatMoney(loan.payment)} a month · ${plural(loan.monthsLeft, 'month')} left`;
  const notes = [`${loan.termMonths / 12}-year loan at ${plainRate(loan.rateBps)}.`];
  if (first) notes.push("This month's payment is interest only, for the days since you took it.");
  if (!lastOnly && loan.monthsLeft > 1 && lastPayment !== loan.payment) notes.push(`The last payment will be ${formatMoney(lastPayment)}.`);
  if (penaltyBps > 0) notes.push(`The payment includes the higher interest (${formatBpsDelta(penaltyBps)}) while it lasts.`);
  return { id: loan.id, title, balance, rest, line: `${title}: ${balance}${rest}`, note: notes.join(' ') };
}

export interface PrepayPreview extends Preview {
  ok: boolean;
  /** The confirm button: "Pay off for $40,120", "Pay $10,040". */
  label: string;
}

/**
 * Paying a loan off early (or part of it): what it takes and what it does to
 * the bank's health ("If you pay it off: still Good. It takes $40,120 of
 * cash, with $120 of interest so far."), or the problem with the amount.
 * `before`: today's figures; `balance`: the loan's; `cash`: on hand.
 */
export function prepayPreview(quote: PrepayQuote, stage: CovenantStage, before: CovenantMetrics, balance: number, cash: number): PrepayPreview {
  const fail = (text: string): PrepayPreview => ({ ok: false, tone: 'warn', text, label: 'Pay' });
  if (!Number.isInteger(quote.amount) || quote.amount < 1) return fail('Enter an amount in whole dollars.');
  if (!quote.ok) {
    if (quote.amount > balance) return fail(`Loan ${quote.loan} has ${formatMoney(balance)} left.`);
    if (cash < quote.total) return fail(`That takes ${formatMoney(quote.total)} of cash; you have ${formatMoney(cash)}.`);
    return fail(quote.reasons[0] ?? "That can't be paid now.");
  }
  const effect = effectWords(stage, before, quote.after);
  const interest = quote.accruedInterest > 0 ? `, with ${formatMoney(quote.accruedInterest)} of interest so far` : '';
  if (quote.paysOff) {
    return { ok: true, tone: effect.tone, text: `If you pay it off: ${effect.text}. It takes ${formatMoney(quote.total)} of cash${interest}.`, label: `Pay off for ${formatMoney(quote.total)}` };
  }
  return {
    ok: true,
    tone: effect.tone,
    text: `If you pay ${formatMoney(quote.amount)} off early: ${effect.text}. It takes ${formatMoney(quote.total)} of cash${interest}, and the payment drops to ${formatMoney(quote.paymentAfter)} a month.`,
    label: `Pay ${formatMoney(quote.total)}`,
  };
}

// ---------------------------------------------------------------------------
// No more borrowing: the sweep and the countdown, or the called loans
// ---------------------------------------------------------------------------

/** What a frozen line (or called loans) means now: figures from the sim (debt.ts). */
export interface FrozenInfo {
  /** The latest close's sweep (report.debt.sweep) and the month it closed, or null when that close swept nothing. */
  lastSweep: { amount: number; close: string } | null;
  /** debt.estimateSweep: what the next close would sweep if the line stays frozen. */
  nextSweep: number;
  /** debt.closesUntilAcceleration: frozen closes left before the bank calls the loans, or null (not frozen, or already called). */
  closesUntilCall: number | null;
  /** debt.acceleratedSchedule once the loans are called: what falls due at each close left (index 0 = the next), else null. */
  called: number[] | null;
  /** Today (for the close dates). */
  day: number;
  /** Total debt today. */
  owed: number;
  /** The stage is 'frozen' (a call can outlast the freeze). */
  frozen: boolean;
}

export interface FrozenView {
  tone: BankTone;
  /** Plain lines: 'called', 'end', 'sweep', 'last', 'countdown'. */
  items: { key: 'called' | 'end' | 'sweep' | 'last' | 'countdown'; text: string }[];
  /** Once called: what falls due at each close left ("Aug 1, 2027: about $50,000"). */
  due: string[];
}

/** The 1st of the month `k` closes after `day` (k = 1: the next close). */
export function closeDayAfter(day: number, k: number): number {
  let next = day;
  for (let i = 0; i < k; i++) next = nextCloseDay(next);
  return next;
}

/** Day of the next month close (the 1st of next month). */
export function nextCloseDay(day: number): number {
  const d = dateOf(day);
  return d.month === 12 ? dayOf({ year: d.year + 1, month: 1, day: 1 }) : dayOf({ year: d.year, month: d.month + 1, day: 1 });
}

/**
 * The sweep (next and last) and the countdown to the bank asking for every
 * loan back, in plain words; once it has, what falls due at each close
 * left. Null while there is neither a frozen line with debt nor a call.
 */
export function frozenView(info: FrozenInfo): FrozenView | null {
  const sweep: FrozenView['items'] = [];
  if (info.frozen && info.owed > 0) {
    sweep.push({
      key: 'sweep',
      text:
        info.nextSweep > 0
          ? `At the next month close (${formatDate(nextCloseDay(info.day))}) the bank takes about ${formatMoney(info.nextSweep)} of your spare cash to pay down what you owe.`
          : 'The bank takes part of your spare cash at each month close to pay down what you owe; none is expected at the next close.',
    });
    if (info.lastSweep) sweep.push({ key: 'last', text: `Last time it took ${formatMoney(info.lastSweep.amount)}, at the ${info.lastSweep.close} close.` });
  }
  if (info.called !== null && info.owed > 0) {
    const left = info.called.length;
    return {
      tone: 'danger',
      items: [
        {
          key: 'called',
          text: `The bank has asked for every loan back: ${formatMoney(info.owed)} in all, due ${left <= 1 ? 'at the next month close' : `over the next ${left} month closes`}.`,
        },
        { key: 'end', text: "If you can't pay what's due at month end, the game ends. Paying back early still works." },
        ...sweep,
      ],
      due: info.called.map((amount, i) => `${formatDate(closeDayAfter(info.day, i + 1))}: about ${formatMoney(amount)}`),
    };
  }
  if (!info.frozen || info.owed <= 0) return null;
  const left = info.closesUntilCall ?? FROZEN_ACCELERATION_CLOSES;
  const countdown =
    left <= 0
      ? "If you're still over a limit at the next month close, the bank asks for every loan back."
      : `If you're still over a limit, the bank calls every loan in ${plural(left, 'month')} (on ${formatDate(closeDayAfter(info.day, left))}), with ${plural(ACCELERATION_CLOSES, 'month')} after that to pay them off.`;
  return { tone: left <= ACCELERATION_WARNING_CLOSES ? 'danger' : 'warn', items: [...sweep, { key: 'countdown', text: countdown }], due: [] };
}

// ---------------------------------------------------------------------------
// What happens if I slip?
// ---------------------------------------------------------------------------

export interface SlipStep {
  key: 'warning' | 'penalty' | 'frozen' | 'called' | 'end';
  /** The step's name ("Warning"). */
  name: string;
  text: string;
  /** The player is on this step now. */
  current: boolean;
}

/** The ladder in plain steps, with the current one marked (none in good standing or on watch). */
export function slipLadder(health: Pick<BankHealth, 'level' | 'called' | 'noDebt'>): SlipStep[] {
  const at: SlipStep['key'] | null = health.called
    ? 'called'
    : health.noDebt
      ? null
      : health.level === 'warning' || health.level === 'penalty' || health.level === 'frozen'
        ? health.level
        : null;
  const steps: Omit<SlipStep, 'current'>[] = [
    { key: 'warning', name: HEALTH_WORD.warning, text: 'Go over a limit at a month close and you get a warning. Nothing changes yet.' },
    { key: 'penalty', name: HEALTH_WORD.penalty, text: `Still over at the next close: interest goes up ${plainRate(PENALTY_STEP_UP_BPS)} a year on everything you owe.` },
    { key: 'frozen', name: HEALTH_WORD.frozen, text: 'Still over: the bank stops lending and takes your spare cash each month.' },
    {
      key: 'called',
      name: CALLED_WORD,
      text: `After ${plural(FROZEN_ACCELERATION_CLOSES, 'month')} like that, the bank asks for every loan back, due within ${plural(ACCELERATION_CLOSES, 'month')}.`,
    },
    { key: 'end', name: 'Game over', text: "If you can't pay what's due, the game ends." },
  ];
  return steps.map((s) => ({ ...s, current: s.key === at }));
}

/** The missed-payment rule, plainly. */
export const MISSED_PAYMENT_RULE = "If you can't make a payment, borrowing stops at once and you pay a late fee.";

/** How to step back, with the progress so far while off a good standing. */
export function stepBackLine(stage: CovenantStage, compliantCloses: number): string {
  const progress = stage !== 'compliant' && compliantCloses > 0 ? ` You have ${compliantCloses} of ${COVENANT_CURE_CLOSES} so far.` : '';
  return `${stepBackText().replace(/^./, (c) => c.toUpperCase())}${progress}`;
}

// ---------------------------------------------------------------------------
// The next payment and the figures behind the checks ("What the bank counts")
// ---------------------------------------------------------------------------

/**
 * The warning line under the checks when the next loan payment is more than
 * the cash projected at that close (finance.estimateCashAtClose: after the
 * month's billing and running costs, which the close takes first); ''
 * otherwise.
 */
export function paymentWarning(estimate: number, cashAtClose: number, day: number): string {
  if (estimate <= 0 || cashAtClose >= estimate) return '';
  return (
    `Your next loan payment, about ${formatMoney(estimate)} on ${formatDate(nextCloseDay(day))}, is more than the cash you're expected to have then ` +
    `(about ${formatMoney(cashAtClose)}).`
  );
}

export interface Figure {
  label: string;
  value: string;
  /** Small print after the value. */
  sub?: string;
  tone?: BankTone | 'muted';
}

/** What the last close's test found (report.debt), for the disclosure beside today's figures. */
export interface LastTest {
  /** "Jul 2027": the month that close ended. */
  close: string;
  debt: Pick<DebtStats, 'creditBalance' | 'termBalance' | 'leverageX100' | 'coverageX100' | 'annualDebtService'>;
}

/** "6.02× · 0.91×" with what the test measured, or null when that close had no debt to test. */
export function lastTestFigure(last: LastTest | null): Figure | null {
  if (!last || last.debt.creditBalance + last.debt.termBalance <= 0) return null;
  const { leverageX100, coverageX100, annualDebtService } = last.debt;
  return {
    label: `Tested at the ${last.close} close`,
    value: `${formatLeverage(leverageX100 === null ? null : leverageX100 / 100)} · ${formatRatio(coverageX100 === null ? null : coverageX100 / 100)}`,
    sub: `years of profit (leverage) · earned per $1 (coverage), on ${formatMoney(annualDebtService)} a year of payments at the rates before that close re-priced`,
  };
}

/** "≈ $3,120 at the Feb 1, 2027 close", warn-toned when the cash projected at that close is below it. */
export function nextPaymentFigure(estimate: number, cashAtClose: number, day: number): Figure {
  if (estimate <= 0) return { label: 'Next loan payment', value: 'None due', tone: 'muted' };
  const short = cashAtClose < estimate;
  return {
    label: 'Next loan payment',
    value: `≈ ${formatMoney(estimate)}`,
    sub: `at the ${formatDate(nextCloseDay(day))} close${short ? ': more than the cash projected then' : ''}`,
    tone: short ? 'warn' : undefined,
  };
}

/** The cash projected at the next close before its loan payments, while a payment is due (null otherwise). */
export function cashAtCloseFigure(cashAtClose: number, estimate: number): Figure | null {
  if (estimate <= 0) return null;
  return {
    label: 'Cash before that payment',
    value: `≈ ${formatMoney(cashAtClose)}`,
    sub: 'expected at the next month close',
    tone: cashAtClose < 0 ? 'danger' : cashAtClose < estimate ? 'warn' : undefined,
  };
}

/** "smoothed: the mean of your last 3 closed months' revenue, at most 1.1× the weakest of them, × 12" */
export function lendingArrNote(): string {
  return `smoothed: the mean of your last ${plural(ARR_TRAILING_MONTHS, 'closed month')}' revenue, at most ${formatMultiple(ARR_SPIKE_CAP)} the weakest of them, × 12`;
}

/**
 * Every figure behind the two checks, for "What the bank counts": each in
 * plain words with the bank's own name beside it. Debt figures carry no tone
 * (never success green).
 */
export function bankFigures(
  m: CovenantMetrics,
  extra: { credit: number; term: number; estimate: number; cashAtClose: number; day: number; last: LastTest | null },
): Figure[] {
  const tested = lastTestFigure(extra.last);
  const projected = cashAtCloseFigure(extra.cashAtClose, extra.estimate);
  return [
    { label: 'What you owe', value: formatMoney(m.totalDebt), sub: `${formatMoney(extra.credit)} of emergency cash (the credit line) and ${formatMoney(extra.term)} in loans` },
    {
      label: 'Profit, as the bank counts it',
      value: `${formatMoney(m.underwritingCashFlow)} a year`,
      sub:
        `your yearly bills minus running costs (operating cash flow, ${formatMoney(m.annualOperatingCashFlow)} a year), ` +
        `or ${formatPercent(UNDERWRITING_MIN_MARGIN)} of your yearly bills if that is more: the bank's minimum margin`,
      tone: m.underwritingCashFlow > 0 ? undefined : 'danger',
    },
    { label: 'Yearly bills, as the bank counts them', value: `${formatMoney(m.arr)} a year`, sub: `lending ARR, ${lendingArrNote()}` },
    { label: 'Loan payments, next 12 months', value: `${formatMoney(m.annualDebtService)} a year`, sub: "debt service, at today's rates" },
    { label: 'Years of profit', value: formatLeverage(m.leverage), sub: `leverage: what you owe ÷ profit; the limit is ${formatRatio(COVENANT_MAX_LEVERAGE)}` },
    { label: 'Earned per $1 of payments', value: formatRatio(m.coverage), sub: `coverage (DSCR): profit ÷ loan payments; at least ${formatRatio(COVENANT_MIN_COVERAGE)}` },
    ...(tested ? [tested] : []),
    nextPaymentFigure(extra.estimate, extra.cashAtClose, extra.day),
    ...(projected ? [projected] : []),
  ];
}

// ---------------------------------------------------------------------------
// Bank messages
// ---------------------------------------------------------------------------

/** Notices the Bank keeps to reread: the debt notices, long and gone from the toasts in seconds. */
const BANK_NOTICE_KINDS: ReadonlySet<NoticeKind> = new Set<NoticeKind>([
  'paymentDue',
  'paymentMissed',
  'covenantWarning',
  'covenantPenalty',
  'creditFrozen',
  'covenantCured',
  'loanPaidOff',
  'debtSwept',
  'accelerationWarning',
  'loansCalled',
]);

/** How many of them the Bank lists. */
export const BANK_NOTICES_SHOWN = 5;

/** The Bank lists notices of this kind to reread. */
export function isBankNotice(kind: NoticeKind): boolean {
  return BANK_NOTICE_KINDS.has(kind);
}

/** Longest headline a narrow screen toasts for a bank notice. */
const HEADLINE_MAX = 180;

/**
 * A bank notice cut to its headline, for a toast on a narrow screen (the full
 * text would cover the map; the Bank lists it): the first sentence, or the
 * part before its first colon when that sentence is long, or the first
 * HEADLINE_MAX characters at a word; then where to read the rest.
 */
export function noticeHeadline(message: string): string {
  const end = message.indexOf('. ');
  let head = end >= 0 ? message.slice(0, end + 1) : message;
  if (head.length > HEADLINE_MAX) {
    const colon = head.indexOf(': ');
    if (colon >= 0 && colon <= HEADLINE_MAX) head = `${head.slice(0, colon)}.`;
    else head = `${head.slice(0, head.lastIndexOf(' ', HEADLINE_MAX))}…`;
  }
  return head === message ? message : `${head} Full notice in the Bank.`;
}

export interface BankNoticeView {
  id: number;
  /** "Aug 1, 2027" */
  date: string;
  text: string;
  tone: ToastTone;
}

/** The latest debt notices, newest first, at most `max`. */
export function bankNotices(notices: readonly Notice[], max: number = BANK_NOTICES_SHOWN): BankNoticeView[] {
  const out: BankNoticeView[] = [];
  for (let i = notices.length - 1; i >= 0 && out.length < max; i--) {
    const n = notices[i] as Notice;
    if (BANK_NOTICE_KINDS.has(n.kind)) out.push({ id: n.id, date: formatDate(n.day), text: n.message, tone: noticeTone(n) });
  }
  return out;
}

/** "Bank messages (3)" */
export function messagesLabel(count: number): string {
  return `Bank messages (${count})`;
}

/** A typed amount the sim can take: a whole number >= 1, else null. */
export function parseAmount(text: string): number | null {
  const n = parseNumberField(text.replace(/[$,\s]/g, ''));
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/** "THE BANK · MARTEN RUN FIBER" (upper-cased by CSS): the header, with the company's name as text. */
export function bankHeader(companyName: string): string {
  const name = companyName.trim();
  return name ? `The Bank · ${name}` : 'The Bank';
}

// ---------------------------------------------------------------------------
// The first view in pictures: at most a handful of words each, with the whole
// sentence from the models above one tap away (bankGlance.TapFlag)
// ---------------------------------------------------------------------------

/** What Sterling says under the health word: at most five words, the sentence behind a tap is healthSentence's. */
export function healthSay(health: BankHealth): string {
  if (health.called) return 'I need it all back.';
  if (health.noDebt) return health.level === 'good' ? 'Debt-free. I admire restraint.' : 'All clear next month.';
  switch (health.level) {
    case 'good':
      return 'Your standing is sterling.';
    case 'watch':
      return health.failingNow ? 'A warning is coming.' : 'Drawing close to my line.';
    case 'warning':
      return 'Over the line. First warning.';
    case 'penalty':
      return `${formatPercentFine(health.penaltyBps / 10_000)} extra. Compounding trouble.`;
    case 'frozen': {
      const left = health.closesUntilCalled;
      return left !== null && left <= 0 ? 'Last month to fix this.' : 'Time is running out.';
    }
  }
}

export interface OwePart {
  kind: 'loan' | 'credit';
  amount: number;
  /** Share of everything owed, 0..1. */
  share: number;
  /** "Loan 2: $40,000" */
  label: string;
}

export interface OweView {
  total: number;
  loans: number;
  credit: number;
  /** One stretch of the bar per loan, then the emergency cash; none with no debt. */
  parts: OwePart[];
  /** The bar in words. */
  label: string;
}

export function oweView(state: GameState): OweView {
  const credit = state.debt.credit.balance;
  const total = totalDebt(state);
  const loans = total - credit;
  const part = (kind: OwePart['kind'], amount: number, name: string): OwePart => ({ kind, amount, share: amount / total, label: `${name}: ${formatMoney(amount)}` });
  const parts = [...state.debt.loans.map((l) => part('loan', l.balance, `Loan ${l.id}`)), ...(credit > 0 ? [part('credit', credit, 'Emergency cash')] : [])];
  return { total, loans, credit, parts, label: total > 0 ? `You owe ${formatMoney(total)}: ${formatMoney(loans)} in loans and ${formatMoney(credit)} of emergency cash` : 'You owe nothing' };
}

export interface NextPaymentView {
  /** "$1,683" */
  amount: string;
  /** "May 1" */
  when: string;
  covered: boolean;
  /** "$3,000 short" while the close won't have the cash, else ''. */
  short: string;
  /** All of it in words. */
  label: string;
}

/** The next loan payment and whether the cash projected at that close covers it; null with none due. */
export function nextPaymentView(estimate: number, cashAtClose: number, day: number): NextPaymentView | null {
  if (estimate <= 0) return null;
  const close = nextCloseDay(day);
  const covered = cashAtClose >= estimate;
  const amount = formatMoney(estimate);
  return {
    amount,
    when: `${MONTH_ABBR[dateOf(close).month - 1] ?? ''} ${dateOf(close).day}`,
    covered,
    short: covered ? '' : `${formatMoney(estimate - cashAtClose)} short`,
    label: covered ? `Next loan payment: about ${amount} on ${formatDate(close)}. Your cash covers it.` : paymentWarning(estimate, cashAtClose, day),
  };
}

const flag = (pic: PictureId, text: string, tone: GlanceTone, detail: string): Flag => ({ pic, text, tone, detail });

/** effectWords in a few words and a picture; `detail` is the whole preview. */
export function effectFlag(stage: CovenantStage, before: CovenantMetrics, after: CovenantMetrics, detail: string): Flag {
  if (!after.compliant) {
    const next = stageAfterClose(stage, false);
    if (next === 'warning') return flag('warn', 'Warning next month', 'bad', detail);
    if (next === 'penalty') return flag('warn', 'Higher interest next month', 'bad', detail);
    return flag('stop', HEALTH_WORD.frozen, 'bad', detail);
  }
  if (after.totalDebt <= 0) return flag('check', "You'd owe nothing", 'good', detail);
  if (!covenantsWithin(after, BANK_WATCH_HEADROOM)) return flag('warn', 'Close to the limit', 'warn', detail);
  if (!before.compliant) return flag('check', 'Back inside the limits', 'good', detail);
  if (stage !== 'compliant') return flag('check', 'Still inside the limits', 'good', detail);
  const was = healthLevel(stage, before, before.totalDebt > 0);
  return flag('check', was === 'good' ? `Still ${HEALTH_WORD.good}` : `Back to ${HEALTH_WORD.good}`, 'good', detail);
}

/** An amount that can't be used, in a few words: the limit it broke when the sentence names one. */
export function problemFlag(sentence: string): Flag {
  const say = (text: string, pic: PictureId = 'warn') => flag(pic, text, 'warn', sentence);
  const money = sentence.match(/-?\$[\d,]+/g) ?? [];
  if (/whole dollars/.test(sentence)) return say('Whole dollars only');
  if (/^The smallest loan/.test(sentence)) return say(`At least ${money[0]}`);
  if (/^(The most the bank|You can take up to|You can pay back up to|You're using|Loan \d+ has)/.test(sentence)) return say(`At most ${money[0]}`);
  if (/^That takes/.test(sentence)) return say('Not enough cash', 'cash');
  if (/^You have no emergency cash/.test(sentence)) return say('Nothing to pay back', 'check');
  return say('Not possible now', 'stop');
}

const problem = (preview: Preview): Outcome => ({ flag: problemFlag(preview.text), change: null });

/** Borrowing, drawn: the pointer, the cash and the monthly payment (the sentence is borrowPreview's); null when nothing can be borrowed. */
export function borrowOutcome(quote: TermLoanQuote, health: BankHealth, stage: CovenantStage, cash: number): Outcome | null {
  const preview = borrowPreview(quote, stage);
  if (!preview) return null;
  if (!quote.ok || quote.payment <= 0) return problem(preview);
  return {
    flag: effectFlag(stage, quote.before, quote.after, preview.text),
    change: {
      from: healthPoint(health),
      to: pointAfter(stage, quote.after),
      cash: { before: cash, after: quote.cashAfter },
      facts: [{ pic: 'calendar', value: `${formatMoney(quote.payment)}/mo`, cap: 'monthly payment', label: `to pay back for ${quote.termYears} years` }],
    },
  };
}

export function drawOutcome(quote: DrawQuote, health: BankHealth, stage: CovenantStage, available: number, cash: number): Outcome {
  const preview = drawPreview(quote, stage, available);
  if (!quote.ok) return problem(preview);
  return {
    flag: effectFlag(stage, quote.before, quote.after, preview.text),
    change: {
      from: healthPoint(health),
      to: pointAfter(stage, quote.after),
      cash: { before: cash, after: quote.cashAfter },
      facts: [{ pic: 'coin', value: formatMoney(quote.interestToClose), cap: 'interest', label: 'interest if you keep it to the month end' }],
    },
  };
}

export function repayOutcome(quote: RepayQuote, health: BankHealth, stage: CovenantStage, offer: Pick<CreditOffer, 'balance' | 'maxRepay'>, cash: number): Outcome {
  const preview = repayPreview(quote, stage, offer);
  if (!quote.ok) return problem(preview);
  return {
    flag: effectFlag(stage, quote.before, quote.after, preview.text),
    change: {
      from: healthPoint(health),
      to: pointAfter(stage, quote.after),
      cash: { before: cash, after: quote.cashAfter },
      facts: [],
    },
  };
}

export function prepayOutcome(quote: PrepayQuote, health: BankHealth, stage: CovenantStage, loan: Pick<TermLoan, 'balance' | 'payment'>, cash: number): Outcome {
  const preview = prepayPreview(quote, stage, health.metrics, loan.balance, cash);
  if (!preview.ok) return problem(preview);
  const after = quote.paysOff ? 0 : quote.paymentAfter;
  return {
    flag: effectFlag(stage, health.metrics, quote.after, preview.text),
    change: {
      from: healthPoint(health),
      to: pointAfter(stage, quote.after),
      cash: { before: cash, after: cash - quote.total },
      facts: [{ pic: 'calendar', value: `${formatMoney(loan.payment)} → ${formatMoney(after)}/mo`, cap: 'monthly payment', label: 'the monthly payment, before and after' }, ...(quote.accruedInterest > 0 ? [{ pic: 'coin' as const, value: `+${formatMoney(quote.accruedInterest)}`, cap: 'interest so far', label: 'of interest so far, on top' }] : [])],
    },
  };
}

/** The verified cure (or how the bank steps back) in a few words; its button is cureAction's. Null for neither. */
export function cureFlag(option: CureOption | null | undefined, called: boolean, recovering: string, compliantCloses: number): Flag | null {
  const advice = cureAdvice(option, called);
  if (option && advice) {
    if (option.kind === 'grow') return flag('coin', `Earn ${formatMoney(option.amount)}/yr more`, 'warn', advice);
    return flag('wrench', option.kind === 'repayAll' ? 'This clears it' : 'Passes both checks', 'good', advice);
  }
  return recovering ? flag('calendar', `${Math.min(compliantCloses, COVENANT_CURE_CLOSES)}/${COVENANT_CURE_CLOSES} good months`, 'good', recovering) : null;
}

/** borrowBlocked in a few words, or null when something can be borrowed. */
export function borrowBlockedFlag(maxAmount: number, health: Pick<BankHealth, 'level' | 'called' | 'metrics'>): Flag | null {
  const why = borrowBlocked(maxAmount, health);
  if (!why) return null;
  if (health.called) return flag('stop', 'Pay everything back first', 'bad', why);
  if (health.level === 'frozen') return flag('stop', 'Not for now', 'bad', why);
  if (health.metrics.arr <= 0) return flag('join', 'Sign up customers first', 'warn', why);
  return flag('bank', "That's all for now", 'warn', why);
}

/** creditView's reason in a few words, or null when some can be taken. */
export function creditBlockedFlag(view: CreditView, health: Pick<BankHealth, 'level' | 'called'>, offer: Pick<CreditOffer, 'limit' | 'frozen'>): Flag | null {
  if (!view.why) return null;
  if (health.called) return flag('stop', 'Pay everything back first', 'bad', view.why);
  if (offer.frozen) return flag('stop', 'Not for now', 'bad', view.why);
  if (offer.limit <= 0) return flag('join', 'Sign up customers first', 'warn', view.why);
  return flag('cash', 'All used up', 'warn', view.why);
}

/** frozenView's lines in a few words each, by key ('last' sits in the sweep's sentence). */
export function frozenFlags(view: FrozenView, info: FrozenInfo): Partial<Record<FrozenView['items'][number]['key'], Flag>> {
  const out: ReturnType<typeof frozenFlags> = {};
  const tone: GlanceTone = view.tone === 'danger' ? 'bad' : 'warn';
  for (const { key, text } of view.items) {
    if (key === 'called') out.called = flag('calendar', view.due.length > 1 ? `Due over ${plural(view.due.length, 'month')}` : 'All due next month', 'bad', text);
    else if (key === 'end') out.end = flag('stop', 'Miss one: game over', 'bad', text);
    else if (key === 'sweep') out.sweep = flag('cash', info.nextSweep > 0 ? `Bank takes ~${formatMoney(info.nextSweep)}` : 'Bank takes spare cash', 'warn', text);
    else if (key === 'countdown') {
      const left = info.closesUntilCall ?? FROZEN_ACCELERATION_CLOSES;
      out.countdown = flag('calendar', left <= 0 ? 'Last chance this month' : `${plural(left, 'month')} left`, tone, text);
    }
  }
  return out;
}

/** The slip ladder's picture and few words for each step (its sentence is slipLadder's). */
export function slipGlance(key: SlipStep['key']): { pic: PictureId; short: string } {
  switch (key) {
    case 'warning':
      return { pic: 'warn', short: 'Nothing changes yet' };
    case 'penalty':
      return { pic: 'coin', short: `Loans cost ${plainRate(PENALTY_STEP_UP_BPS)} more` };
    case 'frozen':
      return { pic: 'stop', short: 'Bank takes spare cash' };
    case 'called':
      return { pic: 'bank', short: `All due in ${plural(ACCELERATION_CLOSES, 'month')}` };
    case 'end':
      return { pic: 'sad', short: "If you can't pay" };
  }
}

/** "The bank" speaks through Sterling in the news pills. */
const sterling = (mood: Mood, pic: PictureId, text: string): News => ({ who: 'banker', mood, pic, text });

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

const ENTER_AMOUNT = 'Enter an amount in whole dollars';
/** How long the sheet shows what was just done. */
const DONE_MS = 4_000;

/** The status icons (trusted markup): shape and color, never color alone. */
const HEALTH_SVG: Readonly<Record<HealthView['icon'], string>> = {
  check: '<circle class="hi-ring" cx="28" cy="28" r="28"/><circle class="hi-shape" cx="28" cy="28" r="18"/><path class="hi-mark" d="M20 28.5l5.5 5.5L37 22.5"/>',
  watch: '<circle class="hi-ring" cx="28" cy="28" r="28"/><circle class="hi-shape" cx="28" cy="28" r="18"/><path class="hi-mark" d="M28 19.5v10"/><circle class="hi-dot" cx="28" cy="36" r="2.6"/>',
  warning: '<circle class="hi-ring" cx="28" cy="28" r="28"/><path class="hi-shape" d="M28 9.5L47 43H9z"/><path class="hi-mark" d="M28 21v10"/><circle class="hi-dot" cx="28" cy="37.5" r="2.6"/>',
  rate: '<circle class="hi-ring" cx="28" cy="28" r="28"/><path class="hi-shape" d="M28 9.5L47 43H9z"/><path class="hi-mark" d="M28 38V23M22 29l6-6 6 6"/>',
  stop: '<circle class="hi-ring" cx="28" cy="28" r="28"/><path class="hi-shape" d="M21 10h14l11 11v14L35 46H21L10 35V21z"/><path class="hi-mark" d="M19 28h18"/>',
};

let bankIds = 0;

function setDisabled(node: HTMLButtonElement | HTMLInputElement, disabled: boolean): void {
  if (node.disabled !== disabled) node.disabled = disabled;
}

function setAttr(node: Element, name: string, value: string): void {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

function setHidden(node: HTMLElement, hidden: boolean): void {
  if (node.hidden !== hidden) node.hidden = hidden;
}

const hiddenText = (text = '', attrs: Record<string, string> = {}) => el('span', { class: 'visually-hidden', text, attrs });

/** Container tones are is-ok / is-warn / is-danger (style.css's tone-* colors every number inside: figures only). */
function setTone(node: HTMLElement, tone: string | null, tones: readonly string[] = ['ok', 'warn', 'danger'], prefix: 'is' | 'tone' = 'is'): void {
  for (const t of tones) node.classList.toggle(`${prefix}-${t}`, tone === t);
}

/** A <dl> of label/value rows, built once and updated in place. */
class FigureList {
  readonly root: HTMLDListElement;
  private readonly rows: { value: HTMLElement; sub: HTMLElement; row: HTMLElement }[] = [];

  constructor(cls: string, private readonly testPrefix?: string) {
    this.root = el('dl', { class: `bank-figs ${cls}` });
  }

  set(figures: Figure[]): void {
    while (this.rows.length < figures.length) {
      const value = el('span', { class: 'num' });
      const sub = el('small', { class: 'bank-sub' });
      const row = el('div', { class: 'bank-fig' }, [el('dt'), el('dd', {}, [value, sub])]);
      this.rows.push({ value, sub, row });
      this.root.append(row);
    }
    this.rows.forEach((dom, i) => {
      const f = figures[i];
      setHidden(dom.row, !f);
      if (!f) return;
      setText(dom.row.firstElementChild as HTMLElement, f.label);
      if (this.testPrefix) setAttr(dom.value, 'data-testid', `${this.testPrefix}-${f.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}`);
      setText(dom.value, f.value);
      setTone(dom.value, f.tone ?? null, ['ok', 'warn', 'danger', 'muted'], 'tone');
      setText(dom.sub, f.sub ?? '');
      setHidden(dom.sub, !f.sub);
    });
  }
}

/** A list of plain lines, rebuilt only when its content changes (no inputs inside). */
function setLines(list: HTMLElement, items: string[], key: { value: string }, tag: 'li' | 'p' = 'li'): void {
  const next = items.join('\n');
  if (next === key.value) return;
  key.value = next;
  list.replaceChildren(...items.map((t) => el(tag, { text: t })));
  setHidden(list, items.length === 0);
}

/** Rate rows rebuilt when they change. */
function setRateRows(list: HTMLElement, rows: RateRowView[], key: { value: string }): void {
  const next = JSON.stringify(rows);
  if (next === key.value) return;
  key.value = next;
  list.replaceChildren(
    ...rows.map((r) =>
      el('div', { class: `bank-rate-row rate-${r.key}`, attrs: { 'data-rate': r.key } }, [
        el('dt', {}, [el('span', { text: r.label }), el('small', { text: r.note })]),
        el('dd', { class: 'num', text: r.value }),
      ]),
    ),
  );
}

/** One of the two checks: its sentence, bar, limit marker and status words. */
class CheckRow {
  readonly root: HTMLElement;
  private readonly sentence: HTMLElement;
  private readonly status: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly marker: HTMLElement;
  private readonly markerLabel: HTMLElement;
  private readonly start: HTMLElement;
  private readonly end: HTMLElement;
  private key = '';

  constructor(kind: CheckView['key']) {
    this.sentence = el('p', { class: 'bank-check-sentence' });
    this.status = el('span', { class: 'bank-check-status', attrs: { 'data-testid': `bank-check-${kind}-status` } });
    this.fill = el('span', { class: 'bank-bar-fill' });
    this.marker = el('span', { class: 'bank-bar-marker' });
    this.bar = el('span', { class: 'bank-bar', attrs: { role: 'img' } }, [this.fill, this.marker]);
    this.start = el('span', { class: 'bank-scale-start' });
    this.markerLabel = el('span', { class: 'bank-scale-limit' });
    this.end = el('span', { class: 'bank-scale-end' });
    this.root = el('div', { class: 'bank-check', attrs: { 'data-check': kind, 'data-testid': `bank-check-${kind}` } }, [
      this.sentence,
      this.bar,
      el('span', { class: 'bank-scale', attrs: { 'aria-hidden': 'true' } }, [this.start, this.markerLabel, this.end]),
      this.status,
    ]);
  }

  set(view: CheckView): void {
    const key = JSON.stringify(view);
    if (key === this.key) return;
    this.key = key;
    this.sentence.replaceChildren(...view.parts.map((p) => (p.strong ? el('b', { text: p.text }) : document.createTextNode(p.text))));
    setText(this.status, view.statusText);
    setAttr(this.root, 'data-status', view.status);
    setAttr(this.bar, 'aria-label', view.barLabel);
    this.fill.style.width = `${Math.round(view.fill * 1000) / 10}%`;
    const at = `${Math.round(view.marker * 1000) / 10}%`;
    this.marker.style.left = at;
    this.markerLabel.style.left = at;
    setText(this.markerLabel, view.markerLabel);
    setText(this.start, view.scaleStart);
    setText(this.end, view.scaleEnd);
  }
}

interface LoanDom {
  root: HTMLElement;
  line: HTMLElement;
  balance: HTMLElement;
  paid: HTMLElement;
  facts: HTMLElement;
  factsKey: string;
  note: HTMLElement;
  toggle: HTMLButtonElement;
  form: HTMLElement;
  input: HTMLInputElement;
  outcome: OutcomeCard;
  confirm: HTMLButtonElement;
  error: HTMLElement;
  /** The form was opened with this balance prefilled (reset when the balance changes and nothing was typed). */
  filledFor: number;
  typed: boolean;
}

/** Open the Bank over the game; at most one at a time. */
export class BankPanel {
  private sheet: Sheet | null = null;
  private view: BankView | null = null;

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

  open(): void {
    if (this.sheet?.isOpen) return;
    if (this.session.state.gameOver) return;
    const sheet = openSheet({
      title: 'Bank',
      className: 'bank',
      page: 'bank',
      onClose: () => {
        if (this.sheet === sheet) {
          this.sheet = null;
          this.view = null;
        }
      },
    });
    this.sheet = sheet;
    this.view = new BankView(sheet, this.session, this.toasts);
    this.view.refresh(true);
    sheet.dialog.querySelector<HTMLButtonElement>('.sheet-close')?.focus();
  }

  /** Every frame while open: refresh the figures in place when the day or anything else changed. */
  update(session: GameSession): void {
    if (!this.view || !this.sheet?.isOpen) return;
    if (session.state.gameOver) {
      this.close();
      return;
    }
    this.view.refresh(false);
  }
}

type Pane = 'borrow' | 'payback';
/** Where borrowed money comes from: a loan, or emergency cash (the credit line). */
type Source = 'loan' | 'credit';

class BankView {
  private seen = { state: null as GameState | null, day: -1, revision: -1 };
  /**
   * The one live region: what the player's own choice just previewed. The
   * figures refresh every game day and would chatter if they were live.
   */
  private readonly live: HTMLElement;
  /** What was just borrowed or paid: the toast is behind the sheet, so the Bank says it too. */
  private readonly done = el('div', { class: 'bank-done', attrs: { 'data-testid': 'bank-done', 'aria-hidden': 'true', hidden: '' } });
  private doneTimer = 0;
  // Health: Sterling, the word, the gauge.
  private readonly healthBox: HTMLElement;
  private readonly face: HTMLElement;
  private faceKey = '';
  private readonly gauge = new HealthGauge();
  private readonly healthIcon: HTMLElement;
  private readonly healthWord: HTMLElement;
  private readonly say = new TapFlag('bank-health-say', 'bank-say');
  private healthIconKey = '';
  // What to do about it, and what the bank is doing.
  private readonly cureBox: HTMLElement;
  private readonly cureFlag = new TapFlag('bank-cure-text');
  private readonly cureCash: HTMLElement;
  private readonly cureButton: HTMLButtonElement;
  private cure: CureAction | null = null;
  private readonly frozenBox: HTMLElement;
  private readonly frozenLines: Record<'called' | 'end' | 'sweep' | 'countdown', TapFlag>;
  private readonly frozenLast: HTMLElement;
  private readonly frozenDue: HTMLElement;
  private frozenKey = '';
  // What is owed, and the next payment.
  private readonly oweTotal: HTMLElement;
  private readonly oweBar: HTMLElement;
  private readonly oweLoans: HTMLElement;
  private readonly oweCredit: HTMLElement;
  private oweKey = '';
  private readonly payment: HTMLElement;
  private readonly paymentAmount: HTMLElement;
  private readonly paymentWhen: HTMLElement;
  private readonly paymentOk: HTMLElement;
  private readonly paymentWarn = new TapFlag('bank-payment-warning');
  // The two buttons and the pane they open.
  private readonly body: HTMLElement;
  private pane: Pane | null = null;
  private source: Source = 'loan';
  private readonly actions: HTMLElement;
  private readonly borrowToggle: HTMLButtonElement;
  private readonly borrowUpTo: HTMLElement;
  private readonly paybackToggle: HTMLButtonElement;
  private readonly paybackOwed: HTMLElement;
  private readonly borrowPane: HTMLElement;
  private readonly paybackPane: HTMLElement;
  private readonly loanTab: HTMLButtonElement;
  private readonly creditTab: HTMLButtonElement;
  // A loan.
  private readonly loanSide: HTMLElement;
  private readonly borrowWhy = new TapFlag('bank-borrow-why');
  private readonly builder: HTMLElement;
  private readonly bigAmount: HTMLElement;
  private readonly slider: HTMLInputElement;
  private readonly chipButtons: HTMLButtonElement[] = [];
  private readonly otherChip: HTMLButtonElement;
  private readonly otherRow: HTMLElement;
  private readonly termInput: HTMLInputElement;
  private readonly upTo: HTMLElement;
  private readonly yearButtons = new Map<TermYears, HTMLButtonElement>();
  private readonly termOutcome = new OutcomeCard('bank-term-preview');
  private readonly termRepriced = new TapFlag('bank-term-repriced');
  private readonly termRate: HTMLElement;
  private readonly termRateRows: HTMLElement;
  private readonly termRateKey = { value: '' };
  private readonly termDetails: HTMLElement;
  private readonly termDetailsKey = { value: '' };
  private readonly termError: HTMLElement;
  private readonly borrowButton: HTMLButtonElement;
  private chips: AmountChip[] = [];
  private termYears: TermYears = TERM_LOAN_YEARS[0] ?? 5;
  /** "Other amount" is chosen: the field shows, whatever it holds. */
  private otherMode = false;
  /** The player chose an amount (a chip, the slider or typing): new figures leave it alone. */
  private termDirty = false;
  /** Capacity, starting amount and term the builder's default amount was last set for. */
  private termDefaultKey = '';
  private termPrefill = 0;
  // Emergency cash.
  private readonly creditSide: HTMLElement;
  private readonly creditMeter: HTMLElement;
  private creditKey = '';
  private readonly creditSummary: HTMLElement;
  private readonly creditRate: HTMLElement;
  private readonly creditWhy = new TapFlag('bank-credit-why');
  private readonly drawForm: HTMLElement;
  private readonly drawInput: HTMLInputElement;
  private readonly drawButton: HTMLButtonElement;
  private readonly drawPresetButtons: HTMLButtonElement[] = [];
  private readonly drawOutcome = new OutcomeCard('bank-draw-preview');
  private readonly drawError: HTMLElement;
  private readonly creditRateShort: HTMLElement;
  private readonly creditRateRows: HTMLElement;
  private readonly creditRateKey = { value: '' };
  private readonly creditLimitNote: HTMLElement;
  private drawPresets: Preset[] = [];
  // Pay back.
  private readonly loanList: HTMLElement;
  private readonly loansEmpty: HTMLElement;
  private readonly loans = new Map<LoanId, LoanDom>();
  private readonly repayForm: HTMLElement;
  private readonly repayHead: HTMLElement;
  private readonly repayUsing: HTMLElement;
  private readonly repayInput: HTMLInputElement;
  private readonly repayButton: HTMLButtonElement;
  private readonly repayPresetButtons: HTMLButtonElement[] = [];
  private readonly repayOutcome = new OutcomeCard('bank-repay-preview');
  private readonly repayWhy: HTMLElement;
  private readonly repayError: HTMLElement;
  private repayPresets: Preset[] = [];
  // One tap away: the checks, what a slip leads to, the bank's messages.
  private readonly checksSentence: HTMLElement;
  private readonly debtRow = new CheckRow('debt');
  private readonly coverageRow = new CheckRow('coverage');
  private readonly figures = new FigureList('bank-count-figs', 'bank-fig');
  private readonly slip: HTMLElement;
  private readonly ladder: HTMLElement;
  private readonly ladderSteps = new Map<SlipStep['key'], { root: HTMLElement; flag: TapFlag }>();
  private readonly stepBack = new TapFlag('bank-step-back');
  private readonly messages: HTMLDetailsElement;
  private readonly messagesCount: HTMLElement;
  private readonly messagesLabel: HTMLElement;
  private readonly noticeList: HTMLElement;
  private noticesKey = '';

  constructor(
    sheet: Sheet,
    private readonly session: GameSession,
    private readonly toasts: Toasts,
  ) {
    this.body = sheet.body;
    const id = `bank-${++bankIds}`;
    const state = session.state;

    // The header says "The Bank"; whose bank is for screen readers (the HUD shows the company), and the dialog keeps the plain name "Bank".
    const title = sheet.dialog.querySelector<HTMLElement>('.sheet-title');
    if (title) {
      const full = bankHeader(state.company.name);
      const shown = bankHeader('');
      title.classList.add('bank-eyebrow');
      title.replaceChildren(shown, hiddenText(full.slice(shown.length)));
    }
    sheet.dialog.removeAttribute('aria-labelledby');
    sheet.dialog.setAttribute('aria-label', 'Bank');

    const button = (label: string, cls: string, run: () => void, attrs: Record<string, string> = {}) =>
      el('button', { class: `btn ${cls}`, text: label, attrs: { type: 'button', ...attrs }, on: { click: run } });
    /** A button with a picture before its words. */
    const picButton = (picture: HTMLElement, children: (Node | string | null)[], cls: string, run: () => void, attrs: Record<string, string> = {}) =>
      el('button', { class: `btn ${cls}`, attrs: { type: 'button', ...attrs }, on: { click: run } }, [picture, ...children]);
    const amountInput = (label: string, testid: string) =>
      el('input', {
        class: 'field num bank-amount',
        attrs: { type: 'number', inputmode: 'numeric', min: '1', step: '1', placeholder: 'Amount', 'aria-label': label, 'data-testid': testid },
      });
    const moneyField = (input: HTMLInputElement) => el('span', { class: 'money-field bank-money' }, [el('span', { text: '$', attrs: { 'aria-hidden': 'true' } }), input]);
    const error = () => el('p', { class: 'sheet-error', attrs: { role: 'alert', hidden: '' } });
    const details = (cls: string, testid: string, summary: (Node | string)[], children: (Node | null)[]) =>
      el('details', { class: `bank-more ${cls}`, attrs: { 'data-testid': testid } }, [
        el('summary', {}, [...summary, el('span', { class: 'bank-more-chevron', attrs: { 'aria-hidden': 'true' } })]),
        ...children,
      ]);
    const presetRow = (label: string) => el('div', { class: 'bank-presets', attrs: { role: 'group', 'aria-label': label } });

    this.live = el('p', { class: 'visually-hidden', attrs: { role: 'status', 'aria-live': 'polite' } });

    // 1. Health: Sterling's face, the gauge, the word and what it means in a few words.
    this.face = el('div', { class: 'bank-face' });
    this.healthIcon = el('span', { class: 'bank-health-icon', attrs: { 'aria-hidden': 'true' } });
    this.healthWord = el('span', { class: 'bank-health-word' });
    this.say.body.querySelector('p')?.setAttribute('id', `${id}-health`);
    this.say.body.querySelector('p')?.setAttribute('data-testid', 'bank-health-sentence');
    this.healthBox = el('div', { class: 'bank-health', attrs: { 'data-testid': 'bank-health' } }, [
      this.face,
      this.gauge.root,
      el('h3', { class: 'bank-health-title', attrs: { 'data-testid': 'bank-health-title' } }, [this.healthIcon, hiddenText('Bank health: '), this.healthWord]),
      this.say.root,
    ]);
    sheet.dialog.setAttribute('aria-describedby', `${id}-health`);

    // The way back, and (no more borrowing, or the loans called) what the bank is doing.
    this.cureCash = el('div', { class: 'bank-cure-cash' });
    this.cureButton = button('', 'sheet-primary bank-cure-action', () => this.runCure(), { 'data-testid': 'bank-cure-action' });
    this.cureBox = el('div', { class: 'bank-card bank-cure', attrs: { 'data-testid': 'bank-cure', hidden: '' } }, [this.cureFlag.root, this.cureCash, this.cureButton]);
    this.frozenLines = {
      called: new TapFlag('bank-frozen-called'),
      countdown: new TapFlag('bank-frozen-countdown'),
      sweep: new TapFlag('bank-frozen-sweep'),
      end: new TapFlag('bank-frozen-end'),
    };
    this.frozenLast = el('p', { attrs: { 'data-testid': 'bank-frozen-last', hidden: '' } });
    this.frozenLines.sweep.body.append(this.frozenLast);
    this.frozenDue = el('ol', { class: 'bank-frozen-due', attrs: { 'aria-label': 'What falls due at each month close', 'data-testid': 'bank-frozen-due', hidden: '' } });
    this.frozenBox = el('div', { class: 'bank-card bank-frozen', attrs: { 'data-testid': 'bank-frozen', role: 'group', 'aria-label': 'What the bank is doing now', hidden: '' } }, [
      this.frozenLines.called.root,
      this.frozenDue,
      this.frozenLines.countdown.root,
      this.frozenLines.sweep.root,
      this.frozenLines.end.root,
    ]);

    // 2. What is owed as one bar, and the next payment.
    this.oweTotal = el('b', { class: 'num bank-owe-total', attrs: { 'data-testid': 'bank-owe-total' } });
    this.oweBar = el('div', { class: 'bank-owe-bar', attrs: { role: 'img', 'data-testid': 'bank-owe-bar' } });
    this.oweLoans = el('b', { class: 'num' });
    this.oweCredit = el('b', { class: 'num' });
    this.paymentAmount = el('b', { class: 'num bank-payment-amount' });
    this.paymentWhen = el('span', { class: 'bank-payment-when' });
    this.paymentOk = el('span', { class: 'bank-payment-ok' }, [pic('check'), el('span', { text: 'covered' })]);
    this.payment = el('div', { class: 'bank-payment', attrs: { 'data-testid': 'bank-next-payment' } }, [
      pic('calendar'),
      el('span', { class: 'stack' }, [this.paymentAmount, ' ', el('small', { class: 'cap', text: 'next payment' })]),
      this.paymentWhen,
      this.paymentOk,
      this.paymentWarn.root,
    ]);
    const owe = el('div', { class: 'bank-card bank-owe', attrs: { 'data-testid': 'bank-owe' } }, [
      el('p', { class: 'bank-owe-head' }, [el('span', { text: 'You owe' }), ' ', this.oweTotal]),
      this.oweBar,
      el('div', { class: 'facts bank-owe-facts', attrs: { 'data-testid': 'bank-owe-parts' } }, [
        el('span', { class: 'fact', attrs: { title: 'In loans' } }, [pic('bank'), el('span', { class: 'stack' }, [this.oweLoans, ' ', el('small', { class: 'cap', text: 'in loans' })])]),
        el('span', { class: 'fact', attrs: { title: 'Emergency cash used' } }, [ringPic(), el('span', { class: 'stack' }, [this.oweCredit, ' ', el('small', { class: 'cap', text: 'emergency cash' })])]),
      ]),
      this.payment,
    ]);

    // 3. The two big buttons.
    this.borrowUpTo = el('small');
    this.paybackOwed = el('small');
    this.borrowToggle = picButton(pic('cash', 'pic-big'), [el('span', { text: 'Borrow' }), this.borrowUpTo], 'bank-big bank-toggle', () => this.togglePane('borrow'), {
      'aria-expanded': 'false',
      'aria-controls': `${id}-borrow`,
      'data-testid': 'bank-borrow-toggle',
    });
    this.paybackToggle = picButton(pic('refund', 'pic-big'), [el('span', { text: 'Pay back' }), this.paybackOwed], 'bank-big bank-toggle', () => this.togglePane('payback'), {
      'aria-expanded': 'false',
      'aria-controls': `${id}-payback`,
      'data-testid': 'bank-payback-toggle',
    });
    this.actions = el('div', { class: 'bank-actions' }, [this.borrowToggle, this.paybackToggle]);

    // Borrow: a loan. How much (the big figure, the slider, the chips, or typed), for how long, and what it does.
    this.bigAmount = el('span', { class: 'num bank-big-amount', attrs: { 'data-testid': 'bank-term-big', 'aria-hidden': 'true' } });
    this.slider = el('input', {
      class: 'bank-slider',
      attrs: { type: 'range', min: String(TERM_LOAN_MIN), step: String(LOAN_ROUNDING), 'aria-label': 'Loan size', 'data-testid': 'bank-term-slider' },
      on: { input: () => this.slide(), change: () => this.announce(this.termOutcome.value) },
    });
    const chips = el('div', { class: 'bank-chips', attrs: { role: 'group', 'aria-label': 'How much to borrow' } });
    for (let i = 0; i < 3; i++) {
      const b = button('', 'bank-chip', () => this.pickChip(i), { 'aria-pressed': 'false', 'data-testid': `bank-chip-${i}` });
      b.hidden = true;
      this.chipButtons.push(b);
      chips.append(b);
    }
    this.otherChip = picButton(pencilPic(), [el('small', { class: 'cap', text: 'Other', attrs: { 'aria-hidden': 'true' } }), hiddenText('Other amount')], 'icon-btn bank-chip-other', () => this.pickOther(), { 'aria-pressed': 'false', title: 'Other amount', 'data-testid': 'bank-chip-other' });
    this.termInput = amountInput('Amount to borrow', 'bank-term-amount');
    this.upTo = hiddenText();
    this.otherRow = el('div', { class: 'bank-other', attrs: { hidden: '' } }, [moneyField(this.termInput), this.upTo]);
    const years = el('div', { class: 'bank-years', attrs: { role: 'radiogroup', 'aria-label': 'Pay back over' } }, [pic('calendar'), el('small', { class: 'cap', text: 'Pay back over', attrs: { 'aria-hidden': 'true' } })]);
    for (const y of TERM_LOAN_YEARS) {
      const b = el('button', {
        class: 'btn bank-year',
        text: `${y} years`,
        attrs: { type: 'button', role: 'radio', 'aria-checked': String(y === this.termYears), 'data-years': String(y), tabindex: y === this.termYears ? '0' : '-1' },
        on: { click: () => this.pickYears(y) },
      });
      this.yearButtons.set(y, b);
      years.append(b);
    }
    years.addEventListener('keydown', (e) => {
      const list = [...TERM_LOAN_YEARS];
      const at = list.indexOf(this.termYears);
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (step === 0) return;
      e.preventDefault();
      const next = list[(at + step + list.length) % list.length];
      if (next !== undefined) {
        this.pickYears(next);
        this.yearButtons.get(next)?.focus();
      }
    });
    this.termRate = el('b', { class: 'num' });
    this.termRateRows = el('dl', { class: 'bank-rate-rows' });
    this.termDetails = el('div', { class: 'bank-detail-lines', attrs: { 'data-testid': 'bank-term-details' } });
    this.borrowButton = button('Borrow', 'sheet-primary bank-borrow-go', () => this.borrow(), { 'data-testid': 'bank-borrow' });
    this.termError = error();
    this.builder = el('div', { class: 'bank-builder' }, [
      el('div', { class: 'bank-amount-row' }, [this.bigAmount, this.otherRow, this.otherChip]),
      this.slider,
      chips,
      years,
      this.termOutcome.root,
      this.termRepriced.root,
      this.borrowButton,
      details('bank-rate-details', 'bank-rate-details', [pic('coin'), this.termRate, el('span', { text: 'interest a year' }), hiddenText(': how the rate is set')], [this.termRateRows, this.termDetails]),
    ]);
    this.loanSide = el('div', { class: 'bank-side', attrs: { 'data-testid': 'bank-term' } }, [this.borrowWhy.root, this.builder, this.termError]);

    // Borrow: emergency cash (the credit line).
    this.creditMeter = el('div', { class: 'bank-credit-meter' });
    this.creditSummary = el('p', { class: 'visually-hidden', attrs: { 'data-testid': 'bank-credit-summary' } });
    this.creditRate = el('p', { class: 'bank-note', attrs: { 'data-testid': 'bank-credit-rate' } });
    this.drawInput = amountInput('Amount to take', 'bank-draw-amount');
    this.drawButton = button('Take', 'sheet-primary bank-go', () => this.draw(), { 'data-testid': 'bank-draw' });
    const drawPresets = presetRow('Amounts to take');
    for (let i = 0; i < DRAW_PRESETS.length + 2; i++) {
      const b = button('', 'bank-preset', () => this.pickPreset(this.drawInput, this.drawPresets[i]));
      this.drawPresetButtons.push(b);
      drawPresets.append(b);
    }
    this.drawError = error();
    this.drawForm = el('div', { class: 'bank-form' }, [drawPresets, moneyField(this.drawInput), this.drawOutcome.root, this.drawButton, this.drawError]);
    this.creditRateShort = el('b', { class: 'num' });
    this.creditRateRows = el('dl', { class: 'bank-rate-rows' });
    this.creditLimitNote = el('p', { class: 'bank-note' });
    const creditRate = details(
      'bank-line-rate',
      'bank-credit-rate-details',
      [pic('coin'), this.creditRateShort, el('span', { text: 'interest a year' }), hiddenText(': how the rate is set')],
      [this.creditRate, this.creditRateRows, this.creditLimitNote],
    );
    this.creditSide = el('div', { class: 'bank-side', attrs: { 'data-testid': 'bank-credit', hidden: '' } }, [this.creditMeter, this.creditSummary, this.creditWhy.root, this.drawForm, creditRate]);

    this.loanTab = picButton(pic('bank'), ['Loan'], 'bank-tab', () => this.pickSource('loan'), { 'aria-pressed': 'true', 'data-testid': 'bank-loan-tab' });
    this.creditTab = picButton(ringPic(), ['Emergency cash'], 'bank-tab', () => this.pickSource('credit'), { 'aria-pressed': 'false', 'data-testid': 'bank-credit-toggle' });
    this.borrowPane = el('section', { class: 'bank-pane bank-borrow-pane', attrs: { id: `${id}-borrow`, 'aria-label': 'Borrow', 'data-testid': 'bank-borrow-pane', hidden: '' } }, [
      el('div', { class: 'bank-tabs', attrs: { role: 'group', 'aria-label': 'Where from' } }, [this.loanTab, this.creditTab]),
      this.loanSide,
      this.creditSide,
    ]);

    // Pay back: the emergency cash used, then each loan.
    this.repayUsing = hiddenText();
    const repayBalance = el('b', { class: 'num bank-loan-balance', attrs: { 'aria-hidden': 'true' } });
    this.repayHead = el('p', { class: 'bank-loan-head', attrs: { 'data-testid': 'bank-repay-head' } }, [ringPic('bank-loan-pic'), el('strong', { text: 'Emergency cash', attrs: { 'aria-hidden': 'true' } }), repayBalance, this.repayUsing]);
    this.repayInput = amountInput('Amount to repay', 'bank-repay-amount');
    this.repayButton = button('Pay back', 'sheet-primary bank-go', () => this.repay(), { 'data-testid': 'bank-repay' });
    const repayPresets = presetRow('Pay back presets');
    for (let i = 0; i < 2; i++) {
      const b = button('', 'bank-preset', () => this.pickPreset(this.repayInput, this.repayPresets[i]));
      this.repayPresetButtons.push(b);
      repayPresets.append(b);
    }
    this.repayWhy = el('p', { class: 'bank-note', attrs: { hidden: '' } });
    this.repayError = error();
    this.repayForm = el('div', { class: 'bank-loan bank-form bank-repay', attrs: { 'data-testid': 'bank-repay-form' } }, [
      this.repayHead,
      repayPresets,
      moneyField(this.repayInput),
      this.repayOutcome.root,
      this.repayButton,
      this.repayWhy,
      this.repayError,
    ]);
    this.loanList = el('ul', { class: 'bank-loans', attrs: { 'data-testid': 'bank-loan-list' } });
    this.loansEmpty = el('p', { class: 'bank-empty' }, [pic('check'), hiddenText('No loans to pay back.'), el('span', { text: 'Nothing owed', attrs: { 'aria-hidden': 'true' } })]);
    this.paybackPane = el('section', { class: 'bank-pane bank-payback', attrs: { id: `${id}-payback`, 'aria-label': 'Pay back', 'data-testid': 'bank-payback', hidden: '' } }, [this.loansEmpty, this.repayForm, this.loanList]);

    // 4. One tap away: the two checks with what the bank counts, what happens if I slip, and the bank's messages.
    this.checksSentence = el('p', { class: 'bank-note' });
    const checks = details('bank-checks-more', 'bank-checks', [pic('ruler'), el('span', { text: 'Checks' })], [
      el('div', { class: 'bank-checks', attrs: { role: 'group', 'aria-label': 'The two checks' } }, [
        this.checksSentence,
        this.debtRow.root,
        this.coverageRow.root,
        details('bank-count', 'bank-figures', [el('span', { text: 'What the bank counts' })], [this.figures.root]),
      ]),
    ]);
    this.ladder = el('ol', { class: 'bank-ladder', attrs: { 'data-testid': 'bank-ladder' } });
    const missed = new TapFlag('bank-missed-rule');
    missed.set({ pic: 'calendar', text: 'Missed payment: late fee, no borrowing', tone: 'warn', detail: MISSED_PAYMENT_RULE });
    this.slip = details('bank-slip', 'bank-slip', [pic('warn'), el('span', { text: 'If I slip' })], [this.ladder, el('div', { class: 'bank-slip-rules' }, [missed.root, this.stepBack.root])]);
    this.messagesCount = el('b', { class: 'num' });
    this.messagesLabel = hiddenText();
    this.noticeList = el('ol', { class: 'bank-notice-list', attrs: { 'data-testid': 'bank-notice-list' } });
    this.messages = details('bank-messages', 'bank-messages', [letterPic(), el('span', { text: 'Letters', attrs: { 'aria-hidden': 'true' } }), this.messagesCount, this.messagesLabel], [this.noticeList]) as HTMLDetailsElement;
    setAttr(this.messagesCount, 'aria-hidden', 'true');
    this.messages.hidden = true;

    sheet.body.append(
      this.done,
      this.live,
      this.healthBox,
      this.cureBox,
      this.frozenBox,
      owe,
      this.actions,
      this.borrowPane,
      this.paybackPane,
      el('div', { class: 'bank-mores' }, [checks, this.slip, this.messages]),
    );

    for (const more of [checks, this.slip, this.messages]) revealWhenOpened(more, sheet.body);

    // Typing updates the previews at once; an Enter acts like the form's button.
    this.termInput.addEventListener('input', () => {
      this.termDirty = true;
      this.otherMode = true;
      this.hideError(this.termError);
      this.refreshTerm(this.session.state);
      this.announce(this.termOutcome.value);
    });
    this.drawInput.addEventListener('input', () => {
      this.hideError(this.drawError);
      this.refreshDraw(this.session.state);
      this.announce(this.drawOutcome.value);
    });
    this.repayInput.addEventListener('input', () => {
      this.hideError(this.repayError);
      this.refreshRepay(this.session.state);
      this.announce(this.repayOutcome.value);
    });
    const enter = (input: HTMLInputElement, run: () => void) =>
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          run();
        }
      });
    enter(this.termInput, () => this.borrowButton.click());
    enter(this.drawInput, () => this.drawButton.click());
    enter(this.repayInput, () => this.repayButton.click());
  }

  private hideError(node: HTMLElement): void {
    node.hidden = true;
  }

  private showError(node: HTMLElement, message: string, reason: string): void {
    setText(node, message);
    node.hidden = false;
    this.toasts.show(message, 'err', undefined, reason === ENTER_AMOUNT ? sterling('thinking', 'coin', 'Whole dollars only') : refusalNews(reason, 'banker'));
  }

  /** Good news: a toast, and the same in the sheet while it is open. */
  private tell(message: string, news: News): void {
    this.toasts.show(message, 'ok', undefined, news);
    this.done.replaceChildren(pic('check'), el('b', { class: 'num', text: news.text }));
    this.done.hidden = false;
    window.clearTimeout(this.doneTimer);
    this.doneTimer = window.setTimeout(() => (this.done.hidden = true), DONE_MS);
    this.announce(message);
  }

  private announce(text: string): void {
    setText(this.live, text);
  }

  private pickPreset(input: HTMLInputElement, preset: Preset | undefined): void {
    if (!preset || preset.disabled) return;
    input.value = String(preset.amount);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // -------------------------------------------------------------------------
  // The panes
  // -------------------------------------------------------------------------

  private togglePane(which: Pane): void {
    this.pane = this.pane === which ? null : which;
    // Nothing to lend, but emergency cash to take: start there.
    if (this.pane === 'borrow' && termCapacity(this.session.state) <= 0 && creditOffer(this.session.state).available > 0) this.source = 'credit';
    this.applyPane();
    // Only the body scrolls: scrollIntoView would also push the sheet's header, and its close button, out of sight.
    if (this.pane) this.body.scrollTop += this.actions.getBoundingClientRect().top - this.body.getBoundingClientRect().top - 4;
  }

  private pickSource(source: Source): void {
    this.source = source;
    this.applyPane();
  }

  private applyPane(): void {
    setHidden(this.borrowPane, this.pane !== 'borrow');
    setHidden(this.paybackPane, this.pane !== 'payback');
    setAttr(this.borrowToggle, 'aria-expanded', String(this.pane === 'borrow'));
    setAttr(this.paybackToggle, 'aria-expanded', String(this.pane === 'payback'));
    setHidden(this.loanSide, this.source !== 'loan');
    setHidden(this.creditSide, this.source !== 'credit');
    setAttr(this.loanTab, 'aria-pressed', String(this.source === 'loan'));
    setAttr(this.creditTab, 'aria-pressed', String(this.source === 'credit'));
  }

  // -------------------------------------------------------------------------
  // Borrow: a loan
  // -------------------------------------------------------------------------

  private pickChip(i: number): void {
    const chip = this.chips[i];
    if (!chip) return;
    this.termInput.value = String(chip.amount);
    this.otherMode = false;
    this.termDirty = true;
    this.hideError(this.termError);
    this.refreshTerm(this.session.state);
    this.announce(this.termOutcome.value);
  }

  private pickOther(): void {
    this.otherMode = true;
    this.termDirty = true;
    this.hideError(this.termError);
    this.refreshTerm(this.session.state);
    this.termInput.focus();
    this.termInput.select();
  }

  private slide(): void {
    this.termInput.value = this.slider.value;
    this.otherMode = false;
    this.termDirty = true;
    this.hideError(this.termError);
    this.refreshTerm(this.session.state);
  }

  private pickYears(years: TermYears): void {
    this.termYears = years;
    for (const [y, b] of this.yearButtons) {
      setAttr(b, 'aria-checked', String(y === years));
      b.tabIndex = y === years ? 0 : -1;
    }
    this.hideError(this.termError);
    this.refreshBorrow(this.session.state, bankHealth(this.session.state), true);
    this.announce(this.termOutcome.value);
  }

  /**
   * Set the builder to its starting amount for the chosen term (the largest
   * chip; TERM_LOAN_MIN when no amount is safe) whenever that, the capacity
   * or the term changes, unless the player chose an amount. `picked`: the
   * player just chose the term.
   */
  private syncTermDefault(max: number, prefill: number, picked: boolean): void {
    const key = `${max}:${prefill}:${this.termYears}`;
    if (key === this.termDefaultKey) return;
    this.termDefaultKey = key;
    if (this.termDirty || (!picked && document.activeElement === this.termInput)) return;
    this.termInput.value = String(prefill);
    this.otherMode = false;
  }

  /** A loan: why not, or the chips, the default amount and what it would do. */
  private refreshBorrow(state: GameState, health: BankHealth, picked = false): void {
    const max = termCapacity(state);
    const safeInside = max > 0 ? maxSafeTermLoan(state, this.termYears, BANK_PREFILL_HEADROOM) : 0;
    const available = creditOffer(state).available;
    setText(this.borrowUpTo, safeInside > 0 ? `up to ${formatMoney(safeInside)}` : max > 0 || available > 0 ? '' : 'not now');
    setHidden(this.borrowUpTo, this.borrowUpTo.textContent === '');
    this.borrowWhy.set(borrowBlockedFlag(max, health));
    setHidden(this.builder, max <= 0);
    if (max <= 0) {
      this.hideError(this.termError);
      return;
    }
    const prefill = defaultTermAmount(safeInside);
    this.termPrefill = prefill;
    this.chips = borrowChips(safeInside);
    this.chipButtons.forEach((b, i) => {
      const chip = this.chips[i];
      setHidden(b, !chip);
      if (!chip) return;
      setText(b, chip.label);
      setAttr(b, 'data-amount', String(chip.amount));
      setAttr(b, 'title', chip.share === 'safe' ? 'The most that keeps you comfortably inside the bank’s limits' : chip.share === 'third' ? 'About a third of that' : 'About two thirds of that');
    });
    // The slider's track: green while it stays Good, amber while both checks still pass, red beyond.
    const share = (amount: number) => `${(max > TERM_LOAN_MIN ? Math.min(1, Math.max(0, (amount - TERM_LOAN_MIN) / (max - TERM_LOAN_MIN))) * 100 : amount >= max ? 100 : 0).toFixed(1)}%`;
    this.slider.style.setProperty('--good', share(maxSafeTermLoan(state, this.termYears, BANK_WATCH_HEADROOM)));
    this.slider.style.setProperty('--safe', share(maxSafeTermLoan(state, this.termYears)));
    this.syncTermDefault(max, prefill, picked);
    this.refreshTerm(state, health);
  }

  /** The quote for the amount chosen: the big figure, the slider, chips pressed, the field, the result, the details and the button. */
  private refreshTerm(state: GameState, health: BankHealth = bankHealth(state)): void {
    const amount = parseNumberField(this.termInput.value);
    const quote = quoteTermLoan(state, amount, this.termYears);
    const { stage } = state.debt.covenant;
    this.chipButtons.forEach((b, i) => setAttr(b, 'aria-pressed', String(!this.otherMode && this.chips[i]?.amount === amount)));
    setAttr(this.otherChip, 'aria-pressed', String(this.otherMode));
    setHidden(this.otherRow, !this.otherMode);
    setHidden(this.bigAmount, this.otherMode);
    setText(this.bigAmount, formatMoney(Number.isFinite(amount) ? amount : 0));
    setAttr(this.termInput, 'max', String(quote.maxAmount));
    setAttr(this.termInput, 'aria-invalid', String(this.otherMode && !quote.ok && quote.maxAmount > 0));
    setText(this.upTo, quote.maxAmount > 0 ? `Up to ${formatMoney(quote.maxAmount)}` : '');
    setAttr(this.slider, 'max', String(quote.maxAmount));
    if (Number.isFinite(amount) && Number(this.slider.value) !== amount) this.slider.value = String(amount);
    setAttr(this.slider, 'aria-valuetext', formatMoney(Number(this.slider.value)));
    this.termOutcome.set(borrowOutcome(quote, health, stage, state.finance.cash));
    const repriced = quote.ok ? quote.repriced : [];
    const [first] = repriced;
    this.termRepriced.set(
      first ? { pic: 'coin', text: `Loan ${first.loan}: ${plainRate(first.rateBps)} → ${plainRate(first.rateBpsAfter)}`, tone: 'warn', detail: repricedLines(repriced).join(' ') } : null,
    );
    setText(this.termRate, plainRate(quote.rate.effectiveRateBps));
    setRateRows(this.termRateRows, rateRows(quote.rate, { kind: 'term', years: this.termYears }), this.termRateKey);
    setLines(this.termDetails, termDetailLines(quote, this.termPrefill), this.termDetailsKey, 'p');
    setText(this.borrowButton, quote.ok ? `Borrow ${formatMoney(quote.amount)}` : 'Borrow');
    setDisabled(this.borrowButton, !quote.ok);
  }

  // -------------------------------------------------------------------------
  // Emergency cash and Pay back
  // -------------------------------------------------------------------------

  private refreshCredit(state: GameState, health: BankHealth): void {
    const offer = creditOffer(state);
    const view = creditView(offer, health);
    // Used of what it allows, as one bar.
    const some = offer.limit > 0 || offer.balance > 0;
    setHidden(this.creditMeter, !some);
    const creditKey = `${offer.balance}/${offer.limit}`;
    if (some && creditKey !== this.creditKey) {
      this.creditKey = creditKey;
      const used = Math.min(1, offer.balance / Math.max(1, offer.limit));
      this.creditMeter.replaceChildren(
        ringPic(),
        el('div', { class: 'meter-track', attrs: { 'aria-hidden': 'true' } }, [el('i', { class: 'used', attrs: { style: `left:0;width:${(used * 100).toFixed(1)}%` } })]),
        el('b', { class: 'num', text: `${formatMoney(offer.balance)} / ${formatMoney(offer.limit)}`, attrs: { 'aria-hidden': 'true' } }),
      );
      this.creditMeter.title = view.summary;
    }
    setText(this.creditSummary, view.summary);
    setHidden(this.creditSummary, view.summary === '');
    setText(this.creditRate, view.rate);
    setText(this.creditRateShort, plainRate(offer.rate.effectiveRateBps));
    this.creditWhy.set(creditBlockedFlag(view, health, offer));
    setHidden(this.drawForm, !view.canDraw);
    this.drawPresets = drawPresets(offer.available);
    this.drawPresets.forEach((p, i) => {
      const b = this.drawPresetButtons[i];
      if (!b) return;
      setText(b, p.label);
      setDisabled(b, !view.canDraw || p.disabled);
    });
    setDisabled(this.drawInput, !view.canDraw);
    this.refreshDraw(state, offer, health);
    const lastReport = state.finance.reports.at(-1);
    setRateRows(
      this.creditRateRows,
      rateRows(offer.rate, { kind: 'line' }, { close: lastReport ? formatMonth(lastReport.year, lastReport.month) : null, next: formatDate(nextCloseDay(state.day)) }),
      this.creditRateKey,
    );
    const note = creditLimitNote(offer);
    setText(this.creditLimitNote, note);
    setHidden(this.creditLimitNote, note === '');

    // Paying it back.
    setHidden(this.repayForm, offer.balance <= 0);
    setText(this.repayUsing, view.using);
    setText(this.repayHead.querySelector('.bank-loan-balance') as HTMLElement, formatMoney(offer.balance));
    this.repayPresets = repayPresets(offer);
    this.repayPresets.forEach((p, i) => {
      const b = this.repayPresetButtons[i];
      if (!b) return;
      setText(b, p.disabled ? p.label : `${p.label} ${formatMoney(p.amount)}`);
      setDisabled(b, !view.canRepay || p.disabled);
    });
    setText(this.repayWhy, view.repayWhy);
    setHidden(this.repayWhy, view.repayWhy === '');
    setDisabled(this.repayInput, !view.canRepay);
    this.refreshRepay(state, offer, health);
  }

  /** What the amount typed to take would do (nothing shown for nothing typed). */
  private refreshDraw(state: GameState, offer: CreditOffer = creditOffer(state), health: BankHealth = bankHealth(state)): void {
    const text = this.drawInput.value.trim();
    if (text === '' || offer.available <= 0) {
      this.drawOutcome.set(null);
      setText(this.drawButton, 'Take');
      setDisabled(this.drawButton, offer.available <= 0 || text === '');
      return;
    }
    const quote = quoteDraw(state, parseNumberField(text));
    this.drawOutcome.set(drawOutcome(quote, health, state.debt.covenant.stage, offer.available, state.finance.cash));
    setText(this.drawButton, quote.ok ? `Take ${formatMoney(quote.amount)}` : 'Take');
    setDisabled(this.drawButton, !quote.ok);
  }

  /** What the amount typed to pay back would do (nothing shown for nothing typed). */
  private refreshRepay(state: GameState, offer: CreditOffer = creditOffer(state), health: BankHealth = bankHealth(state)): void {
    const text = this.repayInput.value.trim();
    if (text === '' || offer.balance <= 0) {
      this.repayOutcome.set(null);
      setText(this.repayButton, 'Pay back');
      setDisabled(this.repayButton, true);
      return;
    }
    const quote = quoteRepay(state, parseNumberField(text));
    this.repayOutcome.set(repayOutcome(quote, health, state.debt.covenant.stage, offer, state.finance.cash));
    setText(this.repayButton, quote.ok ? `Pay back ${formatMoney(quote.amount)}` : 'Pay back');
    setDisabled(this.repayButton, !quote.ok);
  }

  private refreshLoans(state: GameState, health: BankHealth): void {
    const loans = state.debt.loans;
    setHidden(this.loansEmpty, loans.length > 0 || state.debt.credit.balance > 0);
    setHidden(this.loanList, loans.length === 0);
    const open = new Set(loans.map((l) => l.id));
    for (const [id, dom] of this.loans) {
      if (!open.has(id)) {
        dom.root.remove();
        this.loans.delete(id);
      }
    }
    loans.forEach((loan, i) => {
      let dom = this.loans.get(loan.id);
      if (!dom) {
        dom = this.buildLoan(loan.id);
        this.loans.set(loan.id, dom);
      }
      // Keep list order (ascending id) without moving rows that are already in place.
      if (this.loanList.children[i] !== dom.root) this.loanList.insertBefore(dom.root, this.loanList.children[i] ?? null);
      const view = loanRow(loan, state.day, health.penaltyBps, finalPayment(state, loan));
      setText(dom.line, view.line);
      setText(dom.balance, view.balance);
      setText(dom.note, view.note);
      const paid = `${(Math.min(1, Math.max(0, 1 - loan.balance / loan.principal)) * 100).toFixed(1)}%`;
      if (dom.paid.style.width !== paid) dom.paid.style.width = paid;
      const facts: Fact[] = [
        { pic: 'calendar', value: `${formatMoney(loan.payment)}/mo`, cap: 'monthly payment', label: 'to pay each month' },
        { pic: 'clock', value: `${loan.monthsLeft}`, cap: 'months left', label: 'months left' },
        { pic: 'coin', value: plainRate(loan.rateBps + health.penaltyBps), cap: 'interest a year', label: 'interest a year' },
      ];
      const factsKey = JSON.stringify(facts);
      if (factsKey !== dom.factsKey) {
        dom.factsKey = factsKey;
        dom.facts.replaceChildren(...facts.map(factEl));
      }
      // A form opened on the old balance follows a new one unless the player typed.
      if (!dom.form.hidden && !dom.typed && dom.filledFor !== loan.balance) {
        dom.input.value = String(loan.balance);
        dom.filledFor = loan.balance;
      }
      this.refreshPrepay(state, dom, loan.id, health);
    });
  }

  private buildLoan(id: LoanId): LoanDom {
    const line = hiddenText('', { 'data-testid': `bank-loan-${id}` });
    const balance = el('b', { class: 'num bank-loan-balance', attrs: { 'aria-hidden': 'true', 'data-testid': `bank-loan-${id}-balance` } });
    const paid = el('i', { class: 'paid' });
    const facts = el('div', { class: 'facts', attrs: { 'aria-hidden': 'true' } });
    const note = el('p', { class: 'bank-loan-note' });
    const input = el('input', {
      class: 'field num bank-amount',
      attrs: { type: 'number', inputmode: 'numeric', min: '1', step: '1', placeholder: 'Amount', 'aria-label': `Amount to pay off loan ${id}`, 'data-testid': `bank-prepay-amount-${id}` },
    });
    const outcome = new OutcomeCard(`bank-prepay-preview-${id}`);
    const confirm = el('button', { class: 'btn sheet-primary bank-go', text: 'Pay', attrs: { type: 'button', 'data-testid': `bank-prepay-${id}` } });
    const error = el('p', { class: 'sheet-error', attrs: { role: 'alert', hidden: '' } });
    const form = el('div', { class: 'bank-form bank-prepay', attrs: { hidden: '' } }, [
      el('span', { class: 'money-field bank-money' }, [el('span', { text: '$', attrs: { 'aria-hidden': 'true' } }), input]),
      outcome.root,
      confirm,
      error,
      note,
    ]);
    const toggle = el('button', {
      class: 'btn bank-toggle bank-prepay-open',
      text: 'Pay early',
      attrs: { type: 'button', 'aria-expanded': 'false', 'data-testid': `bank-prepay-open-${id}` },
    });
    const dom: LoanDom = {
      root: el('li', { class: 'bank-loan', attrs: { 'data-loan': String(id) } }),
      line,
      balance,
      paid,
      facts,
      factsKey: '',
      note,
      toggle,
      form,
      input,
      outcome,
      confirm,
      error,
      filledFor: -1,
      typed: false,
    };
    toggle.addEventListener('click', () => {
      const opening = form.hidden;
      form.hidden = !opening;
      setAttr(toggle, 'aria-expanded', String(opening));
      if (opening) {
        const loan = this.session.state.debt.loans.find((l) => l.id === id);
        if (loan && (!dom.typed || input.value.trim() === '')) {
          input.value = String(loan.balance);
          dom.filledFor = loan.balance;
          dom.typed = false;
        }
        this.refreshPrepay(this.session.state, dom, id, bankHealth(this.session.state));
        this.announce(dom.outcome.value);
      }
    });
    input.addEventListener('input', () => {
      error.hidden = true;
      dom.typed = true;
      this.refreshPrepay(this.session.state, dom, id, bankHealth(this.session.state));
      this.announce(dom.outcome.value);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        confirm.click();
      }
    });
    confirm.addEventListener('click', () => this.prepay(id, dom));
    dom.root.append(
      el('p', { class: 'bank-loan-head' }, [pic('bank', 'bank-loan-pic'), el('strong', { text: `Loan ${id}`, attrs: { 'aria-hidden': 'true' } }), balance, line]),
      el('div', { class: 'meter-track bank-loan-track', attrs: { 'aria-hidden': 'true', title: 'Paid back so far' } }, [paid]),
      facts,
      toggle,
      form,
    );
    return dom;
  }

  /** What paying the typed amount early would do (nothing while the form is closed or empty). */
  private refreshPrepay(state: GameState, dom: LoanDom, id: LoanId, health: BankHealth): void {
    const text = dom.input.value.trim();
    const loan = state.debt.loans.find((l) => l.id === id);
    if (dom.form.hidden || text === '' || !loan) {
      dom.outcome.set(null);
      setText(dom.confirm, 'Pay');
      setDisabled(dom.confirm, true);
      return;
    }
    const quote = quotePrepay(state, id, parseNumberField(text));
    const { cash } = state.finance;
    const { stage } = state.debt.covenant;
    const view = prepayPreview(quote, stage, health.metrics, loan.balance, cash);
    dom.outcome.set(prepayOutcome(quote, health, stage, loan, cash));
    setText(dom.confirm, view.label);
    setDisabled(dom.confirm, !view.ok);
  }

  // -------------------------------------------------------------------------
  // Refresh
  // -------------------------------------------------------------------------

  /** Refresh every figure when the day, a command or the game changed (or `force`). */
  refresh(force: boolean): void {
    const state = this.session.state;
    const { seen } = this;
    if (!force && seen.state === state && seen.day === state.day && seen.revision === this.session.revision) return;
    this.seen = { state, day: state.day, revision: this.session.revision };
    const health = bankHealth(state);
    const stage = state.debt.covenant.stage;
    const { compliantCloses } = state.debt.covenant;

    this.refreshHealth(health);

    // The verified cure, or how it steps back while passing today. Once the loans are called only repaying
    // everything ends the call (debt.repayAllCure), even while both checks pass.
    const cure = health.metrics.compliant ? (health.called ? repayAllCure(state) : null) : cureFor(state);
    this.cure = cureAction(cure, state);
    const way = cureFlag(cure, health.called, recoveringLine(stage, compliantCloses, health.metrics.compliant, totalDebt(state), health.called), compliantCloses);
    this.cureFlag.set(way);
    setHidden(this.cureBox, way === null);
    setHidden(this.cureButton, this.cure === null);
    setHidden(this.cureCash, this.cure === null || cure === null);
    if (this.cure && cure) {
      setText(this.cureButton, this.cure.label);
      this.cureCash.replaceChildren(cashChangeEl(state.finance.cash, cure.cashAfter));
    }

    this.refreshOwed(state);
    this.refreshFrozen(state);

    // One tap away: the two checks and what the bank counts.
    const lastReport = state.finance.reports.at(-1);
    const estimate = estimateNextDebtService(state);
    setText(this.checksSentence, healthSentence(health));
    this.debtRow.set(debtCheck(health.metrics));
    this.coverageRow.set(coverageCheck(health.metrics));
    this.figures.set(
      bankFigures(health.metrics, {
        credit: state.debt.credit.balance,
        term: totalDebt(state) - state.debt.credit.balance,
        estimate,
        cashAtClose: estimateCashAtClose(state),
        day: state.day,
        last: lastReport?.debt ? { close: formatMonth(lastReport.year, lastReport.month), debt: lastReport.debt } : null,
      }),
    );

    this.refreshBorrow(state, health);
    this.refreshCredit(state, health);
    this.refreshLoans(state, health);
    this.applyPane();
    this.refreshSlip(health, stage, compliantCloses);
    this.refreshMessages(state);
  }

  private refreshHealth(health: BankHealth): void {
    const hv = healthView(health);
    setAttr(this.healthBox, 'data-level', hv.level);
    setTone(this.healthBox, hv.tone);
    const mood = health.called ? 'alarmed' : HEALTH_MOOD[health.level];
    if (mood !== this.faceKey) {
      this.faceKey = mood;
      this.face.replaceChildren(faceEl('banker', mood));
    }
    this.gauge.set(healthPoint(health));
    if (hv.icon !== this.healthIconKey) {
      this.healthIconKey = hv.icon;
      this.healthIcon.innerHTML = `<svg viewBox="0 0 56 56" width="56" height="56">${HEALTH_SVG[hv.icon]}</svg>`;
    }
    setText(this.healthWord, hv.word);
    this.healthWord.classList.toggle('is-long', hv.word.length > 9);
    this.say.set({ pic: 'bank', text: healthSay(health), tone: 'plain', detail: hv.sentence });
  }

  /** What is owed as one bar, and whether the cash covers the next payment. */
  private refreshOwed(state: GameState): void {
    const owe = oweView(state);
    setText(this.oweTotal, formatMoney(owe.total));
    setText(this.oweLoans, formatMoney(owe.loans));
    setText(this.oweCredit, formatMoney(owe.credit));
    setHidden(this.oweLoans.parentElement as HTMLElement, owe.loans <= 0);
    setHidden(this.oweCredit.parentElement as HTMLElement, owe.credit <= 0);
    setText(this.paybackOwed, owe.total > 0 ? formatMoney(owe.total) : 'nothing owed');
    const key = JSON.stringify(owe);
    if (key !== this.oweKey) {
      this.oweKey = key;
      setAttr(this.oweBar, 'aria-label', owe.label);
      this.oweBar.replaceChildren(...owe.parts.map((p) => el('i', { class: `is-${p.kind}`, attrs: { style: `flex:${p.share.toFixed(4)}`, title: p.label } })));
    }
    const next = nextPaymentView(estimateNextDebtService(state), estimateCashAtClose(state), state.day);
    setHidden(this.payment, next === null);
    if (!next) return;
    setText(this.paymentAmount, next.amount);
    setText(this.paymentWhen, next.when);
    this.payment.title = next.label;
    setHidden(this.paymentOk, !next.covered);
    this.paymentWarn.set(next.covered ? null : { pic: 'warn', text: next.short, tone: 'warn', detail: next.label });
  }

  /** No more borrowing: the sweep and the countdown; or the called loans and what falls due when. */
  private refreshFrozen(state: GameState): void {
    const lastReport = state.finance.reports.at(-1);
    const info: FrozenInfo = {
      lastSweep: lastReport?.debt?.sweep ? { amount: lastReport.debt.sweep, close: formatMonth(lastReport.year, lastReport.month) } : null,
      nextSweep: estimateSweep(state),
      closesUntilCall: closesUntilAcceleration(state),
      called: state.debt.acceleration !== null ? acceleratedSchedule(state) : null,
      day: state.day,
      owed: totalDebt(state),
      frozen: state.debt.covenant.stage === 'frozen',
    };
    const view = frozenView(info);
    setHidden(this.frozenBox, view === null);
    const key = JSON.stringify(view);
    if (!view || key === this.frozenKey) return;
    this.frozenKey = key;
    setTone(this.frozenBox, view.tone);
    const flags = frozenFlags(view, info);
    for (const [line, tap] of Object.entries(this.frozenLines) as [keyof typeof this.frozenLines, TapFlag][]) tap.set(flags[line] ?? null);
    const last = view.items.find((i) => i.key === 'last')?.text ?? '';
    setText(this.frozenLast, last);
    setHidden(this.frozenLast, last === '');
    setHidden(this.frozenDue, view.due.length === 0);
    this.frozenDue.replaceChildren(
      ...(info.called ?? []).slice(0, view.due.length).map((amount, i) => {
        const { month, day } = dateOf(closeDayAfter(info.day, i + 1));
        return el('li', { attrs: { title: view.due[i] ?? '' } }, [pic('calendar'), el('span', { text: `${MONTH_ABBR[month - 1] ?? ''} ${day}` }), el('b', { class: 'num', text: formatMoney(amount) })]);
      }),
    );
  }

  /** The steps down, the player's marked. */
  private refreshSlip(health: BankHealth, stage: CovenantStage, compliantCloses: number): void {
    for (const s of slipLadder(health)) {
      const { pic: picture, short } = slipGlance(s.key);
      let step = this.ladderSteps.get(s.key);
      if (!step) {
        const tap = new TapFlag(`bank-step-${s.key}`);
        step = { flag: tap, root: el('li', { class: 'bank-step', attrs: { 'data-step': s.key } }, [tap.root, el('span', { class: 'bank-here', attrs: { hidden: '' } }, ['Now', hiddenText(': you are here')])]) };
        this.ladderSteps.set(s.key, step);
        this.ladder.append(step.root);
        tap.set({ pic: picture, text: s.name, tone: 'plain', detail: `${s.text}` });
        tap.root.querySelector('.tap-words')?.append(' ', el('small', { text: short }));
      }
      step.root.classList.toggle('is-current', s.current);
      setHidden(step.root.lastElementChild as HTMLElement, !s.current);
      if (s.current) step.root.setAttribute('aria-current', 'step');
      else step.root.removeAttribute('aria-current');
    }
    this.stepBack.set({ pic: 'check', text: `${plural(COVENANT_CURE_CLOSES, 'good month')}: step back`, tone: 'good', detail: stepBackLine(stage, compliantCloses) });
  }

  private refreshMessages(state: GameState): void {
    const notices = bankNotices(state.notices);
    const key = notices.map((n) => n.id).join(',');
    if (key === this.noticesKey) return;
    this.noticesKey = key;
    setText(this.messagesCount, formatNumber(notices.length));
    setText(this.messagesLabel, messagesLabel(notices.length));
    this.noticeList.replaceChildren(
      ...notices.map((n) => el('li', { class: `bank-notice bank-notice-${n.tone}` }, [el('time', { class: 'bank-notice-date', text: n.date }), el('span', { text: n.text })])),
    );
    this.messages.hidden = notices.length === 0;
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  private runCure(): void {
    const action = this.cure;
    if (!action) return;
    const before = this.session.state.finance.cash;
    for (const cmd of action.commands) {
      const result = this.session.dispatch(cmd);
      if (!result.ok) {
        this.toasts.show(`Nothing paid back: ${result.reason}`, 'err', undefined, refusalNews(result.reason, 'banker'));
        this.refresh(true);
        return;
      }
    }
    this.paid(action.done, before - this.session.state.finance.cash);
  }

  /** News of a payment made. */
  private paid(message: string, cost: number): void {
    this.tell(message, sterling('delighted', 'check', `Paid back ${formatMoney(cost)}`));
    this.refresh(true);
  }

  private borrow(): void {
    const amount = parseAmount(this.termInput.value);
    if (amount === null) {
      this.showError(this.termError, ENTER_AMOUNT, ENTER_AMOUNT);
      return;
    }
    const years = this.termYears;
    const result = this.session.dispatch({ type: 'takeTermLoan', amount, termYears: years });
    if (!result.ok) {
      this.showError(this.termError, `No loan taken: ${result.reason}`, result.reason);
      return;
    }
    this.hideError(this.termError);
    const loan = this.session.state.debt.loans.at(-1);
    const terms = loan ? ` at ${plainRate(loan.rateBps)}: ${formatMoney(loan.payment)} a month` : '';
    this.tell(`Borrowed ${formatMoney(amount)} over ${years} years${terms}`, sterling('delighted', 'cash', `+${formatMoney(amount)}`));
    this.termDirty = false;
    this.otherMode = false;
    this.termDefaultKey = '';
    this.refresh(true);
  }

  private draw(): void {
    const amount = parseAmount(this.drawInput.value);
    if (amount === null) {
      this.showError(this.drawError, ENTER_AMOUNT, ENTER_AMOUNT);
      return;
    }
    const result = this.session.dispatch({ type: 'drawCredit', amount });
    if (!result.ok) {
      this.showError(this.drawError, `Nothing taken: ${result.reason}`, result.reason);
      return;
    }
    this.hideError(this.drawError);
    this.drawInput.value = '';
    this.tell(`Took ${formatMoney(amount)} of emergency cash`, sterling('friendly', 'cash', `+${formatMoney(amount)}`));
    this.refresh(true);
  }

  private repay(): void {
    const amount = parseAmount(this.repayInput.value);
    if (amount === null) {
      this.showError(this.repayError, ENTER_AMOUNT, ENTER_AMOUNT);
      return;
    }
    const result = this.session.dispatch({ type: 'repayCredit', amount });
    if (!result.ok) {
      this.showError(this.repayError, `Nothing paid back: ${result.reason}`, result.reason);
      return;
    }
    this.hideError(this.repayError);
    this.repayInput.value = '';
    this.paid(`Paid back ${formatMoney(amount)} of emergency cash`, amount);
  }

  private prepay(id: LoanId, dom: LoanDom): void {
    const amount = parseAmount(dom.input.value);
    if (amount === null) {
      this.showError(dom.error, ENTER_AMOUNT, ENTER_AMOUNT);
      return;
    }
    const quote = quotePrepay(this.session.state, id, amount);
    const result = this.session.dispatch({ type: 'prepayLoan', loan: id, amount });
    if (!result.ok) {
      this.showError(dom.error, `Nothing paid: ${result.reason}`, result.reason);
      return;
    }
    dom.error.hidden = true;
    dom.input.value = '';
    dom.typed = false;
    dom.filledFor = -1;
    dom.form.hidden = true;
    setAttr(dom.toggle, 'aria-expanded', 'false');
    if (quote.paysOff) {
      this.tell(`Loan ${id} paid off for ${formatMoney(result.cost)}`, sterling('delighted', 'check', `Loan ${id} paid off`));
      this.refresh(true);
    } else {
      this.paid(`Paid ${formatMoney(amount)} off loan ${id} (${formatMoney(result.cost)} with interest)`, result.cost);
    }
  }
}
