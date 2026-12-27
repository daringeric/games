// Financing (debt.ts): the state helpers, underwriting and covenant metrics,
// pricing, amortization, offers and quotes, the four commands and the daily
// step. The month close (closeDebtMonth / reviewDebt through
// finance.closeMonth) is covered in finance.test.ts; long random sessions in
// debtSession.test.ts.

import { describe, expect, it } from 'vitest';
import {
  ACCELERATION_CLOSES,
  ACCELERATION_WARNING_CLOSES,
  ARR_SPIKE_CAP,
  FROZEN_ACCELERATION_CLOSES,
  FROZEN_SWEEP_RESERVE,
  FROZEN_SWEEP_SHARE,
  FUNDING_CUSHION_MONTHS,
  ARR_TRAILING_MONTHS,
  BASE_RATE_BPS,
  COVENANT_CURE_CLOSES,
  COVENANT_MAX_LEVERAGE,
  COVENANT_MIN_COVERAGE,
  CPP_AMBER_MULTIPLIER,
  CPP_SPREAD_BPS,
  CPP_TARGET,
  CREDIT_LIMIT_ARR_MULTIPLE,
  CREDIT_LINE_EXTRA_BPS,
  LEVERAGE_SPREAD_BANDS,
  LEVERAGE_SPREAD_MAX_BPS,
  LOAN_ROUNDING,
  PAYMENT_REMINDER_DAYS,
  PENALTY_STEP_UP_BPS,
  TERM_CAPACITY_ARR_MULTIPLE,
  TERM_EXTRA_BPS,
  TERM_LOAN_MIN,
  TERM_LOAN_YEARS,
  UNDERWRITING_MIN_MARGIN,
} from './balance';
import { dateOf, dayOf, DAYS_PER_YEAR, MONTH_ABBR, MONTH_LENGTHS } from './calendar';
import {
  acceleratedSchedule,
  amortize,
  annualDebtService,
  calledLinePrincipal,
  closeDebtMonth,
  cureOptions,
  estimateSweep,
  fundingHint,
  closesUntilAcceleration,
  annualOperatingCashFlow,
  covenantMetrics,
  creditAvailable,
  creditLimit,
  creditOffer,
  drawCredit,
  endDebtDay,
  estimateNextDebtService,
  formatMultiple,
  formatRateBps,
  frozenReason,
  levelPayment,
  maxSafeTermLoan,
  covenantsWithin,
  leverageSpreadBps,
  newDebt,
  penaltyBps,
  prepayLoan,
  priceRate,
  pricingCpp,
  quoteDraw,
  quotePrepay,
  quoteTermLoan,
  rateOf,
  repayCredit,
  stubDays,
  takeTermLoan,
  termCapacity,
  totalDebt,
  trailingArr,
  LEVERAGE_LIMIT_WORDS,
  perDollarWords,
} from './debt';
import { closeMonth, estimateCashAtClose, formatMoney, postEntry } from './finance';
import { cppBand, operatingCashFlow, REPAIR_TRAILING_MONTHS } from './metrics';
import { getService } from './network';
import { fixedCostsPerMonth, fixedOverheadLines } from './overhead';
import { Rng } from './rng';
import { addLivePlant, closedMonth, makeLoan, makeTestState, makeTradingState } from './testing/fixtures';
import type { CommandResult, CovenantStage, GameState, MonthlyReport, TermLoan, TermYears } from './types';

/** A closed month with only revenue on the books (enough for the trailing figures). */
function report(month: number, revenue: number): MonthlyReport {
  return { year: 2027, month, totals: revenue > 0 ? { revenue } : {}, net: revenue, cashEnd: 0, passings: 0 };
}

function withRevenue(...revenues: number[]): GameState {
  const state = makeTestState();
  state.finance.reports = revenues.map((r, i) => report(i + 1, r));
  return state;
}

describe('newDebt', () => {
  it('starts with nothing borrowed, compliant, the line priced at base plus its product adjustment', () => {
    expect(newDebt()).toEqual({
      credit: {
        balance: 0,
        rate: { baseBps: BASE_RATE_BPS, leverageBps: 0, cppBps: 0, productBps: CREDIT_LINE_EXTRA_BPS },
        balanceDollarDays: 0,
      },
      loans: [],
      nextLoanId: 1,
      covenant: { stage: 'compliant', compliantCloses: 0 },
      frozenCloses: 0,
      acceleration: null,
    });
    // Fresh objects every time: a game must never share debt state with another.
    expect(newDebt()).not.toBe(newDebt());
    expect(newDebt().loans).not.toBe(newDebt().loans);
  });

  it('is what a new game starts with', () => {
    expect(makeTestState().debt).toEqual(newDebt());
  });
});

describe('totalDebt, rateOf, penaltyBps', () => {
  it('adds the line and every loan', () => {
    const state = makeTestState();
    expect(totalDebt(state)).toBe(0);
    state.debt.credit.balance = 1_500;
    state.debt.loans.push(
      { id: 1, principal: 40_000, balance: 30_000, rateBps: 700, termMonths: 60, payment: 800, monthsLeft: 40, originatedDay: 0 },
      { id: 2, principal: 20_000, balance: 20_000, rateBps: 750, termMonths: 84, payment: 300, monthsLeft: 84, originatedDay: 0 },
    );
    expect(totalDebt(state)).toBe(1_500 + 30_000 + 20_000);
  });

  it('sums rate parts without the penalty, which follows the stage', () => {
    expect(rateOf({ baseBps: 500, leverageBps: 150, cppBps: 100, productBps: 50 })).toBe(800);
    expect(penaltyBps('compliant')).toBe(0);
    expect(penaltyBps('warning')).toBe(0);
    expect(penaltyBps('penalty')).toBe(PENALTY_STEP_UP_BPS);
    expect(penaltyBps('frozen')).toBe(PENALTY_STEP_UP_BPS);
  });
});

describe('trailingArr and the credit limit', () => {
  it('is zero before the first close and with no revenue', () => {
    expect(trailingArr(makeTestState())).toBe(0);
    expect(trailingArr(withRevenue(0, 0))).toBe(0);
    expect(creditLimit(makeTestState())).toBe(0);
    expect(creditAvailable(makeTestState())).toBe(0);
  });

  it('annualizes the trailing closed months, however many there are so far, smoothed against the weakest of them', () => {
    expect(trailingArr(withRevenue(1_000))).toBe(12_000);
    const revenues = [1_000, 2_000, 3_000, 4_000, 5_000, 6_000, 7_000];
    for (let n = 1; n <= revenues.length; n++) {
      const months = revenues.slice(0, n);
      const window = months.slice(-ARR_TRAILING_MONTHS);
      const mean = (window.reduce((a, b) => a + b, 0) * 12) / window.length;
      const cap = ARR_SPIKE_CAP * Math.min(...window) * 12;
      expect(trailingArr(withRevenue(...months)), `${n} months`).toBe(Math.round(Math.min(mean, cap)));
    }
  });

  it('sets the limit at a multiple of ARR, rounded down, and offers what is not drawn unless frozen', () => {
    const state = withRevenue(10_417, 10_417, 10_417);
    const arr = trailingArr(state);
    const limit = Math.floor((arr * CREDIT_LIMIT_ARR_MULTIPLE) / LOAN_ROUNDING) * LOAN_ROUNDING;
    expect(creditLimit(state)).toBe(limit);
    expect(limit % LOAN_ROUNDING).toBe(0);
    expect(limit).toBeGreaterThan(0);
    expect(creditAvailable(state)).toBe(limit);

    state.debt.credit.balance = limit - LOAN_ROUNDING;
    expect(creditAvailable(state)).toBe(LOAN_ROUNDING);
    // A shrunken limit (or capitalized interest) can leave the line over its limit: nothing to draw, never negative.
    state.debt.credit.balance = limit + 5;
    expect(creditAvailable(state)).toBe(0);

    state.debt.credit.balance = 0;
    state.debt.covenant.stage = 'frozen';
    expect(creditAvailable(state)).toBe(0);
    state.debt.covenant.stage = 'penalty';
    expect(creditAvailable(state)).toBe(limit);
  });

  it('only moves at a month close: it reads closed months, not the open one', () => {
    const state = withRevenue(5_000, 5_000, 5_000);
    const before = trailingArr(state);
    state.finance.monthToDate.push({ day: state.day, category: 'revenue', amount: 99_999, memo: 'not closed yet' });
    expect(trailingArr(state)).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// Round 3, sim-debt: everything else
// ---------------------------------------------------------------------------

/** Monthly revenue of the trading states below (a test input, not a balance figure). */
const REVENUE = 25_000;
/** 10,000 bps x days a year: the divisor of day-count interest. */
const DAY_DIVISOR = 10_000 * DAYS_PER_YEAR;

/** Leverage and coverage as covenantMetrics gives them: to the hundredth. */
function hundredth(x: number): number {
  return Math.round(x * 100) / 100;
}

/** REVENUE billed in each trailing month, `costs` spent; the 10th of the month after. */
function trading(costs = 0): GameState {
  return makeTradingState(REVENUE, costs);
}

/** First day of the month state.day is in. */
function monthStartOf(state: GameState): number {
  return state.day - dateOf(state.day).day + 1;
}

/** The day of the next close (the 1st of next month). */
function nextCloseDay(state: GameState): number {
  const date = dateOf(state.day);
  return monthStartOf(state) + (MONTH_LENGTHS[date.month - 1] as number);
}

function re(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}

function okCost(result: CommandResult): number {
  expect(result).toMatchObject({ ok: true });
  return result.ok ? result.cost : Number.NaN;
}

/** Run a command expecting a rejection matching `reason`, with the state untouched. */
function expectRejected(state: GameState, run: (s: GameState) => CommandResult, reason: RegExp): void {
  const before = structuredClone(state);
  const result = run(state);
  expect(result.ok).toBe(false);
  expect(result.ok ? '' : result.reason).toMatch(reason);
  expect(state).toEqual(before);
}

const ZERO_STATS = {
  subscribers: 0,
  accounts: 0,
  subscriberDays: 0,
  grossAdds: 0,
  churned: 0,
  lostService: 0,
  connectsTotal: 0,
  capexOsp: 0,
  capexConnect: 0,
  capexCo: 0,
  ponPortsUsed: 0,
  ponPorts: 0,
  fullCabinets: 0,
};

const JUNK_AMOUNTS: unknown[] = [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1000', null, 2 ** 60];

describe('annualOperatingCashFlow', () => {
  it('is zero before the first close', () => {
    expect(annualOperatingCashFlow(makeTestState())).toBe(0);
  });

  it('annualizes the trailing window like trailingArr, leaving out capex and financing', () => {
    const flows: Array<[number, number]> = [
      [5_000, 8_000],
      [6_000, 7_500],
      [9_000, 4_000],
      [12_000, 3_000],
      [2_000, 9_000],
    ];
    const reports = flows.map(([revenue, costs], i) => {
      const r = closedMonth(2027, i + 1, revenue, costs);
      const other = { construction: -50_000, install: -3_000, interest: -700, principal: -1_000, loanProceeds: 20_000 };
      Object.assign(r.totals, other);
      r.net += Object.values(other).reduce((a, b) => a + b, 0);
      return r;
    });
    for (let n = 1; n <= reports.length; n++) {
      const state = makeTestState();
      state.finance.reports = reports.slice(0, n);
      const window = flows.slice(0, n).slice(-ARR_TRAILING_MONTHS);
      const flow = window.reduce((sum, [revenue, costs]) => sum + revenue - costs, 0);
      expect(annualOperatingCashFlow(state), `${n} months`).toBe(Math.round((flow * 12) / window.length));
      const viaMetrics = state.finance.reports.slice(-ARR_TRAILING_MONTHS).reduce((sum, r) => sum + operatingCashFlow(r), 0);
      expect(annualOperatingCashFlow(state)).toBe(Math.round((viaMetrics * 12) / window.length));
    }
  });

  it('counts storm repairs once, at their total over the last REPAIR_TRAILING_MONTHS closes, not annualized', () => {
    const REVENUE = 20_000;
    const COSTS = 12_000;
    const REPAIR = 7_000;
    const months = REPAIR_TRAILING_MONTHS + ARR_TRAILING_MONTHS;
    // The repair month is the latest close, then ages out of the trailing window, then out of the year.
    for (let age = 0; age < months; age++) {
      const reports = Array.from({ length: months }, (_, i) => closedMonth(2027 + Math.floor(i / 12), (i % 12) + 1, REVENUE, COSTS));
      const hit = reports[months - 1 - age] as MonthlyReport;
      hit.totals.repair = -REPAIR;
      hit.net -= REPAIR;
      const state = makeTestState();
      state.finance.reports = reports;
      const within = age < REPAIR_TRAILING_MONTHS ? REPAIR : 0;
      expect(annualOperatingCashFlow(state), `repair ${age} closes ago`).toBe((REVENUE - COSTS) * 12 - within);
    }
  });
});

describe('annualDebtService', () => {
  /** The first `n` payments of `loan`'s exact schedule at `bps` (what the closes charge while the stage holds). */
  function scheduled(loan: TermLoan, bps: number, n: number): number {
    return amortize(loan.balance, bps, loan.monthsLeft, loan.payment)
      .slice(0, n)
      .reduce((sum, p) => sum + p.interest + p.principal, 0);
  }

  it('is a year of each loan\'s scheduled payments (fewer when fewer are left, the last one exact) plus a year of line interest at today\'s rate', () => {
    const state = makeTestState();
    expect(annualDebtService(state)).toBe(0);
    const long = makeLoan({ id: 1, monthsLeft: 40 });
    const ending = makeLoan({ id: 2, monthsLeft: 5, balance: 7_000, principal: 60_000 });
    state.debt.loans = [long, ending];
    const loans = scheduled(long, long.rateBps, 12) + scheduled(ending, ending.rateBps, 5);
    // Level payments: a year of the long loan is 12 of them; the ending one's last absorbs the rounding.
    expect(scheduled(long, long.rateBps, 12)).toBe(long.payment * 12);
    expect(Math.abs(scheduled(ending, ending.rateBps, 5) - ending.payment * 5)).toBeLessThanOrEqual(5);
    expect(annualDebtService(state)).toBe(loans);
    state.debt.credit.balance = 25_000;
    const rate = rateOf(state.debt.credit.rate);
    expect(annualDebtService(state)).toBe(loans + Math.round((25_000 * rate) / 10_000));
    // The penalty surcharge on every balance (loan payments as they stand: a close re-sets them).
    state.debt.covenant.stage = 'penalty';
    const penalized = scheduled(long, long.rateBps + PENALTY_STEP_UP_BPS, 12) + scheduled(ending, ending.rateBps + PENALTY_STEP_UP_BPS, 5);
    expect(annualDebtService(state)).toBe(penalized + Math.round((25_000 * (rate + PENALTY_STEP_UP_BPS)) / 10_000));
  });
});

describe('covenantMetrics', () => {
  it('passes with no debt, whatever the cash flows', () => {
    for (const state of [makeTestState(), trading(), trading(REVENUE * 3), makeTradingState(0, 9_000)]) {
      expect(covenantMetrics(state)).toMatchObject({
        totalDebt: 0,
        annualDebtService: 0,
        leverage: 0,
        coverage: null,
        leverageOk: true,
        coverageOk: true,
        compliant: true,
      });
    }
  });

  it('underwrites on operating cash flow, or on the ARR floor when that is higher', () => {
    const strong = trading(REVENUE / 5);
    strong.debt.credit.balance = 100_000;
    const s = covenantMetrics(strong);
    expect(s.arr).toBe(REVENUE * 12);
    expect(s.annualOperatingCashFlow).toBe((REVENUE - REVENUE / 5) * 12);
    expect(s.underwritingCashFlow).toBe(Math.max(s.annualOperatingCashFlow, s.arr * UNDERWRITING_MIN_MARGIN));
    expect(s.totalDebt).toBe(100_000);
    expect(s.leverage).toBe(hundredth(100_000 / s.underwritingCashFlow));
    expect(s.annualDebtService).toBe(annualDebtService(strong));
    expect(s.coverage).toBe(hundredth(s.underwritingCashFlow / s.annualDebtService));

    // Burning cash: a young network is judged on its recurring revenue.
    const young = trading(REVENUE * 2);
    young.debt.credit.balance = 100_000;
    const y = covenantMetrics(young);
    expect(y.annualOperatingCashFlow).toBe(-REVENUE * 12);
    expect(y.underwritingCashFlow).toBe(y.arr * UNDERWRITING_MIN_MARGIN);
    expect(y.leverage).toBe(hundredth(100_000 / (y.arr * UNDERWRITING_MIN_MARGIN)));
  });

  it('cannot measure debt without revenue or positive cash flow: a breach', () => {
    for (const state of [makeTradingState(0, 5_000), makeTradingState(0, 0), makeTestState()]) {
      state.debt.credit.balance = 1_000;
      const m = covenantMetrics(state);
      expect(m.underwritingCashFlow).toBeLessThanOrEqual(0);
      expect(m.leverage).toBeNull();
      expect(m.leverageOk).toBe(false);
      expect(m.compliant).toBe(false);
      // Coverage is still a figure (<= 0 here), and fails.
      expect(m.coverage).toBe(hundredth(m.underwritingCashFlow / m.annualDebtService));
      expect(m.coverageOk).toBe(false);
    }
  });

  it('allows leverage and coverage that read at their limits to the hundredth, and no further', () => {
    // No costs: operating cash flow is all of revenue, so it is the underwriting cash flow.
    const state = trading();
    const uw = covenantMetrics(state).underwritingCashFlow;
    expect(uw).toBe(REVENUE * 12);
    const atLimit = uw * COVENANT_MAX_LEVERAGE;
    expect(Number.isInteger(atLimit)).toBe(true);
    // An interest-free loan with years to run: its annual debt service is 12 level payments.
    const paymentFor = (coverage: number) => Math.ceil(uw / coverage / 12);
    const payment = Math.floor(uw / COVENANT_MIN_COVERAGE / 12);
    state.debt.loans = [makeLoan({ balance: atLimit, principal: atLimit, rateBps: 0, monthsLeft: 120, payment })];
    let m = covenantMetrics(state);
    expect(m.leverage).toBe(COVENANT_MAX_LEVERAGE);
    expect(m.annualDebtService).toBe(payment * 12);
    expect(m.coverage).toBeGreaterThanOrEqual(COVENANT_MIN_COVERAGE);
    expect(m).toMatchObject({ leverageOk: true, coverageOk: true, compliant: true });

    // A little over the limit that still reads as the limit is within it ...
    state.debt.loans[0]!.balance = atLimit + Math.floor(uw * 0.004);
    m = covenantMetrics(state);
    expect(m.leverage).toBe(COVENANT_MAX_LEVERAGE);
    expect(m.leverageOk).toBe(true);
    // ... and the next hundredth is over it.
    state.debt.loans[0]!.balance = atLimit + Math.ceil(uw * 0.006);
    m = covenantMetrics(state);
    expect(m.leverage).toBe(hundredth(COVENANT_MAX_LEVERAGE + 0.01));
    expect(m).toMatchObject({ leverageOk: false, coverageOk: true, compliant: false });

    state.debt.loans[0]!.balance = atLimit;
    state.debt.loans[0]!.payment = paymentFor(COVENANT_MIN_COVERAGE - 0.004);
    m = covenantMetrics(state);
    expect(m.coverage).toBe(COVENANT_MIN_COVERAGE);
    expect(m).toMatchObject({ leverageOk: true, coverageOk: true, compliant: true });
    state.debt.loans[0]!.payment = paymentFor(COVENANT_MIN_COVERAGE - 0.006);
    m = covenantMetrics(state);
    expect(m.coverage).toBe(hundredth(COVENANT_MIN_COVERAGE - 0.01));
    expect(m).toMatchObject({ leverageOk: true, coverageOk: false, compliant: false });
  });

  it('adds a pro forma loan to the debt and the debt service, changing nothing', () => {
    const state = trading();
    state.debt.credit.balance = 40_000;
    const base = covenantMetrics(state);
    const pro = covenantMetrics(state, { addDebt: 70_000, addAnnualDebtService: 9_000 });
    expect(pro.totalDebt).toBe(base.totalDebt + 70_000);
    expect(pro.annualDebtService).toBe(base.annualDebtService + 9_000);
    expect(pro.underwritingCashFlow).toBe(base.underwritingCashFlow);
    expect(pro.leverage).toBe(hundredth(pro.totalDebt / base.underwritingCashFlow));
    expect(pro.coverage).toBe(hundredth(base.underwritingCashFlow / pro.annualDebtService));
    expect(covenantMetrics(state)).toEqual(base);
    // A pro forma loan on no debt makes leverage measurable (or not) like real debt.
    const fresh = makeTradingState(0, 0);
    expect(covenantMetrics(fresh, { addDebt: TERM_LOAN_MIN, addAnnualDebtService: 1 }).leverage).toBeNull();
  });
});

describe('pricing', () => {
  it('spreads leverage by band, edges inclusive, and charges the most when it cannot be measured', () => {
    expect(leverageSpreadBps(null)).toBe(LEVERAGE_SPREAD_MAX_BPS);
    expect(leverageSpreadBps(Number.NaN)).toBe(LEVERAGE_SPREAD_MAX_BPS);
    expect(leverageSpreadBps(0)).toBe(LEVERAGE_SPREAD_BANDS[0]!.spreadBps);
    LEVERAGE_SPREAD_BANDS.forEach((band, i) => {
      expect(leverageSpreadBps(band.maxLeverage), `at ${band.maxLeverage}`).toBe(band.spreadBps);
      const next = LEVERAGE_SPREAD_BANDS[i + 1]?.spreadBps ?? LEVERAGE_SPREAD_MAX_BPS;
      expect(leverageSpreadBps(band.maxLeverage + 1e-9), `just above ${band.maxLeverage}`).toBe(next);
    });
    expect(leverageSpreadBps(1e9)).toBe(LEVERAGE_SPREAD_MAX_BPS);
  });

  it('prices on the lifetime cost per passing the HUD shows, null while nothing is passed', () => {
    const state = makeTestState();
    state.finance.capex.osp = 50_000;
    expect(pricingCpp(state)).toBeNull();
    addLivePlant(state);
    const passings = getService(state).passings;
    expect(passings).toBeGreaterThan(0);
    expect(pricingCpp(state)).toBe(50_000 / passings);
  });

  it('adds base, leverage, CPP and product, with the stage\'s penalty on top', () => {
    const products = [{ kind: 'line' as const }, ...TERM_LOAN_YEARS.map((years) => ({ kind: 'term' as const, years }))];
    const cpps = [null, 0, CPP_TARGET, CPP_TARGET + 1, CPP_TARGET * CPP_AMBER_MULTIPLIER, CPP_TARGET * CPP_AMBER_MULTIPLIER + 1];
    const stages: CovenantStage[] = ['compliant', 'warning', 'penalty', 'frozen'];
    for (const product of products) {
      for (const cpp of cpps) {
        for (const stage of stages) {
          for (const leverage of [0, 2.5, null]) {
            const productBps = product.kind === 'line' ? CREDIT_LINE_EXTRA_BPS : TERM_EXTRA_BPS[product.years];
            const cppBps = cpp === null ? 0 : CPP_SPREAD_BPS[cppBand(cpp)];
            const rateBps = BASE_RATE_BPS + leverageSpreadBps(leverage) + cppBps + productBps;
            expect(priceRate(product, leverage, cpp, stage)).toEqual({
              baseBps: BASE_RATE_BPS,
              leverageBps: leverageSpreadBps(leverage),
              cppBps,
              productBps,
              penaltyBps: penaltyBps(stage),
              rateBps,
              effectiveRateBps: rateBps + penaltyBps(stage),
              leverage,
              cpp,
              cppBand: cpp === null ? null : cppBand(cpp),
            });
          }
        }
      }
    }
    // Efficient builds get cheaper money: green, amber, red.
    expect(priceRate({ kind: 'line' }, 0, CPP_TARGET, 'compliant').cppBps).toBe(CPP_SPREAD_BPS.green);
    expect(priceRate({ kind: 'line' }, 0, CPP_TARGET + 1, 'compliant').cppBps).toBe(CPP_SPREAD_BPS.amber);
    expect(priceRate({ kind: 'line' }, 0, CPP_TARGET * CPP_AMBER_MULTIPLIER + 1, 'compliant').cppBps).toBe(CPP_SPREAD_BPS.red);
  });

  it('formats rates and multiples with whole-number arithmetic', () => {
    expect(formatRateBps(725)).toBe('7.25%');
    expect(formatRateBps(500)).toBe('5.00%');
    expect(formatRateBps(5)).toBe('0.05%');
    expect(formatMultiple(4.123)).toBe('4.12\u00d7');
    expect(formatMultiple(5)).toBe('5.00\u00d7');
    expect(formatMultiple(-0.5)).toBe('-0.50\u00d7');
  });
});

/** What is still owed after `months` payments of `payment` on an exact (unrounded) schedule. */
function owedAfter(amount: number, rateBps: number, months: number, payment: number): number {
  const r = rateBps / 120_000;
  let balance = amount;
  for (let m = 0; m < months; m++) balance = balance * (1 + r) - payment;
  return balance;
}

/** The schedule rule written out on its own: interest rounds on the balance, principal fills the payment, the last payment takes the rest. */
function scheduleRule(amount: number, rateBps: number, months: number, payment: number) {
  const rows: Array<{ interest: number; principal: number; balance: number }> = [];
  let balance = amount;
  for (let m = 0; m < months; m++) {
    const interest = Math.round((balance * rateBps) / 120_000);
    const principal = m === months - 1 ? balance : Math.max(0, Math.min(balance, payment - interest));
    balance -= principal;
    rows.push({ interest, principal, balance });
  }
  return rows;
}

const LOANS: Array<[number, number, number]> = [
  [TERM_LOAN_MIN, BASE_RATE_BPS, 60],
  [TERM_LOAN_MIN * 37, BASE_RATE_BPS + LEVERAGE_SPREAD_MAX_BPS + PENALTY_STEP_UP_BPS, 84],
  [123_457, 1_234, 7],
  [1, BASE_RATE_BPS, 60],
  [999_999, 1, 12],
  [50_000, 9_999, 1],
  [77_777, 0, 13],
];

describe('levelPayment', () => {
  it('is the smallest whole-dollar payment that repays the loan on time', () => {
    for (const [amount, rateBps, months] of LOANS) {
      const payment = levelPayment(amount, rateBps, months);
      expect(Number.isInteger(payment)).toBe(true);
      expect(payment).toBeGreaterThanOrEqual(1);
      expect(owedAfter(amount, rateBps, months, payment), `${amount} at ${rateBps} over ${months}`).toBeLessThanOrEqual(1e-6 * amount);
      if (payment > 1) expect(owedAfter(amount, rateBps, months, payment - 1)).toBeGreaterThan(0);
    }
  });

  it('splits evenly at a zero rate and adds a month of interest to a one-month loan', () => {
    expect(levelPayment(10_001, 0, 10)).toBe(Math.ceil(10_001 / 10));
    expect(levelPayment(60_000, 0, 60)).toBe(60_000 / 60);
    expect(levelPayment(50_000, BASE_RATE_BPS, 1)).toBe(Math.ceil(50_000 + (50_000 * BASE_RATE_BPS) / 120_000));
  });

  it('never throws or returns a fraction for odd input', () => {
    expect(levelPayment(0, BASE_RATE_BPS, 60)).toBe(0);
    expect(levelPayment(-5, BASE_RATE_BPS, 60)).toBe(0);
    expect(levelPayment(Number.NaN, BASE_RATE_BPS, 60)).toBe(0);
    expect(levelPayment(1_000, BASE_RATE_BPS, 0)).toBe(levelPayment(1_000, BASE_RATE_BPS, 1));
    expect(levelPayment(1_000, BASE_RATE_BPS, Number.NaN)).toBe(levelPayment(1_000, BASE_RATE_BPS, 1));
    expect(levelPayment(1_000, Number.NaN, 10)).toBe(100);
    // The largest balance, rate and term a save may carry: still a whole number.
    const huge = levelPayment(1e12, 100_000, 1_200);
    expect(Number.isInteger(huge)).toBe(true);
    expect(huge).toBeGreaterThanOrEqual(Math.ceil((1e12 * 100_000) / 120_000));
  });
});

describe('amortize', () => {
  it('follows the schedule rule, principal summing exactly to the amount', () => {
    for (const [amount, rateBps, months] of LOANS) {
      const payment = levelPayment(amount, rateBps, months);
      const rows = amortize(amount, rateBps, months, payment);
      expect(rows).toEqual(scheduleRule(amount, rateBps, months, payment));
      expect(rows).toHaveLength(months);
      expect(rows.reduce((sum, r) => sum + r.principal, 0)).toBe(amount);
      expect(rows.at(-1)!.balance).toBe(0);
      expect(rows.every((r) => Number.isInteger(r.interest) && r.interest >= 0 && r.principal >= 0)).toBe(true);
      // Every regular payment is the level payment until the loan is repaid; the last takes the remainder.
      rows.slice(0, -1).forEach((row, i) => {
        const before = i === 0 ? amount : rows[i - 1]!.balance;
        if (row.balance > 0) expect(row.interest + row.principal).toBe(payment);
        else expect(row.principal).toBe(before);
      });
    }
  });

  it('charges no interest at a zero rate', () => {
    const rows = amortize(10_001, 0, 10, levelPayment(10_001, 0, 10));
    expect(rows.every((r) => r.interest === 0)).toBe(true);
    expect(rows.at(-1)!.principal).toBe(10_001 - 9 * Math.ceil(10_001 / 10));
  });

  it('repays a one-month loan in one payment, and stops once an oversized payment has repaid it', () => {
    expect(amortize(50_000, BASE_RATE_BPS, 1, 1)).toEqual([
      { interest: Math.round((50_000 * BASE_RATE_BPS) / 120_000), principal: 50_000, balance: 0 },
    ]);
    const rows = amortize(10_000, BASE_RATE_BPS, 6, 6_000);
    expect(rows[1]!.balance).toBe(0);
    expect(rows.slice(2)).toEqual(Array.from({ length: 4 }, () => ({ interest: 0, principal: 0, balance: 0 })));
    expect(amortize(10_000, BASE_RATE_BPS, 0, 100)).toEqual([]);
  });
});

describe('stubDays', () => {
  it('counts the days a balance is held to the month end, both ends included', () => {
    const at = (month: number, day: number, year = 2027) => stubDays(dayOf({ year, month, day }));
    expect(stubDays(0)).toBe(MONTH_LENGTHS[0]);
    expect(at(1, 31)).toBe(1);
    expect(at(2, 1)).toBe(MONTH_LENGTHS[1]);
    expect(at(2, 28)).toBe(1);
    expect(at(4, 10)).toBe(MONTH_LENGTHS[3]! - 9);
    expect(at(12, 31)).toBe(1);
    expect(at(1, 1, 2028)).toBe(MONTH_LENGTHS[0]);
  });
});

describe('termCapacity', () => {
  it('is nothing before there is recurring revenue', () => {
    expect(termCapacity(makeTestState())).toBe(0);
  });

  it('lends a multiple of ARR less the term loans owed, rounded down', () => {
    const state = trading();
    const room = trailingArr(state) * TERM_CAPACITY_ARR_MULTIPLE;
    const full = Math.floor(room / LOAN_ROUNDING) * LOAN_ROUNDING;
    expect(full).toBeGreaterThanOrEqual(TERM_LOAN_MIN);
    expect(termCapacity(state)).toBe(full);
    state.debt.loans = [makeLoan({ balance: 12_345 })];
    const less = Math.floor((room - 12_345) / LOAN_ROUNDING) * LOAN_ROUNDING;
    expect(termCapacity(state)).toBe(less);
    // The credit line has its own limit.
    state.debt.credit.balance = 30_000;
    expect(termCapacity(state)).toBe(less);
    state.debt.covenant.stage = 'penalty';
    expect(termCapacity(state)).toBe(less);
  });

  it('is nothing below the smallest loan, and nothing while frozen', () => {
    expect(TERM_LOAN_MIN % LOAN_ROUNDING).toBe(0);
    const state = trading();
    const room = Math.floor(trailingArr(state) * TERM_CAPACITY_ARR_MULTIPLE);
    state.debt.loans = [makeLoan({ balance: room - TERM_LOAN_MIN })];
    expect(termCapacity(state)).toBe(TERM_LOAN_MIN);
    state.debt.loans[0]!.balance += 1;
    expect(termCapacity(state)).toBe(0);
    state.debt.loans = [];
    state.debt.covenant.stage = 'frozen';
    expect(termCapacity(state)).toBe(0);
  });
});

describe('creditOffer', () => {
  it('offers nothing before there is recurring revenue, and says why', () => {
    const offer = creditOffer(makeTestState());
    expect(offer).toMatchObject({ limit: 0, balance: 0, available: 0, maxRepay: 0, frozen: false, accruedInterest: 0, arr: 0 });
    expect(offer.reasons).toHaveLength(1);
    expect(offer.reasons[0]).toMatch(/^No emergency cash yet: the bank lends against what customers pay you, so sign up customers first/);
    expect(offer.reasons[0]).toContain(`${CREDIT_LIMIT_ARR_MULTIPLE}\u00d7`);
    // Before any close, the line is priced as newDebt priced it.
    expect(offer.rate).toEqual({ ...newDebt().credit.rate, penaltyBps: 0, rateBps: rateOf(newDebt().credit.rate), effectiveRateBps: rateOf(newDebt().credit.rate), leverage: 0, cpp: null, cppBand: null });
  });

  it('offers the limit less the balance, repayments up to cash, and the line\'s rate with today\'s penalty', () => {
    const state = trading();
    const limit = creditLimit(state);
    expect(limit).toBeGreaterThan(10_000);
    state.debt.credit.balance = 10_000;
    state.debt.credit.balanceDollarDays = 10_000 * 9;
    state.finance.cash = 4_000;
    const offer = creditOffer(state);
    expect(offer).toMatchObject({ limit, balance: 10_000, available: limit - 10_000, maxRepay: 4_000, frozen: false, arr: trailingArr(state), reasons: [] });
    const rate = rateOf(state.debt.credit.rate);
    expect(offer.rate).toEqual({ ...state.debt.credit.rate, penaltyBps: 0, rateBps: rate, effectiveRateBps: rate, leverage: 0, cpp: null, cppBand: null });
    expect(offer.accruedInterest).toBe(Math.round((10_000 * 9 * rate) / DAY_DIVISOR));
    state.finance.cash = -50;
    expect(creditOffer(state).maxRepay).toBe(0);
    state.finance.cash = 1e7;
    expect(creditOffer(state).maxRepay).toBe(10_000);

    state.debt.covenant.stage = 'penalty';
    const penalized = creditOffer(state);
    expect(penalized.rate).toMatchObject({ penaltyBps: PENALTY_STEP_UP_BPS, rateBps: rate, effectiveRateBps: rate + PENALTY_STEP_UP_BPS });
    expect(penalized.accruedInterest).toBe(Math.round((10_000 * 9 * (rate + PENALTY_STEP_UP_BPS)) / DAY_DIVISOR));
    expect(penalized.available).toBe(limit - 10_000);
  });

  it('shows the leverage and cost per passing the last close priced the line on', () => {
    const state = trading();
    const last = state.finance.reports.at(-1)!;
    last.passings = 400;
    last.stats = { ...ZERO_STATS, capexOsp: 600_000 };
    last.debt = {
      creditBalance: 1,
      termBalance: 0,
      creditLimit: 0,
      arr: 0,
      annualOperatingCashFlow: 0,
      annualDebtService: 0,
      leverageX100: 312,
      coverageX100: null,
      stage: 'compliant',
      averageRateBps: null,
      missedPayment: false,
    };
    let offer = creditOffer(state);
    expect(offer.rate.leverage).toBe(3.12);
    expect(offer.rate.cpp).toBe(600_000 / 400);
    expect(offer.rate.cppBand).toBe(cppBand(600_000 / 400));
    last.debt.leverageX100 = null;
    last.passings = 0;
    offer = creditOffer(state);
    expect(offer.rate.leverage).toBeNull();
    expect(offer.rate.cpp).toBeNull();
    expect(offer.rate.cppBand).toBeNull();
  });

  it('explains a frozen, a full and an over-limit line', () => {
    const frozen = trading();
    frozen.debt.covenant.stage = 'frozen';
    frozen.debt.credit.balance = 1_000;
    const f = creditOffer(frozen);
    expect(f).toMatchObject({ frozen: true, available: 0 });
    expect(f.reasons).toHaveLength(1);
    expect(f.reasons[0]).toMatch(/stopped your borrowing/);
    expect(f.reasons[0]).toContain(`${COVENANT_CURE_CLOSES} good month close`);
    expect(f.reasons[0]).toContain(`at most ${LEVERAGE_LIMIT_WORDS} years of profit`);
    expect(f.reasons[0]).toContain(`at least ${perDollarWords(COVENANT_MIN_COVERAGE)} earned`);

    const full = trading();
    full.debt.credit.balance = creditLimit(full);
    expect(creditOffer(full).reasons).toEqual([expect.stringMatching(/used up/)]);
    full.debt.credit.balance += 5;
    expect(creditOffer(full).reasons).toEqual([expect.stringMatching(/over its limit/)]);
  });
});

describe('quoteTermLoan', () => {
  it('writes a loan within capacity, priced on pro forma leverage and today\'s CPP', () => {
    const state = trading(REVENUE / 2);
    addLivePlant(state);
    // Lifetime CPP at the top of the amber band.
    state.finance.capex.osp = Math.floor(getService(state).passings * CPP_TARGET * CPP_AMBER_MULTIPLIER);
    state.debt.credit.balance = 20_000;
    const amount = TERM_LOAN_MIN * 4;
    for (const years of TERM_LOAN_YEARS) {
      const q = quoteTermLoan(state, amount, years);
      const before = covenantMetrics(state);
      const leverage = (before.totalDebt + amount) / before.underwritingCashFlow;
      const rate = priceRate({ kind: 'term', years }, leverage, pricingCpp(state), 'compliant');
      const months = years * 12;
      const payment = levelPayment(amount, rate.rateBps, months);
      const rows = amortize(amount, rate.rateBps, months, payment);
      const stub = Math.round((amount * stubDays(state.day) * rate.effectiveRateBps) / DAY_DIVISOR);
      const after = covenantMetrics(state, { addDebt: amount, addAnnualDebtService: payment * Math.min(12, months) });
      expect(q).toEqual({
        ok: true,
        reasons: [],
        amount,
        termYears: years,
        termMonths: months,
        maxAmount: termCapacity(state),
        rate,
        payment,
        lastPayment: rows.at(-1)!.interest + rows.at(-1)!.principal,
        stubInterest: stub,
        totalInterest: stub + rows.reduce((sum, r) => sum + r.interest, 0),
        before,
        after,
        breachesCovenant: !after.compliant,
        cashAfter: state.finance.cash + amount,
        repriced: [],
        safeMaxAmount: maxSafeTermLoan(state, years),
      });
      expect(q.rate.cppBand).toBe('amber');
      expect(q.rate.cppBps).toBe(CPP_SPREAD_BPS.amber);
      expect(q.stubInterest).toBeGreaterThan(0);
    }
    // A pure read.
    expect(state.debt.loans).toEqual([]);
  });

  it('fixes the rate without the penalty, which it charges on the stub', () => {
    const state = trading();
    state.debt.covenant.stage = 'penalty';
    const q = quoteTermLoan(state, TERM_LOAN_MIN, 5);
    expect(q.rate.penaltyBps).toBe(PENALTY_STEP_UP_BPS);
    expect(q.rate.effectiveRateBps).toBe(q.rate.rateBps + PENALTY_STEP_UP_BPS);
    // The level payment repays it at the rate charged while the penalty lasts (re-set when it lifts).
    expect(q.payment).toBe(levelPayment(TERM_LOAN_MIN, q.rate.effectiveRateBps, 60));
    expect(q.stubInterest).toBe(Math.round((TERM_LOAN_MIN * stubDays(state.day) * q.rate.effectiveRateBps) / DAY_DIVISOR));
  });

  it('lists every blocker and never throws for junk', () => {
    const terms = `Term must be ${TERM_LOAN_YEARS.join(' or ')} years`;
    const fresh = quoteTermLoan(makeTestState(), TERM_LOAN_MIN, 5);
    expect(fresh.ok).toBe(false);
    expect(fresh.maxAmount).toBe(0);
    expect(fresh.reasons).toEqual([expect.stringMatching(new RegExp(`^No loans yet: the bank lends up to ${TERM_CAPACITY_ARR_MULTIPLE}\u00d7`))]);

    const state = trading();
    const capacity = termCapacity(state);
    const unknown = quoteTermLoan(state, TERM_LOAN_MIN, 6 as TermYears);
    expect(unknown).toMatchObject({ ok: false, reasons: [terms], termMonths: 0, payment: 0, lastPayment: 0 });
    for (const years of ['5', 'constructor', null, Number.NaN, 5.5]) {
      const q = quoteTermLoan(state, TERM_LOAN_MIN, years as never);
      expect(q.reasons).toEqual([terms]);
      expect(Number.isInteger(q.rate.rateBps)).toBe(true);
      expect(q.rate.productBps).toBe(0);
    }
    for (const amount of JUNK_AMOUNTS) {
      const q = quoteTermLoan(state, amount as number, 7);
      expect(q.ok, String(amount)).toBe(false);
      expect(q.reasons).toEqual([expect.stringMatching(/^A loan must be a whole number of dollars/)]);
      expect(q.payment).toBe(0);
      expect(Number.isFinite(q.totalInterest)).toBe(true);
      expect(Number.isFinite(q.cashAfter)).toBe(true);
    }
    expect(quoteTermLoan(state, TERM_LOAN_MIN - 1, 5).reasons).toEqual([`The smallest loan is ${formatMoney(TERM_LOAN_MIN)}`]);
    // Below the minimum still quotes a payment, so the player sees the cost.
    expect(quoteTermLoan(state, TERM_LOAN_MIN - 1, 5).payment).toBeGreaterThan(0);
    const over = quoteTermLoan(state, capacity + LOAN_ROUNDING, 5);
    expect(over.reasons).toEqual([expect.stringMatching(re(`The most the bank will lend now is ${formatMoney(capacity)}`))]);
    expect(over.reasons[0]).toContain(formatMoney(trailingArr(state)));
    expect(quoteTermLoan(state, capacity, 5).ok).toBe(true);
    // Several blockers at once.
    expect(quoteTermLoan(state, 1.5, 6 as TermYears).reasons).toHaveLength(2);

    const frozen = trading();
    frozen.debt.covenant.stage = 'frozen';
    const fq = quoteTermLoan(frozen, TERM_LOAN_MIN, 5);
    expect(fq).toMatchObject({ ok: false, maxAmount: 0 });
    expect(fq.reasons).toEqual([expect.stringMatching(/stopped your borrowing/)]);

    const over2 = trading();
    over2.gameOver = { day: over2.day, reason: 'insolvent', message: 'x' };
    expect(quoteTermLoan(over2, TERM_LOAN_MIN, 5).reasons).toEqual(['The game is over']);

    // Used up: room left below the smallest loan.
    const used = trading();
    used.debt.loans = [makeLoan({ balance: Math.floor(trailingArr(used) * TERM_CAPACITY_ARR_MULTIPLE) })];
    expect(quoteTermLoan(used, TERM_LOAN_MIN, 5).reasons).toEqual([expect.stringMatching(/^No room for another loan/)]);
  });

  it('warns of a covenant breach without blocking the loan', () => {
    const state = trading();
    const uw = covenantMetrics(state).underwritingCashFlow;
    state.debt.credit.balance = uw * COVENANT_MAX_LEVERAGE;
    const q = quoteTermLoan(state, TERM_LOAN_MIN, 5);
    expect(q.before.leverageOk).toBe(true);
    expect(q.after.leverageOk).toBe(false);
    expect(q.breachesCovenant).toBe(true);
    expect(q.ok).toBe(true);
    expect(okCost(takeTermLoan(state, TERM_LOAN_MIN, 5))).toBe(-TERM_LOAN_MIN);
  });

  it('prices unmeasurable pro forma leverage at the top spread', () => {
    const state = makeTradingState(0, 1_000);
    expect(quoteTermLoan(state, TERM_LOAN_MIN, 5).rate.leverage).toBeNull();
    expect(quoteTermLoan(state, TERM_LOAN_MIN, 5).rate.leverageBps).toBe(LEVERAGE_SPREAD_MAX_BPS);
  });
});

describe('quotePrepay', () => {
  function withLoans(): GameState {
    const state = trading();
    state.debt.loans = [
      makeLoan({ id: 1, originatedDay: 0 }),
      makeLoan({ id: 2, originatedDay: state.day - 3, rateBps: BASE_RATE_BPS + 250 }),
      makeLoan({ id: 3, originatedDay: state.day }),
    ];
    state.debt.nextLoanId = 4;
    state.finance.cash = 1e7;
    return state;
  }

  it('charges interest accrued since the later of origination and the 1st of the month', () => {
    const state = withLoans();
    const amount = 10_000;
    const days = [state.day - monthStartOf(state), 3, 0];
    state.debt.loans.forEach((loan, i) => {
      const q = quotePrepay(state, loan.id, amount);
      const accrued = Math.round((amount * days[i]! * loan.rateBps) / DAY_DIVISOR);
      expect(q).toEqual({
        ok: true,
        reasons: [],
        loan: loan.id,
        amount,
        accruedInterest: accrued,
        total: amount + accrued,
        paysOff: false,
        paymentAfter: levelPayment(loan.balance - amount, loan.rateBps, loan.monthsLeft),
        // Round 4c/4d: the covenant figures after it (checked in contract4cd.test.ts).
        after: q.after,
      });
    });
    expect(quotePrepay(state, 1, amount).accruedInterest).toBeGreaterThan(0);
    // The penalty is charged on accrued interest too.
    state.debt.covenant.stage = 'frozen';
    const loan = state.debt.loans[0]!;
    expect(quotePrepay(state, 1, amount).accruedInterest).toBe(Math.round((amount * days[0]! * (loan.rateBps + PENALTY_STEP_UP_BPS)) / DAY_DIVISOR));
    expect(quotePrepay(state, 1, amount).ok).toBe(true);
    // Paying the whole balance closes the loan.
    expect(quotePrepay(state, 1, loan.balance)).toMatchObject({ ok: true, paysOff: true, paymentAfter: 0 });
  });

  it('rejects an unknown loan, odd amounts, more than is owed and too little cash', () => {
    const state = withLoans();
    expect(quotePrepay(state, 99, 1_000).reasons).toEqual(['There is no open loan #99']);
    for (const amount of JUNK_AMOUNTS) {
      const q = quotePrepay(state, 1, amount as number);
      expect(q.ok).toBe(false);
      expect(q.reasons).toEqual([expect.stringMatching(/^Pay back a whole number of dollars/)]);
      expect(Number.isFinite(q.accruedInterest)).toBe(true);
    }
    const loan = state.debt.loans[0]!;
    expect(quotePrepay(state, 1, loan.balance + 1).reasons).toEqual([`Loan #1 has only ${formatMoney(loan.balance)} left to repay`]);
    const q = quotePrepay(state, 1, 10_000);
    state.finance.cash = q.total - 1;
    expect(quotePrepay(state, 1, 10_000).reasons).toEqual([
      `Not enough cash: need ${formatMoney(q.total)} (${formatMoney(10_000)} plus ${formatMoney(q.accruedInterest)} of accrued interest), have ${formatMoney(q.total - 1)}`,
    ]);
    state.finance.cash = q.total;
    expect(quotePrepay(state, 1, 10_000).ok).toBe(true);
  });
});

describe('estimateNextDebtService', () => {
  it('is nothing with no debt', () => {
    expect(estimateNextDebtService(trading())).toBe(0);
  });

  it('adds the line\'s interest to month end and each loan\'s stub, regular or last payment', () => {
    const state = trading();
    const start = monthStartOf(state);
    state.debt.credit.balance = 30_000;
    state.debt.credit.balanceDollarDays = 30_000 * (state.day - start);
    const regular = makeLoan({ id: 1, originatedDay: 0 });
    const stub = makeLoan({ id: 2, originatedDay: state.day - 2 });
    const last = makeLoan({ id: 3, originatedDay: 0, monthsLeft: 1, balance: 5_432, principal: 60_000 });
    state.debt.loans = [regular, stub, last];
    state.debt.covenant.stage = 'penalty';
    const p = PENALTY_STEP_UP_BPS;
    const line = Math.round(((30_000 * (state.day - start) + 30_000 * stubDays(state.day)) * (rateOf(state.debt.credit.rate) + p)) / DAY_DIVISOR);
    const regularInterest = Math.round((regular.balance * (regular.rateBps + p)) / 120_000);
    const regularPayment = regularInterest + Math.min(regular.balance, Math.max(0, regular.payment - regularInterest));
    const stubInterest = Math.round((stub.balance * stubDays(stub.originatedDay) * (stub.rateBps + p)) / DAY_DIVISOR);
    const lastPayment = last.balance + Math.round((last.balance * (last.rateBps + p)) / 120_000);
    expect(estimateNextDebtService(state)).toBe(line + regularPayment + stubInterest + lastPayment);
  });
});

describe('drawCredit', () => {
  it('draws up to what is available, as loan proceeds', () => {
    const state = trading();
    const available = creditAvailable(state);
    const cash = state.finance.cash;
    expect(okCost(drawCredit(state, 7_000))).toBe(-7_000);
    expect(state.finance.cash).toBe(cash + 7_000);
    expect(state.debt.credit.balance).toBe(7_000);
    expect(state.finance.monthToDate).toEqual([{ day: state.day, category: 'loanProceeds', amount: 7_000, memo: 'Emergency cash taken' }]);
    expect(okCost(drawCredit(state, available - 7_000))).toBe(7_000 - available);
    expect(creditAvailable(state)).toBe(0);
    expect(state.finance.cash).toBe(cash + available);
    // Debt never touches capex: CPP is unaffected.
    expect(state.finance.capex).toEqual({ osp: 0, connect: 0, co: 0 });
    // The day's balance accrues at the end of the day, not on the draw.
    expect(state.debt.credit.balanceDollarDays).toBe(0);
  });

  it('rejects odd amounts, a frozen line, no line yet and more than is available, changing nothing', () => {
    const state = trading();
    for (const amount of JUNK_AMOUNTS) expectRejected(state, (s) => drawCredit(s, amount as number), /^Take a whole number of dollars/);
    expectRejected(makeTestState(), (s) => drawCredit(s, 1_000), /^No emergency cash yet: the bank lends against what customers pay you/);
    const available = creditAvailable(state);
    expectRejected(state, (s) => drawCredit(s, available + 1), re(`Only ${formatMoney(available)} of emergency cash is left`));
    const frozen = trading();
    frozen.debt.covenant.stage = 'frozen';
    expectRejected(frozen, (s) => drawCredit(s, 1_000), /^The bank stopped your borrowing/);
    const full = trading();
    full.debt.credit.balance = creditLimit(full);
    expectRejected(full, (s) => drawCredit(s, 1), /used up/);
  });
});

describe('repayCredit', () => {
  it('repays from cash as principal, frozen or not', () => {
    const state = trading();
    okCost(drawCredit(state, 20_000));
    const cash = state.finance.cash;
    expect(okCost(repayCredit(state, 5_000))).toBe(5_000);
    expect(state.finance.cash).toBe(cash - 5_000);
    expect(state.debt.credit.balance).toBe(15_000);
    expect(state.finance.monthToDate.at(-1)).toEqual({ day: state.day, category: 'principal', amount: -5_000, memo: 'Emergency cash paid back' });
    state.debt.covenant.stage = 'frozen';
    expect(okCost(repayCredit(state, 15_000))).toBe(15_000);
    expect(state.debt.credit.balance).toBe(0);
  });

  it('rejects odd amounts, nothing drawn, more than is drawn and more than cash, changing nothing', () => {
    const state = trading();
    expectRejected(state, (s) => repayCredit(s, 100), /^You're not using any emergency cash/);
    okCost(drawCredit(state, 8_000));
    for (const amount of JUNK_AMOUNTS) expectRejected(state, (s) => repayCredit(s, amount as number), /^Pay back a whole number of dollars/);
    expectRejected(state, (s) => repayCredit(s, 8_001), re(`You're only using ${formatMoney(8_000)} of emergency cash`));
    state.finance.cash = 7_999;
    expectRejected(state, (s) => repayCredit(s, 8_000), re(`Not enough cash: need ${formatMoney(8_000)}, have ${formatMoney(7_999)}`));
  });
});

describe('takeTermLoan', () => {
  it('books the quoted loan with the next id and the proceeds', () => {
    const state = trading();
    const cash = state.finance.cash;
    const q = quoteTermLoan(state, TERM_LOAN_MIN * 3, 7);
    expect(okCost(takeTermLoan(state, TERM_LOAN_MIN * 3, 7))).toBe(-TERM_LOAN_MIN * 3);
    expect(state.finance.cash).toBe(cash + TERM_LOAN_MIN * 3);
    expect(state.debt.loans).toEqual([
      {
        id: 1,
        principal: TERM_LOAN_MIN * 3,
        balance: TERM_LOAN_MIN * 3,
        rateBps: q.rate.rateBps,
        termMonths: 84,
        payment: q.payment,
        monthsLeft: 84,
        originatedDay: state.day,
      },
    ]);
    expect(state.debt.nextLoanId).toBe(2);
    expect(state.finance.monthToDate).toEqual([
      { day: state.day, category: 'loanProceeds', amount: TERM_LOAN_MIN * 3, memo: `Term loan #1: 7 years at ${formatRateBps(q.rate.rateBps)}` },
    ]);
    // The second loan is priced on the leverage the first one added.
    const q2 = quoteTermLoan(state, TERM_LOAN_MIN, 5);
    expect(okCost(takeTermLoan(state, TERM_LOAN_MIN, 5))).toBe(-TERM_LOAN_MIN);
    expect(state.debt.loans.map((l) => [l.id, l.termMonths, l.rateBps])).toEqual([
      [1, 84, q.rate.rateBps],
      [2, 60, q2.rate.rateBps],
    ]);
    expect(state.debt.nextLoanId).toBe(3);
    expect(state.finance.capex).toEqual({ osp: 0, connect: 0, co: 0 });
  });

  it('rejects with the quote\'s first reason, changing nothing', () => {
    const state = trading();
    expectRejected(state, (s) => takeTermLoan(s, TERM_LOAN_MIN, 6 as TermYears), re(`Term must be ${TERM_LOAN_YEARS.join(' or ')} years`));
    for (const amount of JUNK_AMOUNTS) expectRejected(state, (s) => takeTermLoan(s, amount as number, 5), /^A loan must be a whole number of dollars/);
    expectRejected(state, (s) => takeTermLoan(s, TERM_LOAN_MIN - 1, 5), re(`The smallest loan is ${formatMoney(TERM_LOAN_MIN)}`));
    expectRejected(state, (s) => takeTermLoan(s, termCapacity(s) + 1, 5), re(`The most the bank will lend now is ${formatMoney(termCapacity(state))}`));
    expectRejected(makeTestState(), (s) => takeTermLoan(s, TERM_LOAN_MIN, 5), /^No loans yet/);
    const frozen = trading();
    frozen.debt.covenant.stage = 'frozen';
    expectRejected(frozen, (s) => takeTermLoan(s, TERM_LOAN_MIN, 5), /^The bank stopped your borrowing/);
  });
});

describe('prepayLoan', () => {
  function borrowed(): GameState {
    const state = trading();
    okCost(takeTermLoan(state, TERM_LOAN_MIN * 5, 5));
    okCost(takeTermLoan(state, TERM_LOAN_MIN, 7));
    state.day += 6;
    state.finance.monthToDate = [];
    return state;
  }

  it('pays principal plus accrued interest and re-amortizes the rest over the same months', () => {
    const state = borrowed();
    const loan = structuredClone(state.debt.loans[0]!);
    const q = quotePrepay(state, 1, TERM_LOAN_MIN);
    expect(q.accruedInterest).toBeGreaterThan(0);
    const cash = state.finance.cash;
    const cost = okCost(prepayLoan(state, 1, TERM_LOAN_MIN));
    expect(cost).toBe(TERM_LOAN_MIN + q.accruedInterest);
    expect(cash - state.finance.cash).toBe(cost);
    expect(state.finance.monthToDate).toEqual([
      { day: state.day, category: 'interest', amount: -q.accruedInterest, memo: 'Interest so far, loan 1' },
      { day: state.day, category: 'principal', amount: -TERM_LOAN_MIN, memo: 'Paid back early, loan 1' },
    ]);
    expect(state.debt.loans[0]).toEqual({ ...loan, balance: loan.balance - TERM_LOAN_MIN, payment: q.paymentAfter });
    expect(q.paymentAfter).toBeLessThan(loan.payment);
  });

  it('closes a loan paid in full, frozen or not, and posts no interest on the day it was taken', () => {
    const state = borrowed();
    state.debt.covenant.stage = 'frozen';
    const balance = state.debt.loans[1]!.balance;
    const q = quotePrepay(state, 2, balance);
    expect(okCost(prepayLoan(state, 2, balance))).toBe(balance + q.accruedInterest);
    expect(state.debt.loans.map((l) => l.id)).toEqual([1]);

    const same = trading();
    okCost(takeTermLoan(same, TERM_LOAN_MIN, 5));
    same.finance.monthToDate = [];
    expect(okCost(prepayLoan(same, 1, TERM_LOAN_MIN))).toBe(TERM_LOAN_MIN);
    expect(same.finance.monthToDate.map((e) => e.category)).toEqual(['principal']);
    expect(same.debt.loans).toEqual([]);
    expect(same.debt.nextLoanId).toBe(2);
  });

  it('rejects an unknown loan, odd amounts, more than is owed and too little cash, changing nothing', () => {
    const state = borrowed();
    expectRejected(state, (s) => prepayLoan(s, 7, 1_000), /^There is no open loan #7/);
    expectRejected(state, (s) => prepayLoan(s, Number.NaN, 1_000), /^There is no open loan #NaN/);
    for (const amount of JUNK_AMOUNTS) expectRejected(state, (s) => prepayLoan(s, 1, amount as number), /^Pay back a whole number of dollars/);
    expectRejected(state, (s) => prepayLoan(s, 2, TERM_LOAN_MIN + 1), re(`Loan #2 has only ${formatMoney(TERM_LOAN_MIN)} left to repay`));
    state.finance.cash = TERM_LOAN_MIN;
    expectRejected(state, (s) => prepayLoan(s, 2, TERM_LOAN_MIN), /^Not enough cash: need/);
  });
});

describe('endDebtDay', () => {
  it('adds the end-of-day balance to the dollar-days', () => {
    const state = trading();
    state.debt.credit.balance = 12_000;
    endDebtDay(state);
    endDebtDay(state);
    expect(state.debt.credit.balanceDollarDays).toBe(24_000);
    expect(state.notices).toEqual([]);
  });

  /** Run endDebtDay over the rest of the month; the days a notice was posted, with the estimate taken that morning. */
  function remindersThroughMonth(state: GameState): Array<{ day: number; estimate: number; message: string }> {
    const posted: Array<{ day: number; estimate: number; message: string }> = [];
    const close = nextCloseDay(state);
    for (let day = state.day; day < close; day++) {
      state.day = day;
      const estimate = estimateNextDebtService(state);
      const before = state.notices.length;
      endDebtDay(state);
      for (const n of state.notices.slice(before)) {
        expect(n.kind).toBe('paymentDue');
        posted.push({ day, estimate, message: n.message });
      }
    }
    return posted;
  }

  it('reminds once, PAYMENT_REMINDER_DAYS before a close, when the cash projected at the close is short of the payments due', () => {
    const state = trading();
    state.debt.loans = [makeLoan({ originatedDay: 0 })];
    state.debt.nextLoanId = 2;
    state.finance.cash = 0;
    const close = nextCloseDay(state);
    const probe = structuredClone(state);
    probe.day = close - PAYMENT_REMINDER_DAYS;
    const atClose = estimateCashAtClose(probe);
    const posted = remindersThroughMonth(state);
    expect(posted.map((p) => p.day)).toEqual([close - PAYMENT_REMINDER_DAYS]);
    const date = dateOf(close);
    const due = posted[0]!.estimate;
    expect(posted[0]!.message).toBe(
      `Loan payments of about ${formatMoney(due)} are due at the ${MONTH_ABBR[date.month - 1]} 1 close, ` +
        `and after this month's billing and running costs cash is projected at about ${formatMoney(atClose)} then ($0 today), ` +
        `${formatMoney(due - atClose)} short: take emergency cash or raise cash before then, or you miss the payment: a late fee, and no more borrowing.`,
    );
  });

  it('warns of a default while frozen, and counts today\'s balance once', () => {
    const state = trading();
    state.debt.covenant.stage = 'frozen';
    state.debt.credit.balance = 50_000;
    state.debt.credit.balanceDollarDays = 50_000 * (state.day - monthStartOf(state));
    state.finance.cash = 10;
    const posted = remindersThroughMonth(state);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.message).toMatch(/raise cash before then \(there is no emergency cash left to take\), or the game ends/);
    // The estimate that morning was the whole month's interest at the end-of-day balance.
    const effective = rateOf(state.debt.credit.rate) + PENALTY_STEP_UP_BPS;
    const days = MONTH_LENGTHS[dateOf(posted[0]!.day).month - 1]!;
    expect(posted[0]!.estimate).toBe(Math.round((50_000 * days * effective) / DAY_DIVISOR));
    expect(state.debt.credit.balanceDollarDays).toBe(50_000 * days);
  });

  it('stays quiet with enough cash, with no debt, and once the game is over', () => {
    const state = trading();
    state.debt.loans = [makeLoan({ originatedDay: 0 })];
    state.debt.nextLoanId = 2;
    const probe = structuredClone(state);
    probe.day = nextCloseDay(probe) - PAYMENT_REMINDER_DAYS;
    // Exactly enough left at the close, after the month's running costs.
    state.finance.cash = estimateNextDebtService(probe) + (probe.finance.cash - estimateCashAtClose(probe));
    expect(remindersThroughMonth(state)).toEqual([]);
    state.finance.cash -= 1;
    expect(remindersThroughMonth(structuredClone({ ...state, day: probe.day - 1 }))).toHaveLength(1);

    const none = trading();
    none.finance.cash = -100;
    expect(remindersThroughMonth(none)).toEqual([]);

    const over = trading();
    over.debt.credit.balance = 5_000;
    over.finance.cash = -100;
    over.gameOver = { day: over.day, reason: 'default', message: 'x' };
    over.day = nextCloseDay(over) - PAYMENT_REMINDER_DAYS;
    endDebtDay(over);
    expect(over.debt.credit.balanceDollarDays).toBe(0);
    expect(over.notices).toEqual([]);
  });
});

describe('closing a month with debt from a loaded save', () => {
  /** closeMonth on the 1st after state.day, with a throwaway sales stream. */
  function closeNext(state: GameState): MonthlyReport {
    state.day = nextCloseDay(state);
    return closeMonth(state, 0, new Rng(1));
  }

  function postedWhole(state: GameState, report: MonthlyReport): void {
    for (const total of Object.values(report.totals)) expect(Number.isInteger(total)).toBe(true);
    expect(Number.isInteger(state.finance.cash)).toBe(true);
  }

  it('handles a payment below its interest, a zero rate, a one-month term and a balance above the principal', () => {
    const state = trading();
    state.finance.cash = 1e7;
    state.debt.loans = [
      makeLoan({ id: 1, payment: 1, balance: 80_000, principal: 60_000 }),
      makeLoan({ id: 2, rateBps: 0 }),
      makeLoan({ id: 3, termMonths: 1, monthsLeft: 1, balance: 3_333, principal: 3_333 }),
    ];
    state.debt.nextLoanId = 4;
    const [below, zero] = structuredClone(state.debt.loans);
    const report = closeNext(state);
    postedWhole(state, report);
    // Below its interest: interest only, no principal, a month less to go.
    expect(state.debt.loans[0]).toMatchObject({ id: 1, balance: below!.balance, monthsLeft: below!.monthsLeft - 1 });
    // Zero rate: all principal.
    expect(state.debt.loans[1]).toMatchObject({ id: 2, balance: zero!.balance - zero!.payment });
    // One month: repaid in full and closed.
    expect(state.debt.loans.map((l) => l.id)).toEqual([1, 2]);
    expect(state.notices.filter((n) => n.kind === 'loanPaidOff').map((n) => n.message)).toEqual([expect.stringMatching(/^Loan 3 is paid off/)]);
    expect(report.totals.principal).toBe(-(zero!.payment + 3_333));
  });

  it('cures a stage whose compliant closes already reached the cure count, and rounds a huge balance to whole dollars', () => {
    const state = trading();
    state.finance.cash = 1e13;
    state.debt.covenant = { stage: 'penalty', compliantCloses: COVENANT_CURE_CLOSES + 5 };
    state.debt.credit.balance = 1_000;
    state.debt.credit.balanceDollarDays = 999_999_999_999 * 7 + 3;
    const report = closeNext(state);
    postedWhole(state, report);
    expect(state.debt.covenant).toEqual({ stage: 'warning', compliantCloses: 0 });
    expect(report.debt?.stage).toBe('warning');
  });

  it('charges a line over its limit like any other balance', () => {
    const state = trading();
    state.finance.cash = 1e7;
    const over = creditLimit(state) * 2;
    state.debt.credit.balance = over;
    state.debt.credit.balanceDollarDays = over * (state.day - monthStartOf(state));
    const report = closeNext(state);
    postedWhole(state, report);
    expect(report.debt?.creditBalance).toBe(over);
    expect(report.totals.interest).toBeLessThan(0);
  });
});

describe('frozenReason', () => {
  it('names the limits in the frozen reason', () => {
    const state = trading();
    state.debt.covenant.stage = 'frozen';
    state.debt.credit.balance = 1_000;
    const reason = creditOffer(state).reasons[0]!;
    expect(reason).toBe(frozenReason(state));
    expect(reason).toMatch(/^The bank stopped your borrowing after a failed check or a missed payment/);
    expect(reason).toContain('You can still pay loans back');
  });

  it('says the next close lifts a freeze once nothing is owed', () => {
    const state = trading();
    state.debt.covenant.stage = 'frozen';
    const reason = frozenReason(state);
    const close = dateOf(nextCloseDay(state));
    expect(reason).toMatch(/^The bank stopped your borrowing after a failed check or a missed payment, but you owe nothing now/);
    expect(reason).toContain(`after the next month close (the ${MONTH_ABBR[close.month - 1]} 1 close)`);
    expect(reason).not.toContain(`${COVENANT_CURE_CLOSES} good month close`);
  });
});


describe('round-4 reads (contract)', () => {
  it('previews a draw: the covenants with it, and the reasons drawCredit would give', () => {
    const state = trading();
    const available = creditAvailable(state);
    expect(available).toBeGreaterThan(0);
    const q = quoteDraw(state, available);
    expect(q).toMatchObject({ ok: true, reasons: [], amount: available, cashAfter: state.finance.cash + available });
    expect(q.before).toEqual(covenantMetrics(state));
    expect(q.after.totalDebt).toBe(q.before.totalDebt + available);
    expect(q.after.annualDebtService).toBeGreaterThan(q.before.annualDebtService);
    expect(q.breachesCovenant).toBe(!q.after.compliant);
    expect(q.interestToClose).toBeGreaterThan(0);
    // The reasons are drawCredit's own.
    for (const amount of [available + 1, 0, 1.5]) {
      const quote = quoteDraw(state, amount);
      const result = drawCredit(structuredClone(state), amount);
      expect(quote.ok).toBe(false);
      expect(result.ok).toBe(false);
      expect(quote.reasons[0]).toBe(!result.ok ? result.reason : '');
    }
    state.debt.covenant.stage = 'frozen';
    expect(quoteDraw(state, 1).reasons).toEqual([frozenReason(state)]);
  });

  it('counts the closes left before the bank calls the loans, only while frozen with debt', () => {
    const state = trading();
    expect(closesUntilAcceleration(state)).toBeNull();
    state.debt.covenant.stage = 'frozen';
    expect(closesUntilAcceleration(state)).toBeNull();
    state.debt.credit.balance = 5_000;
    state.debt.frozenCloses = 2;
    expect(closesUntilAcceleration(state)).toBe(FROZEN_ACCELERATION_CLOSES - 2);
    state.debt.acceleration = { day: state.day, closesLeft: 3 };
    expect(closesUntilAcceleration(state)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Round 4, sim-debt: smoothed ARR, the frozen-line sweep, called loans,
// same-month pricing, safe borrowing, funding hints, cures, the sweep estimate
// ---------------------------------------------------------------------------

/** Close the month through finance.closeMonth with `revenue` billed for it (no subscribers: only overhead besides). */
function closeWith(state: GameState, revenue = 0): MonthlyReport {
  state.day = nextCloseDay(state);
  const ended = dateOf(state.day - 1);
  state.sales.month.revenueDollarDays = revenue * (MONTH_LENGTHS[ended.month - 1] as number);
  return closeMonth(state, 0, new Rng(1));
}

/** Notices posted since the notice id `after`, of `kind` (all when omitted). */
function noticesAfter(state: GameState, after: number, kind?: string) {
  return state.notices.filter((n) => n.id > after && (kind === undefined || n.kind === kind));
}

function lastId(state: GameState): number {
  return state.nextNoticeId - 1;
}

describe('smoothed lending ARR', () => {
  it('lifts ARR at most to the cap after a one-month spike, wherever it falls in the window', () => {
    const base = 20_000;
    expect(trailingArr(withRevenue(base, base, base))).toBe(base * 12);
    const cap = Math.round(ARR_SPIKE_CAP * base * 12);
    // The spec's promise: a one-month spike never doubles borrowing capacity.
    expect(ARR_SPIKE_CAP).toBeLessThan(2);
    // A spike of s x lifts the window's mean past the cap once s > n x (cap - 1) + 1.
    const capping = ARR_TRAILING_MONTHS * (ARR_SPIKE_CAP - 1) + 1;
    for (const spike of [capping * 1.1, capping * 2, capping * 10]) {
      for (let at = 0; at < ARR_TRAILING_MONTHS; at++) {
        const months = Array.from({ length: ARR_TRAILING_MONTHS }, (_, i) => (i === at ? Math.round(base * spike) : base));
        const state = withRevenue(...months);
        expect(trailingArr(state), `x${spike} at ${at}`).toBe(cap);
        // Every capacity built on it follows.
        expect(creditLimit(state)).toBe(Math.floor((cap * CREDIT_LIMIT_ARR_MULTIPLE) / LOAN_ROUNDING) * LOAN_ROUNDING);
        expect(covenantMetrics(state).arr).toBe(cap);
      }
    }
  });

  it('leaves equal months and steady growth of a few percent a month unchanged', () => {
    // Growth well inside the cap: a third of its headroom a month.
    const growth = (ARR_SPIKE_CAP - 1) / 3;
    for (const start of [9_000, 25_000, 120_000]) {
      const months = [start, Math.round(start * (1 + growth)), Math.round(start * (1 + growth) * (1 + growth))];
      const window = months.slice(-ARR_TRAILING_MONTHS);
      expect(trailingArr(withRevenue(...months))).toBe(Math.round((window.reduce((a, b) => a + b, 0) * 12) / window.length));
      expect(trailingArr(withRevenue(start, start, start))).toBe(start * 12);
    }
  });

  it('is never negative', () => {
    expect(trailingArr(withRevenue(-5_000, 10_000, 10_000))).toBe(0);
  });
});

describe('the frozen-line sweep (closeDebtMonth)', () => {
  /**
   * A frozen line with a $4,000 balance and two loans, $500,000 in cash, and
   * the month's operating entries posted as closeMonth steps 1-3 would
   * (revenue 30,000, overhead) plus capex, which the sweep ignores.
   */
  /** The fake month's running costs: an amount of the test's own (not the game's overhead). */
  const BOOKED_COSTS = 9_000;
  function frozenBooks(line = 4_000): GameState {
    const state = trading();
    state.finance.cash = 500_000;
    state.debt.covenant.stage = 'frozen';
    state.debt.credit.balance = line;
    state.debt.loans = [
      makeLoan({ id: 1, principal: 60_000, balance: 40_000, rateBps: 800, monthsLeft: 50 }),
      makeLoan({ id: 2, principal: 30_000, balance: 30_000, rateBps: 900, monthsLeft: 60 }),
    ];
    state.debt.nextLoanId = 3;
    state.day = nextCloseDay(state) - 1;
    postEntry(state, 'revenue', 30_000, 'Billing');
    postEntry(state, 'overhead', -BOOKED_COSTS, 'Overhead');
    postEntry(state, 'install', -7_000, 'Installs');
    return state;
  }
  const FLOW = 30_000 - BOOKED_COSTS;

  it('sweeps its share of the month\'s operating cash flow after the debt service: the line first, then loans by id, re-amortized', () => {
    const state = frozenBooks();
    const before = structuredClone(state.debt.loans);
    const lastDay = state.day;
    const label = `${MONTH_ABBR[dateOf(lastDay).month - 1]} ${dateOf(lastDay).year}`;
    const mark = state.finance.monthToDate.length;
    const close = closeDebtMonth(state, lastDay);
    expect(close.missed).toBe(false);
    const sweep = Math.round(FROZEN_SWEEP_SHARE * FLOW);
    expect(sweep).toBeGreaterThan(4_000);
    expect(close.sweep).toBe(sweep);
    expect(close.sweptFrom).toBe(FLOW);
    const posted = state.finance.monthToDate.slice(mark);
    const sweptEntry = posted.at(-1)!;
    expect(sweptEntry).toEqual({
      day: lastDay,
      category: 'principal',
      amount: -sweep,
      memo: `Spare cash the bank took for ${label}: emergency cash ${formatMoney(4_000)}, loan 1 ${formatMoney(sweep - 4_000)}`,
    });
    // Scheduled principal plus the sweep.
    const scheduled = posted.filter((e) => e.category === 'principal' && e !== sweptEntry).reduce((a, e) => a - e.amount, 0);
    expect(close.principalPaid).toBe(scheduled + sweep);
    expect(state.debt.credit.balance).toBe(0);
    const loan1 = state.debt.loans[0]!;
    const regular1 = before[0]!.payment - Math.round((before[0]!.balance * (before[0]!.rateBps + PENALTY_STEP_UP_BPS)) / 120_000);
    expect(loan1.balance).toBe(before[0]!.balance - regular1 - (sweep - 4_000));
    expect(loan1.monthsLeft).toBe(before[0]!.monthsLeft - 1);
    expect(loan1.payment).toBe(levelPayment(loan1.balance, loan1.rateBps + PENALTY_STEP_UP_BPS, loan1.monthsLeft));
    // Loan #2 kept its schedule.
    expect(state.debt.loans[1]!.payment).toBe(before[1]!.payment);
    expect(close.swept).toEqual([
      { loan: null, amount: 4_000 },
      { loan: 1, amount: sweep - 4_000 },
    ]);
  });

  it('never takes cash below the reserve, nor more than is owed (removing what it pays off)', () => {
    const tight = frozenBooks();
    tight.finance.cash = FROZEN_SWEEP_RESERVE + 1_234;
    const cashBefore = tight.finance.cash;
    const close = closeDebtMonth(tight, tight.day);
    expect(close.sweep).toBe(Math.max(0, cashBefore - close.due - FROZEN_SWEEP_RESERVE));
    expect(tight.finance.cash).toBe(Math.min(cashBefore - close.due, FROZEN_SWEEP_RESERVE));

    const small = frozenBooks(1_000);
    small.debt.loans = [makeLoan({ id: 3, principal: 2_000, balance: 2_000, monthsLeft: 30 })];
    const owedAfterService = () => totalDebt(small);
    const c = closeDebtMonth(small, small.day);
    expect(c.sweep).toBeGreaterThan(0);
    expect(owedAfterService()).toBe(0);
    expect(small.debt.loans).toEqual([]);
    expect(c.paidOff).toEqual([3]);
    expect(c.sweep).toBeLessThan(Math.round(FROZEN_SWEEP_SHARE * FLOW));
  });

  it('sweeps nothing when the close began unfrozen, the month burned cash, nothing is owed or the payment was missed', () => {
    const penalty = frozenBooks();
    penalty.debt.covenant.stage = 'penalty';
    expect(closeDebtMonth(penalty, penalty.day).sweep).toBe(0);

    const burning = frozenBooks();
    postEntry(burning, 'marketing', -FLOW - 1, 'Marketing');
    expect(closeDebtMonth(burning, burning.day).sweep).toBe(0);

    const missed = frozenBooks();
    missed.finance.cash = 10;
    const close = closeDebtMonth(missed, missed.day);
    expect(close).toMatchObject({ missed: true, defaulted: true, sweep: 0 });

    const none = trading();
    none.debt.covenant.stage = 'frozen';
    postEntry(none, 'revenue', 30_000, 'Billing');
    expect(closeDebtMonth(none, nextCloseDay(none) - 1)).toMatchObject({ due: 0, sweep: 0 });
  });

  it('is in the ended month\'s principal and is announced, with the countdown, through a real close', () => {
    const state = trading();
    state.finance.cash = 500_000;
    state.debt.covenant.stage = 'frozen';
    state.debt.frozenCloses = 1;
    state.debt.credit.balance = 80_000;
    const mark = lastId(state);
    // The close's running costs: the overhead's fixed lines (no plant, no customers: the base).
    const fixed = fixedOverheadLines(state);
    const report = closeWith(state, 30_000);
    const sweep = report.debt!.sweep!;
    expect(sweep).toBe(Math.round(FROZEN_SWEEP_SHARE * (30_000 - fixed.base - fixed.perPlant)));
    expect(report.totals.principal).toBe(-sweep);
    expect(state.debt.credit.balance).toBe(80_000 - sweep);
    const notice = noticesAfter(state, mark, 'debtSwept')[0]!;
    expect(notice.message).toContain(formatMoney(sweep));
    expect(notice.message).toContain(`${FROZEN_ACCELERATION_CLOSES - 2} more closes like this and the bank asks for every loan back`);
    expect(notice.message).toContain(`${COVENANT_CURE_CLOSES} good month closes in a row`);
  });

  it('is estimated exactly on the month\'s last day', () => {
    const state = trading();
    state.finance.cash = 300_000;
    state.debt.covenant.stage = 'frozen';
    state.debt.credit.balance = 60_000;
    state.debt.loans = [makeLoan({ id: 1, balance: 50_000, monthsLeft: 40 })];
    state.debt.nextLoanId = 2;
    state.day = nextCloseDay(state) - 1;
    const ended = dateOf(state.day);
    state.sales.month.revenueDollarDays = 28_000 * (MONTH_LENGTHS[ended.month - 1] as number);
    postEntry(state, 'repair', -1_500, 'Storm repairs');
    const estimate = estimateSweep(state);
    expect(estimate).toBeGreaterThan(0);
    const report = closeWith(state, 28_000);
    expect(report.debt!.sweep).toBe(estimate);
    // Not frozen, or nothing owed: nothing to estimate.
    const open = trading();
    open.debt.credit.balance = 5_000;
    expect(estimateSweep(open)).toBe(0);
    const clear = trading();
    clear.debt.covenant.stage = 'frozen';
    expect(estimateSweep(clear)).toBe(0);
  });
});

describe('called loans (acceleration)', () => {
  /** Frozen one close short of the call, owing a line and two loans, with plenty of cash and revenue. */
  function nearCall(): GameState {
    const state = trading();
    state.finance.cash = 2_000_000;
    state.debt.covenant.stage = 'frozen';
    state.debt.frozenCloses = FROZEN_ACCELERATION_CLOSES - 1;
    state.debt.credit.balance = 90_000;
    state.debt.loans = [
      makeLoan({ id: 1, principal: 200_000, balance: 150_000, rateBps: 800, monthsLeft: 40 }),
      makeLoan({ id: 2, principal: 20_000, balance: 1_500, rateBps: 700, monthsLeft: 2 }),
    ];
    state.debt.nextLoanId = 3;
    return state;
  }

  it(`calls the loans at ${FROZEN_ACCELERATION_CLOSES} frozen closes in a row, then everything falls due over the closes left`, () => {
    const state = nearCall();
    const mark = lastId(state);
    // A burning month: no sweep, so the call alone is tested.
    const report = closeWith(state, 0);
    expect(state.debt.frozenCloses).toBe(FROZEN_ACCELERATION_CLOSES);
    expect(state.debt.acceleration).toEqual({ day: state.day, closesLeft: ACCELERATION_CLOSES });
    expect(report.debt).toMatchObject({ frozenCloses: FROZEN_ACCELERATION_CLOSES, accelerationClosesLeft: ACCELERATION_CLOSES, sweep: 0 });
    for (const loan of state.debt.loans) {
      expect(loan.monthsLeft).toBeLessThanOrEqual(ACCELERATION_CLOSES);
      expect(loan.payment).toBe(levelPayment(loan.balance, loan.rateBps + PENALTY_STEP_UP_BPS, loan.monthsLeft));
    }
    const called = noticesAfter(state, mark, 'loansCalled');
    expect(called).toHaveLength(1);
    const schedule = acceleratedSchedule(state);
    expect(schedule.length).toBeLessThanOrEqual(ACCELERATION_CLOSES);
    expect(schedule.reduce((a, b) => a + b, 0)).toBeGreaterThan(totalDebt(state));
    expect(called[0]!.message).toContain(formatMoney(totalDebt(state)));
    for (const amount of schedule) expect(called[0]!.message).toContain(formatMoney(amount));
    // No new borrowing once called; repaying still works.
    expect(creditAvailable(state)).toBe(0);
    expect(termCapacity(state)).toBe(0);
    expect(closesUntilAcceleration(state)).toBeNull();
    // The annual debt service and the next payment count what falls due.
    expect(annualDebtService(state)).toBe(schedule.reduce((a, b) => a + b, 0));

    for (let k = ACCELERATION_CLOSES; k >= 1 && totalDebt(state) > 0; k--) {
      expect(state.debt.acceleration?.closesLeft).toBe(k);
      const line = state.debt.credit.balance;
      // The next payment estimate counts the line's called principal.
      const probe = structuredClone(state);
      probe.day = nextCloseDay(probe) - 1;
      const expectedLine = calledLinePrincipal(line, k);
      expect(expectedLine).toBe(k === 1 ? line : Math.ceil(line / k));
      const estimate = estimateNextDebtService(probe);
      // The tick that closes the month first holds the last day's balance.
      endDebtDay(probe);
      const close = closeDebtMonth(probe, probe.day);
      expect(close.due).toBe(estimate);
      const r = closeWith(state, 0);
      expect(r.debt?.missedPayment).toBe(false);
      if (expectedLine > 0) {
        expect(state.finance.reports.at(-1)!.totals.principal).toBeLessThan(0);
        expect(state.debt.credit.balance).toBe(line - expectedLine);
      }
    }
    expect(totalDebt(state)).toBe(0);
    expect(state.debt.acceleration).toBeNull();
    expect(state.debt.covenant.stage).toBe('compliant');
    expect(state.debt.frozenCloses).toBe(0);
    expect(state.gameOver).toBeNull();
  });

  it('is a default when what falls due cannot be paid, whatever the stage, naming the called loans', () => {
    for (const stage of ['frozen', 'penalty'] as CovenantStage[]) {
      const state = nearCall();
      state.debt.covenant.stage = stage;
      state.debt.acceleration = { day: 0, closesLeft: 2 };
      state.finance.cash = 1_000;
      closeWith(state, 0);
      expect(state.gameOver?.reason, stage).toBe('default');
      expect(state.gameOver?.message).toMatch(/^The bank asked for every loan back/);
      expect(state.gameOver?.message).toContain('loan 1');
      expect(state.finance.reports.at(-1)!.totals.interest ?? 0).toBe(0);
    }
  });

  it('survives a covenant cure, counting down until everything is repaid', () => {
    const state = trading();
    state.finance.cash = 1_000_000;
    state.debt.covenant = { stage: 'frozen', compliantCloses: COVENANT_CURE_CLOSES - 1 };
    state.debt.frozenCloses = FROZEN_ACCELERATION_CLOSES + 1;
    state.debt.acceleration = { day: 0, closesLeft: ACCELERATION_CLOSES };
    state.debt.credit.balance = 30_000;
    closeWith(state, 25_000);
    expect(totalDebt(state)).toBeGreaterThan(0);
    // Compliant: the freeze steps down, the call stays.
    expect(state.debt.covenant.stage).toBe('penalty');
    expect(state.debt.frozenCloses).toBe(0);
    expect(state.debt.acceleration?.closesLeft).toBe(ACCELERATION_CLOSES - 1);
    expect(creditAvailable(state)).toBe(0);
    expect(quoteTermLoan(state, TERM_LOAN_MIN, 5).reasons[0]).toMatch(/^No new borrowing: the bank has asked for every loan back/);
    expect(drawCredit(structuredClone(state), 1)).toEqual({ ok: false, reason: quoteDraw(state, 1).reasons[0] });
    while (totalDebt(state) > 0) closeWith(state, 25_000);
    expect(state.debt.acceleration).toBeNull();
  });

  it(`warns at the frozen closes that leave 1..${ACCELERATION_WARNING_CLOSES} before the call, with advice that can still work`, () => {
    const state = trading();
    state.finance.cash = 5_000_000;
    state.debt.covenant.stage = 'frozen';
    state.debt.credit.balance = 2_000_000;
    const warnedAt: number[] = [];
    const messages: string[] = [];
    for (let close = 1; close <= FROZEN_ACCELERATION_CLOSES; close++) {
      const mark = lastId(state);
      closeWith(state, 0);
      expect(state.debt.frozenCloses).toBe(close);
      const warnings = noticesAfter(state, mark, 'accelerationWarning');
      if (warnings.length > 0) {
        warnedAt.push(close);
        messages.push(warnings[0]!.message);
      }
      expect(noticesAfter(state, mark, 'loansCalled').length).toBe(close === FROZEN_ACCELERATION_CLOSES ? 1 : 0);
    }
    const expected: number[] = [];
    for (let left = ACCELERATION_WARNING_CLOSES; left >= 1; left--) expected.push(FROZEN_ACCELERATION_CLOSES - left);
    expect(warnedAt).toEqual(expected);
    // With fewer closes left than a cure needs, only repaying everything stops the call.
    for (const [i, message] of messages.entries()) {
      const left = ACCELERATION_WARNING_CLOSES - i;
      if (left < COVENANT_CURE_CLOSES) expect(message).toContain('only repaying everything you owe');
      else expect(message).toContain('would stop it in time');
    }
  });

  it('reminds of a payment that falls due once called, as a default', () => {
    const state = nearCall();
    state.debt.acceleration = { day: 0, closesLeft: 2 };
    state.finance.cash = 5_000;
    state.day = nextCloseDay(state) - PAYMENT_REMINDER_DAYS;
    endDebtDay(state);
    const notice = state.notices.at(-1)!;
    expect(notice.kind).toBe('paymentDue');
    expect(notice.message).toContain('the game ends: the bank has asked for every loan back');
    // The amount reminded includes the line's called principal.
    expect(estimateNextDebtService(state)).toBeGreaterThan(calledLinePrincipal(state.debt.credit.balance, 2));
  });

  it('applies the call to a loaded save whose loans run past the closes left', () => {
    const state = nearCall();
    state.debt.acceleration = { day: 0, closesLeft: 1 };
    state.debt.frozenCloses = FROZEN_ACCELERATION_CLOSES + 3;
    closeWith(state, 0);
    expect(state.gameOver).toBeNull();
    expect(totalDebt(state)).toBe(0);
    expect(state.debt.acceleration).toBeNull();
  });
});

describe('same-month term loans are priced together', () => {
  /** A slice small enough to price below the leverage band the two slices together reach. */
  const FIRST = 500_000;
  const SECOND = 300_000;

  it.each(TERM_LOAN_YEARS.map((y) => [y]))('two %i-year slices end at the rate and payments of one loan of the sum', (years) => {
    const one = trading();
    const two = trading();
    expect(FIRST + SECOND).toBeLessThanOrEqual(termCapacity(one));
    const whole = quoteTermLoan(one, FIRST + SECOND, years as TermYears);
    okCost(takeTermLoan(one, FIRST + SECOND, years as TermYears));

    const firstQuote = quoteTermLoan(two, FIRST, years as TermYears);
    expect(firstQuote.repriced).toEqual([]);
    okCost(takeTermLoan(two, FIRST, years as TermYears));
    const second = quoteTermLoan(two, SECOND, years as TermYears);
    // The slices really are priced in different leverage bands alone.
    expect(firstQuote.rate.rateBps).toBeLessThan(whole.rate.rateBps);
    expect(second.rate.rateBps).toBe(whole.rate.rateBps);
    expect(second.repriced).toEqual([
      {
        loan: 1,
        rateBps: firstQuote.rate.rateBps,
        rateBpsAfter: whole.rate.rateBps,
        payment: firstQuote.payment,
        paymentAfter: levelPayment(FIRST, whole.rate.effectiveRateBps, years * 12),
      },
    ]);
    okCost(takeTermLoan(two, SECOND, years as TermYears));
    expect(two.debt.loans.map((l) => l.rateBps)).toEqual([whole.rate.rateBps, whole.rate.rateBps]);
    const slices = two.debt.loans[0]!.payment + two.debt.loans[1]!.payment;
    expect(slices - one.debt.loans[0]!.payment).toBeGreaterThanOrEqual(0);
    expect(slices - one.debt.loans[0]!.payment).toBeLessThanOrEqual(1);
    // The quote's covenants counted the re-pricing exactly.
    expect(covenantMetrics(two)).toEqual(second.after);
    expect(two.finance.monthToDate.at(-1)!.memo).toBe(
      `Term loan #2: ${years} years at ${formatRateBps(whole.rate.rateBps)}; loan #1 to ${formatRateBps(whole.rate.rateBps)} taken this month re-priced: same-month loans are priced together`,
    );
  });

  it('re-prices nothing taken in an earlier month', () => {
    const state = trading();
    okCost(takeTermLoan(state, FIRST, 5));
    state.day = nextCloseDay(state) + 3;
    const q = quoteTermLoan(state, SECOND, 5);
    expect(q.repriced).toEqual([]);
    okCost(takeTermLoan(state, SECOND, 5));
    expect(state.debt.loans[0]!.rateBps).not.toBe(state.debt.loans[1]!.rateBps);
  });
});

describe('maxSafeTermLoan', () => {
  /** Costs that make the coverage test bind well inside term capacity. */
  const COSTS = 20_000;

  it.each(TERM_LOAN_YEARS.map((y) => [y]))('is the largest covenant-safe %i-year amount, and the quote\'s default', (years) => {
    const state = trading(COSTS);
    const capacity = termCapacity(state);
    const safe = maxSafeTermLoan(state, years as TermYears);
    expect(safe % LOAN_ROUNDING).toBe(0);
    expect(safe).toBeGreaterThanOrEqual(TERM_LOAN_MIN);
    expect(safe).toBeLessThan(capacity);
    expect(quoteTermLoan(state, safe, years as TermYears).after.compliant).toBe(true);
    expect(quoteTermLoan(state, safe + LOAN_ROUNDING, years as TermYears).after.compliant).toBe(false);
    expect(quoteTermLoan(state, TERM_LOAN_MIN, years as TermYears).safeMaxAmount).toBe(safe);
    expect(quoteTermLoan(state, capacity, years as TermYears).safeMaxAmount).toBe(safe);
  });

  it('is capacity when nothing breaches, counts same-month re-pricing, and is 0 when frozen, without room or when the smallest loan breaches', () => {
    const roomy = trading();
    expect(maxSafeTermLoan(roomy, 7)).toBe(termCapacity(roomy));

    const sameMonth = trading(COSTS);
    okCost(takeTermLoan(sameMonth, TERM_LOAN_MIN * 10, 7));
    const safe = maxSafeTermLoan(sameMonth, 7);
    expect(safe).toBeGreaterThan(0);
    expect(quoteTermLoan(sameMonth, safe, 7).after.compliant).toBe(true);
    if (safe + LOAN_ROUNDING <= termCapacity(sameMonth)) expect(quoteTermLoan(sameMonth, safe + LOAN_ROUNDING, 7).after.compliant).toBe(false);

    const frozen = trading();
    frozen.debt.covenant.stage = 'frozen';
    expect(maxSafeTermLoan(frozen, 5)).toBe(0);
    expect(maxSafeTermLoan(makeTestState(), 5)).toBe(0);
    const loaded = trading(COSTS);
    loaded.debt.credit.balance = covenantMetrics(loaded).underwritingCashFlow * COVENANT_MAX_LEVERAGE;
    expect(quoteTermLoan(loaded, TERM_LOAN_MIN, 5).after.compliant).toBe(false);
    expect(maxSafeTermLoan(loaded, 5)).toBe(0);
    expect(maxSafeTermLoan(roomy, 6 as TermYears)).toBe(0);
  });
});

describe('covenant headroom (round 4b)', () => {
  const COSTS = 20_000;
  const H = 0.15;

  it('covenantsWithin is m.compliant at 0 and tighter with headroom', () => {
    const state = trading(COSTS);
    for (const amount of [TERM_LOAN_MIN, maxSafeTermLoan(state, 7), termCapacity(state)]) {
      const after = quoteTermLoan(state, amount, 7).after;
      expect(covenantsWithin(after, 0)).toBe(after.compliant);
      if (covenantsWithin(after, H)) expect(after.compliant).toBe(true);
    }
    const none = covenantMetrics(trading());
    expect(covenantsWithin(none, H)).toBe(true);
  });

  it('maxSafeTermLoan with headroom stays that far inside both limits, and is no more than without it', () => {
    const state = trading(COSTS);
    const plain = maxSafeTermLoan(state, 7);
    const roomy = maxSafeTermLoan(state, 7, H);
    expect(roomy).toBeLessThan(plain);
    expect(roomy % LOAN_ROUNDING).toBe(0);
    if (roomy >= TERM_LOAN_MIN) {
      const after = quoteTermLoan(state, roomy, 7).after;
      expect(after.leverage).not.toBeNull();
      expect(after.leverage!).toBeLessThanOrEqual(COVENANT_MAX_LEVERAGE * (1 - H));
      if (after.coverage !== null) expect(after.coverage).toBeGreaterThanOrEqual(COVENANT_MIN_COVERAGE * (1 + H));
      expect(covenantsWithin(quoteTermLoan(state, roomy + LOAN_ROUNDING, 7).after, H)).toBe(false);
    }
    expect(maxSafeTermLoan(state, 7, 0)).toBe(plain);
  });

  it('fundingHint with headroom only suggests financing that keeps it', () => {
    const state = trading();
    state.finance.cash = 50_000;
    const years = TERM_LOAN_YEARS.at(-1) as TermYears;
    const cost = 50_000 + creditAvailable(state) * 2;
    const hint = fundingHint(state, cost, H);
    if (hint.kind === 'term') expect(covenantsWithin(quoteTermLoan(state, hint.termLoan, years).after, H)).toBe(true);
    if (hint.kind === 'draw') expect(covenantsWithin(quoteDraw(state, hint.draw).after, H)).toBe(true);
    expect(fundingHint(state, cost, 0)).toEqual(fundingHint(state, cost));
  });
});

describe('fundingHint', () => {
  function cushionOf(state: GameState): number {
    return FUNDING_CUSHION_MONTHS * fixedCostsPerMonth(state) + estimateNextDebtService(state);
  }

  it('says cash when cash covers the cost and the cushion', () => {
    const state = trading();
    state.sales.marketingPerMonth = 3_000;
    state.debt.credit.balance = 10_000;
    const cushion = cushionOf(state);
    state.finance.cash = 100_000 + cushion;
    expect(fundingHint(state, 100_000)).toEqual({ cost: 100_000, cushion, shortfall: 0, kind: 'cash', draw: 0, termLoan: 0, termYears: TERM_LOAN_YEARS.at(-1) });
  });

  it('suggests a covenant-safe draw that keeps the cushion, even when cash alone covers the cost', () => {
    const state = trading();
    const cushion = cushionOf(state);
    for (const cash of [50_000, 100_000 + cushion - 1]) {
      state.finance.cash = cash;
      const hint = fundingHint(state, 100_000);
      expect(hint.kind).toBe('draw');
      expect(hint.shortfall).toBe(100_000 + cushion - cash);
      expect(hint.draw % LOAN_ROUNDING).toBe(0);
      expect(hint.draw).toBeGreaterThanOrEqual(hint.shortfall);
      expect(hint.draw - hint.shortfall).toBeLessThan(LOAN_ROUNDING);
      expect(quoteDraw(state, hint.draw).after.compliant).toBe(true);
      expect(cash + hint.draw - 100_000).toBeGreaterThanOrEqual(cushion);
    }
  });

  it('turns to a term loan of the longest term when the line cannot cover it, then to both, then says short', () => {
    const state = trading();
    state.finance.cash = 50_000;
    const available = creditAvailable(state);
    const years = TERM_LOAN_YEARS.at(-1) as TermYears;
    const cost = 50_000 + available * 2;
    const term = fundingHint(state, cost);
    expect(term.kind).toBe('term');
    expect(term.termYears).toBe(years);
    expect(term.draw).toBe(0);
    expect(term.termLoan).toBeGreaterThanOrEqual(term.shortfall);
    expect(term.termLoan % LOAN_ROUNDING).toBe(0);
    expect(quoteTermLoan(state, term.termLoan, years).after.compliant).toBe(true);

    // More than the loan capacity: the line and a loan together, safe together.
    const capacity = termCapacity(state);
    const both = fundingHint(state, 50_000 + capacity + Math.floor(available / 2));
    expect(both.kind).toBe('drawAndTerm');
    expect(both.draw).toBeGreaterThan(0);
    expect(both.draw + both.termLoan).toBeGreaterThanOrEqual(both.shortfall);
    const after = structuredClone(state);
    okCost(drawCredit(after, both.draw));
    expect(quoteTermLoan(after, both.termLoan, years)).toMatchObject({ ok: true, breachesCovenant: false });

    // More than everything: the most there is, safe.
    const short = fundingHint(state, 50_000 + capacity + available * 3);
    expect(short.kind).toBe('short');
    expect(short.draw + short.termLoan).toBeLessThan(short.shortfall);
    expect(short.draw + short.termLoan).toBeGreaterThan(0);

    // Frozen: nothing to borrow.
    state.debt.covenant.stage = 'frozen';
    state.debt.credit.balance = 1_000;
    expect(fundingHint(state, cost)).toMatchObject({ kind: 'short', draw: 0, termLoan: 0 });
  });

  it('never suggests a draw that breaches a covenant', () => {
    const state = trading(20_000);
    const uw = covenantMetrics(state).underwritingCashFlow;
    state.debt.credit.balance = Math.floor(uw * COVENANT_MAX_LEVERAGE) - 2 * LOAN_ROUNDING;
    state.finance.cash = 0;
    const hint = fundingHint(state, 5 * LOAN_ROUNDING);
    if (hint.draw > 0) expect(quoteDraw(state, hint.draw).after.compliant).toBe(true);
    expect(hint.kind).toBe('short');
  });

  it('never throws for junk costs', () => {
    const state = trading();
    for (const junk of JUNK_AMOUNTS) expect(() => fundingHint(state, junk as number)).not.toThrow();
  });
});

describe('cureOptions', () => {
  /** A leverage breach on the line: trailing cash flow covers a fraction of what is owed. */
  function breached(): GameState {
    const state = trading(20_000);
    state.finance.cash = 2_000_000;
    const uw = covenantMetrics(state).underwritingCashFlow;
    state.debt.credit.balance = Math.round(uw * (COVENANT_MAX_LEVERAGE - 1));
    state.debt.loans = [
      makeLoan({ id: 1, balance: Math.round(uw * 0.6), principal: Math.round(uw * 0.6), rateBps: 750 }),
      makeLoan({ id: 2, balance: Math.round(uw * 0.8), principal: Math.round(uw * 0.8), rateBps: 950 }),
    ];
    state.debt.nextLoanId = 3;
    expect(covenantMetrics(state).compliant).toBe(false);
    return state;
  }

  function keep(state: GameState): number {
    return estimateNextDebtService(state) + FUNDING_CUSHION_MONTHS * fixedCostsPerMonth(state);
  }

  it('is empty with no debt or when the covenants pass', () => {
    expect(cureOptions(trading())).toEqual([]);
    const fine = trading();
    fine.debt.credit.balance = 10_000;
    expect(cureOptions(fine)).toEqual([]);
  });

  it('offers the smallest repayment that cures, the line first, then loans by rate, each verified by doing it', () => {
    const state = breached();
    const options = cureOptions(state);
    expect(options.length).toBeGreaterThan(0);
    expect(options[0]!.kind).toBe('repayCredit');
    const loanOrder = options.filter((o) => o.kind === 'prepayLoan').map((o) => o.loan);
    expect(loanOrder).toEqual([...loanOrder].sort((a, b) => state.debt.loans.find((l) => l.id === b)!.rateBps - state.debt.loans.find((l) => l.id === a)!.rateBps));
    for (const option of options) {
      const done = structuredClone(state);
      const run = (s: GameState, amount: number): CommandResult =>
        option.kind === 'repayCredit' ? repayCredit(s, amount) : prepayLoan(s, option.loan!, amount);
      okCost(run(done, option.amount));
      expect(covenantMetrics(done)).toEqual(option.after);
      expect(option.after.compliant).toBe(true);
      expect(done.finance.cash).toBe(option.cashAfter);
      expect(done.finance.cash).toBeGreaterThanOrEqual(keep(done));
      expect(option.amount % LOAN_ROUNDING === 0 || option.amount === (option.kind === 'repayCredit' ? state.debt.credit.balance : state.debt.loans.find((l) => l.id === option.loan)!.balance)).toBe(true);
      // One step less does not cure.
      if (option.amount > LOAN_ROUNDING) {
        const less = structuredClone(state);
        const amount = option.amount % LOAN_ROUNDING === 0 ? option.amount - LOAN_ROUNDING : Math.floor(option.amount / LOAN_ROUNDING) * LOAN_ROUNDING;
        okCost(run(less, amount));
        expect(covenantMetrics(less).compliant).toBe(false);
      }
      expect(option.text).toContain("at today's figures");
      expect(option.text).toContain(formatMoney(option.amount));
    }
  });

  it('offers nothing that would leave too little cash, and then the operating cash flow that would cure it', () => {
    const state = breached();
    state.finance.cash = keep(state) + LOAN_ROUNDING;
    const options = cureOptions(state);
    expect(options).toHaveLength(1);
    const grow = options[0]!;
    expect(grow).toMatchObject({ kind: 'grow', loan: null, cashAfter: state.finance.cash });
    expect(grow.amount % LOAN_ROUNDING).toBe(0);
    const pro = (amount: number) => covenantMetrics(state, { addDebt: 0, addAnnualDebtService: 0, addAnnualOperatingCashFlow: amount });
    expect(pro(grow.amount)).toEqual(grow.after);
    expect(grow.after.compliant).toBe(true);
    expect(pro(grow.amount - LOAN_ROUNDING).compliant).toBe(false);
    expect(grow.text).toMatch(/^No single repayment fixes it: about \$[\d,]+ a year more profit/);
    expect(grow.text).toContain("at today's figures");
  });
});
