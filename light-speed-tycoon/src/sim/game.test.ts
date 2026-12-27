import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_LEVELS,
  GRANDFATHER_MONTHS_MAX,
  CABINET_CONSTRUCT_DAYS,
  CABINET_COST,
  CABINET_START_SPLITTERS,
  CABINET_PERMIT_DAYS,
  INSOLVENCY_GRACE_MONTHS,
  MARKETING_DEFAULT_PER_MONTH,
  MARKETING_MAX_PER_MONTH,
  OLT_START_CARDS,
  OLT_START_PON_PORTS,
  PERMIT_DAYS_MAX,
  PERMIT_DAYS_MIN,
  PERMITTING_CANCEL_REFUND,
  POLE_RENT_PER_POLE_PER_MONTH,
  SPLITTER_COST,
  START_CASH,
  STORM_START_DAY,
  TERM_LOAN_MIN,
} from './balance';
import { newAdvisorState } from './advisor';
import { newTeam } from './tracks';
import { dayOf, MONTH_LENGTHS } from './calendar';
import { generateCity } from './citygen';
import { COMPANY_NAME_MAX, defaultCompanyName } from './company';
import { newDebt, rateOf } from './debt';
import { applyCommand, newGame, runDays, tick } from './game';
import { newInvestor } from './investor';
import { newMarketing } from './marketing';
import { getService, layCable, quoteCable } from './network';
import { deriveSeed, Rng, withRng } from './rng';
import { hashState } from './save';
import { defaultPricing, newSales, stepSales } from './sales';
import { addLivePlant, makeGridCity, noDebtStats, quietCustomerStats, quietOpsStats } from './testing/fixtures';
import { AWARENESS_PPM, newCustomers, stepCustomers } from './customers';
import { overheadTotal } from './overhead';
import { newWeather } from './weather';
import type { City, Command, GameState, MonthlyReport } from './types';

// Default grid: 3x2 blocks of 4x2 cells, CO at node 0. Horizontal segments
// 0..8 are 240 ft with four homes fronting each of 0..5 from below or above;
// vertical segments 9..16 are 120 ft with no frontage.
// Cable prices come from quoteCable, never literals, so the cost model can change.
const CABINET_PRICE = CABINET_COST + SPLITTER_COST;

function game(city: City = makeGridCity()): GameState {
  return newGame(42, { city });
}

/** Game day on which a report's month was closed (the 1st of the next month). */
function closedOn(report: MonthlyReport): number {
  return dayOf({ year: report.year, month: report.month, day: 1 }) + (MONTH_LENGTHS[report.month - 1] as number);
}

describe('newGame: company and difficulty (round 4b)', () => {
  it('starts every difficulty with its own starting cash, its investor and nothing else different', () => {
    const city = makeGridCity();
    const base = newGame(42, { city });
    expect(base.company).toEqual({ name: defaultCompanyName(city.name), difficulty: DEFAULT_DIFFICULTY });
    expect(base.finance.cash).toBe(START_CASH);
    for (const level of DIFFICULTY_LEVELS) {
      const state = newGame(42, { city, difficulty: level.id });
      expect(state.company.difficulty).toBe(level.id);
      expect(state.finance.cash).toBe(level.startCash);
      expect(state.investor).toEqual(newInvestor(level.id));
      // Only the cash, whose it is, and the difficulty on record differ: the same seed replays the same town and streams.
      expect({ ...state, company: base.company, investor: base.investor, finance: { ...state.finance, cash: START_CASH } }).toEqual(base);
    }
  });

  it('lists four levels, easiest first, with Seed round at START_CASH', () => {
    expect(DIFFICULTY_LEVELS.map((l) => l.id)).toEqual(['angel', 'seed', 'bootstrapped', 'shoestring']);
    expect(DIFFICULTY_LEVELS.find((l) => l.id === DEFAULT_DIFFICULTY)?.startCash).toBe(START_CASH);
    for (let i = 1; i < DIFFICULTY_LEVELS.length; i++) {
      expect(DIFFICULTY_LEVELS[i]!.startCash).toBeLessThan(DIFFICULTY_LEVELS[i - 1]!.startCash);
    }
  });

  it('keeps the chosen company name, normalized', () => {
    const state = newGame(42, { city: makeGridCity(), companyName: '  Otter   Junction Fiber ' });
    expect(state.company.name).toBe('Otter Junction Fiber');
  });

  it('refuses a bad name or an unknown difficulty', () => {
    const city = makeGridCity();
    expect(() => newGame(42, { city, companyName: '   ' })).toThrow(RangeError);
    expect(() => newGame(42, { city, companyName: 'x'.repeat(COMPANY_NAME_MAX + 1) })).toThrow(RangeError);
    expect(() => newGame(42, { city, difficulty: 'nightmare' as never })).toThrow(RangeError);
  });

  it('replays one seed and difficulty identically', () => {
    const run = () => {
      const state = newGame(9, { city: makeGridCity(), difficulty: 'shoestring', companyName: 'Wren Light & Wire' });
      applyCommand(state, { type: 'placeCabinet', node: 0 });
      applyCommand(state, { type: 'layCable', segments: [0, 1], method: 'aerial' });
      runDays(state, 120);
      return hashState(state);
    };
    expect(run()).toBe(run());
  });
});

describe('round 4b commands: field types', () => {
  it('rejects malformed answerIncumbent, snoozeAdvice and noteAdviceShown without touching the game', () => {
    const state = game();
    const before = JSON.stringify(state);
    const bad: unknown[] = [
      { type: 'answerIncumbent' },
      { type: 'answerIncumbent', cabinet: '1' },
      { type: 'snoozeAdvice' },
      { type: 'snoozeAdvice', key: 7 },
      { type: 'noteAdviceShown' },
      { type: 'noteAdviceShown', keys: 'expand' },
      { type: 'noteAdviceShown', keys: [1] },
    ];
    for (const cmd of bad) expect(applyCommand(state, cmd as Command).ok).toBe(false);
    expect(JSON.stringify(state)).toBe(before);
  });

  it('records the suggestions a briefing showed, for free', () => {
    const state = game();
    expect(applyCommand(state, { type: 'noteAdviceShown', keys: ['expand:node:3', 'cashRunway'] })).toEqual({ ok: true, cost: 0 });
    expect(state.advisor.shown.map((e) => e.key)).toEqual(['cashRunway', 'expand:node:3']);
  });
});

describe('round 4c/4d commands: dispatch', () => {
  /** A lit grid with subscribers and cash to spare. */
  function lit(): GameState {
    const state = game();
    addLivePlant(state, { splitters: 4 });
    runDays(state, 40);
    return state;
  }

  it('hands runCampaign, setSupport and setReferrals to the customers model', () => {
    const state = lit();
    const cabinet = state.network.cabinets[0]!.id;
    expect(applyCommand(state, { type: 'setSupport', level: 'great' })).toEqual({ ok: true, cost: 0 });
    expect(state.customers.supportLevel).toBe('great');
    expect(applyCommand(state, { type: 'setReferrals', on: true })).toEqual({ ok: true, cost: 0 });
    expect(state.customers.referrals).toBe(true);
    const cash = state.finance.cash;
    const result = applyCommand(state, { type: 'runCampaign', cabinet });
    expect(result.ok).toBe(true);
    expect(result.ok && result.cost).toBeGreaterThan(0);
    expect(state.finance.cash).toBe(cash - (result.ok ? result.cost : 0));
    expect(state.customers.campaigns.map((c) => c.cabinet)).toEqual([cabinet]);
  });

  it('checks field types before the customers model sees them, and lets it check values', () => {
    const state = lit();
    const before = JSON.stringify(state);
    const bad: [unknown, string][] = [
      [{ type: 'runCampaign' }, 'runCampaign needs a cabinet id'],
      [{ type: 'runCampaign', cabinet: '1' }, 'runCampaign needs a cabinet id'],
      [{ type: 'setSupport' }, 'setSupport needs a support level'],
      [{ type: 'setSupport', level: 2 }, 'setSupport needs a support level'],
      [{ type: 'setReferrals' }, 'setReferrals needs on: true or false'],
      [{ type: 'setReferrals', on: 'yes' }, 'setReferrals needs on: true or false'],
    ];
    for (const [cmd, reason] of bad) expect(applyCommand(state, cmd as Command)).toEqual({ ok: false, reason });
    // Values are the model's to check, naming what it wants.
    const level = applyCommand(state, { type: 'setSupport', level: 'superb' as never });
    expect(level.ok).toBe(false);
    expect(!level.ok && level.reason).toMatch(/Basic, Good, Great/);
    expect(applyCommand(state, { type: 'runCampaign', cabinet: 9_999 }).ok).toBe(false);
    expect(JSON.stringify(state)).toBe(before);
  });

  it('rejects all three once the game is over', () => {
    const state = lit();
    state.gameOver = { day: state.day, reason: 'insolvent', message: 'Out of cash' };
    const cabinet = state.network.cabinets[0]!.id;
    for (const cmd of [{ type: 'runCampaign', cabinet }, { type: 'setSupport', level: 'basic' }, { type: 'setReferrals', on: true }] as Command[]) {
      expect(applyCommand(state, cmd)).toEqual({ ok: false, reason: 'Game over: Out of cash' });
    }
    expect(state.customers.supportLevel).toBe('good');
  });

  it('steps the customers model each day after the weather and before sales: lit streets become known', () => {
    const state = game();
    addLivePlant(state);
    expect(state.customers.streets).toEqual([]);
    tick(state);
    expect(state.customers.streets.map((s) => s.segment)).toEqual([...getService(state).litSegments].sort((a, b) => a - b));
    expect(state.customers.streets.every((s) => s.litDay === 1)).toBe(true);
  });
});

describe('newGame', () => {
  it('starts a fresh game on the given city', () => {
    const city = makeGridCity();
    const state = newGame(42, { city });
    expect(state).toEqual({
      schemaVersion: 4,
      seed: 42,
      company: { name: defaultCompanyName(city.name), difficulty: DEFAULT_DIFFICULTY },
      day: 0,
      rng: { events: deriveSeed(42, 'events'), sales: deriveSeed(42, 'sales'), weather: deriveSeed(42, 'weather'), marketing: deriveSeed(42, 'marketing'), market: deriveSeed(42, 'market') },
      nextId: 1,
      city,
      network: {
        spans: [],
        cabinets: [],
        olt: { ponPorts: OLT_START_PON_PORTS, cards: OLT_START_CARDS, tech: 'gpon' },
        makeReady: [],
        version: 0,
      },
      finance: { cash: START_CASH, monthToDate: [], reports: [], capex: { osp: 0, connect: 0, co: 0 }, negativeMonths: 0 },
      debt: newDebt(),
      sales: newSales(),
      customers: newCustomers(),
      marketing: newMarketing(42, MARKETING_DEFAULT_PER_MONTH),
      internet: { circuits: [], strain: 0, slowSince: null, month: { rentDollarDays: 0 } },
      buyout: { offer: null, declined: 0, nextDay: 0, market: { mood: 'steady', tenths: 100, closesLeft: 12 } },
      investor: newInvestor(DEFAULT_DIFFICULTY),
      rivals: { since: 0 },
      weather: newWeather(),
      town: 0,
      towns: [],
      advisor: newAdvisorState(),
      team: newTeam(),
      milestones: [],
      notices: [],
      nextNoticeId: 1,
      gameOver: null,
    });
    expect(state.city).toBe(city);
  });

  it('stores the seed as a uint32 without changing the derived streams', () => {
    const city = makeGridCity();
    const state = newGame(-1, { city });
    expect(state.seed).toBe(0xffffffff);
    expect(state.rng.events).toBe(deriveSeed(-1, 'events'));
    expect(state).toEqual(newGame(0xffffffff, { city }));
  });

  it('gives each seed its own event stream', () => {
    expect(game().rng.events).not.toBe(newGame(43, { city: makeGridCity() }).rng.events);
  });

  it('never shares mutable state between games', () => {
    const city = makeGridCity();
    const a = newGame(1, { city });
    const b = newGame(1, { city });
    applyCommand(a, { type: 'placeCabinet', node: 0 });
    runDays(a, 31);
    expect(b).toEqual(newGame(1, { city }));
  });

  it('generates the city from the seed when none is given', () => {
    expect(newGame(42).city).toEqual(generateCity(deriveSeed(42, 'citygen')));
    const cityOptions = { width: 48, height: 32 };
    expect(newGame(42, { cityOptions }).city).toEqual(generateCity(deriveSeed(42, 'citygen'), cityOptions));
  });
});

describe('applyCommand', () => {
  it('lays aerial cable with a make-ready draw from the events stream', () => {
    const state = game();
    const twin = structuredClone(state);
    const rng = new Rng(state.rng.events);
    const cost = quoteCable(state, [0, 9], 'aerial').cost;
    expect(cost).toBeGreaterThan(0);

    expect(applyCommand(state, { type: 'layCable', segments: [0, 9], method: 'aerial' })).toEqual({ ok: true, cost });
    // Same outcome as calling network.layCable with the stored stream, which is then advanced.
    expect(layCable(twin, [0, 9], 'aerial', rng)).toEqual({ ok: true, cost });
    expect(state.network).toEqual(twin.network);
    expect(state.rng.events).toBe(rng.state);
    expect(state.rng.events).not.toBe(twin.rng.events);

    expect(state.network.spans.map((s) => [s.id, s.segment, s.stage, s.orderedDay])).toEqual([
      [1, 0, 'permitting', 0],
      [2, 9, 'permitting', 0],
    ]);
    expect(state.nextId).toBe(3);
    expect(state.finance.cash).toBe(START_CASH - cost);
    expect(state.finance.monthToDate).toMatchObject([{ day: 0, category: 'construction', amount: -cost }]);
  });

  it('lays underground cable', () => {
    const state = game();
    const before = state.rng.events;
    const cost = quoteCable(state, [0, 9], 'underground').cost;
    expect(applyCommand(state, { type: 'layCable', segments: [0, 9], method: 'underground' })).toEqual({ ok: true, cost });
    expect(state.rng.events).not.toBe(before);
    const permitDays = state.network.spans[0]?.stageDaysLeft;
    expect(permitDays).toBeGreaterThanOrEqual(PERMIT_DAYS_MIN);
    expect(permitDays).toBeLessThanOrEqual(PERMIT_DAYS_MAX);
  });

  it('places a cabinet without touching the events stream', () => {
    const state = game();
    const before = state.rng.events;
    expect(applyCommand(state, { type: 'placeCabinet', node: 0 })).toEqual({ ok: true, cost: CABINET_PRICE });
    expect(state.network.cabinets).toMatchObject([{ id: 1, node: 0, stage: 'permitting', stageDaysLeft: CABINET_PERMIT_DAYS }]);
    expect(state.finance.cash).toBe(START_CASH - CABINET_PRICE);
    expect(state.rng.events).toBe(before);
  });

  it('refunds a span cancelled during permitting', () => {
    const state = game();
    applyCommand(state, { type: 'layCable', segments: [0], method: 'underground' });
    const span = state.network.spans[0]!;
    const refund = Math.round(span.refundable * PERMITTING_CANCEL_REFUND);
    expect(refund).toBeGreaterThan(0);
    const version = state.network.version;
    expect(applyCommand(state, { type: 'removeSpan', span: 1 })).toEqual({ ok: true, cost: -refund });
    expect(state.network.spans).toEqual([]);
    expect(state.network.version).toBeGreaterThan(version);
    expect(state.finance.cash).toBe(START_CASH - span.cost + refund);
  });

  it('removes a live span without a refund', () => {
    const state = game();
    applyCommand(state, { type: 'layCable', segments: [0], method: 'underground' });
    runDays(state, PERMIT_DAYS_MAX + 1);
    expect(state.network.spans[0]?.stage).toBe('live');
    const cash = state.finance.cash;
    expect(applyCommand(state, { type: 'removeSpan', span: 1 })).toEqual({ ok: true, cost: 0 });
    expect(state.network.spans).toEqual([]);
    expect(state.finance.cash).toBe(cash);
  });

  it('stamps orders with the current day', () => {
    const state = game();
    runDays(state, 10);
    applyCommand(state, { type: 'layCable', segments: [0], method: 'aerial' });
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    expect(state.network.spans[0]?.orderedDay).toBe(10);
    expect(state.network.cabinets[0]?.orderedDay).toBe(10);
  });
});

/** setPricing tiers for the default lineup, with optional price overrides. */
function tierSettings(prices: Record<string, number> = {}): unknown[] {
  return defaultPricing().tiers.map((t) => ({ id: t.id, price: prices[t.id] ?? t.price, offered: t.offered }));
}

interface RejectCase {
  name: string;
  cmd: unknown;
  reason: RegExp;
  city?: City;
  setup?: (state: GameState) => void;
}

const REJECTIONS: RejectCase[] = [
  // Malformed commands
  { name: 'null', cmd: null, reason: /must be an object/ },
  { name: 'undefined', cmd: undefined, reason: /must be an object/ },
  { name: 'a string', cmd: 'layCable', reason: /must be an object/ },
  { name: 'a number', cmd: 42, reason: /must be an object/ },
  { name: 'an array', cmd: [{ type: 'placeCabinet', node: 0 }], reason: /must be an object/ },
  { name: 'a missing type', cmd: {}, reason: /Unknown command: missing type/ },
  { name: 'an unknown type', cmd: { type: 'buildTower' }, reason: /Unknown command: "buildTower"/ },
  { name: 'a non-string type', cmd: { type: 7 }, reason: /Unknown command: number/ },
  { name: 'layCable without segments', cmd: { type: 'layCable', method: 'aerial' }, reason: /needs a list of street segments/ },
  { name: 'layCable with a string for segments', cmd: { type: 'layCable', segments: '0', method: 'aerial' }, reason: /needs a list of street segments/ },
  { name: 'layCable with an object for segments', cmd: { type: 'layCable', segments: { 0: 1 }, method: 'aerial' }, reason: /needs a list of street segments/ },
  { name: 'layCable with a string segment id', cmd: { type: 'layCable', segments: [0, '1'], method: 'aerial' }, reason: /segments must be numbers/ },
  { name: 'layCable with a null segment id', cmd: { type: 'layCable', segments: [null], method: 'aerial' }, reason: /segments must be numbers/ },
  { name: 'layCable without a method', cmd: { type: 'layCable', segments: [0] }, reason: /needs a cable method/ },
  { name: 'layCable with a numeric method', cmd: { type: 'layCable', segments: [0], method: 1 }, reason: /needs a cable method/ },
  { name: 'layCable with an unknown method', cmd: { type: 'layCable', segments: [0], method: 'laser' }, reason: /Unknown cable method: laser/ },
  { name: 'placeCabinet without a node', cmd: { type: 'placeCabinet' }, reason: /needs a street corner/ },
  { name: 'placeCabinet with a string node', cmd: { type: 'placeCabinet', node: '0' }, reason: /needs a street corner/ },
  { name: 'removeSpan without a span', cmd: { type: 'removeSpan' }, reason: /needs a cable span id/ },
  { name: 'removeSpan with a string span', cmd: { type: 'removeSpan', span: '1' }, reason: /needs a cable span id/ },
  { name: 'addSplitter without a cabinet', cmd: { type: 'addSplitter' }, reason: /addSplitter needs a cabinet id/ },
  { name: 'addSplitter with a string cabinet', cmd: { type: 'addSplitter', cabinet: '1' }, reason: /addSplitter needs a cabinet id/ },
  { name: 'removeCabinet without a cabinet', cmd: { type: 'removeCabinet' }, reason: /removeCabinet needs a cabinet id/ },
  { name: 'removeCabinet with a null cabinet', cmd: { type: 'removeCabinet', cabinet: null }, reason: /removeCabinet needs a cabinet id/ },
  { name: 'setPricing without tiers', cmd: { type: 'setPricing', smbMultiplier: 1.5 }, reason: /setPricing needs a list of tiers/ },
  { name: 'setPricing with an object for tiers', cmd: { type: 'setPricing', tiers: { fiber500: 55 }, smbMultiplier: 1.5 }, reason: /setPricing needs a list of tiers/ },
  {
    name: 'setPricing with a tier missing its price',
    cmd: { type: 'setPricing', tiers: [{ id: 'fiber500', offered: true }], smbMultiplier: 1.5 },
    reason: /each \{ id, price, offered \}/,
  },
  {
    name: 'setPricing with a string price',
    cmd: { type: 'setPricing', tiers: [{ id: 'fiber500', price: '55', offered: true }], smbMultiplier: 1.5 },
    reason: /each \{ id, price, offered \}/,
  },
  {
    name: 'setPricing with a numeric offered flag',
    cmd: { type: 'setPricing', tiers: [{ id: 'fiber500', price: 55, offered: 1 }], smbMultiplier: 1.5 },
    reason: /each \{ id, price, offered \}/,
  },
  { name: 'setPricing with a null tier', cmd: { type: 'setPricing', tiers: [null], smbMultiplier: 1.5 }, reason: /each \{ id, price, offered \}/ },
  {
    name: 'setPricing without a multiplier',
    cmd: { type: 'setPricing', tiers: tierSettings() },
    reason: /setPricing needs an SMB multiplier/,
  },
  {
    name: 'setPricing with a string multiplier',
    cmd: { type: 'setPricing', tiers: tierSettings(), smbMultiplier: '1.5' },
    reason: /setPricing needs an SMB multiplier/,
  },
  { name: 'setMarketing without a budget', cmd: { type: 'setMarketing' }, reason: /setMarketing needs a monthly budget/ },
  { name: 'setMarketing with a string budget', cmd: { type: 'setMarketing', perMonth: '5000' }, reason: /setMarketing needs a monthly budget/ },
  // Financing (round 3): field types
  { name: 'drawCredit without an amount', cmd: { type: 'drawCredit' }, reason: /^drawCredit needs an amount in dollars$/ },
  { name: 'drawCredit with a string amount', cmd: { type: 'drawCredit', amount: '5000' }, reason: /^drawCredit needs an amount in dollars$/ },
  { name: 'repayCredit without an amount', cmd: { type: 'repayCredit' }, reason: /^repayCredit needs an amount in dollars$/ },
  { name: 'repayCredit with a null amount', cmd: { type: 'repayCredit', amount: null }, reason: /^repayCredit needs an amount in dollars$/ },
  { name: 'takeTermLoan without an amount', cmd: { type: 'takeTermLoan', termYears: 5 }, reason: /^takeTermLoan needs an amount in dollars$/ },
  { name: 'takeTermLoan with an array amount', cmd: { type: 'takeTermLoan', amount: [1], termYears: 5 }, reason: /^takeTermLoan needs an amount in dollars$/ },
  { name: 'takeTermLoan without a term', cmd: { type: 'takeTermLoan', amount: TERM_LOAN_MIN }, reason: /^takeTermLoan needs a term in years$/ },
  { name: 'takeTermLoan with a string term', cmd: { type: 'takeTermLoan', amount: TERM_LOAN_MIN, termYears: '5' }, reason: /^takeTermLoan needs a term in years$/ },
  { name: 'prepayLoan without a loan', cmd: { type: 'prepayLoan', amount: 100 }, reason: /^prepayLoan needs a loan id$/ },
  { name: 'prepayLoan with a string loan', cmd: { type: 'prepayLoan', loan: '1', amount: 100 }, reason: /^prepayLoan needs a loan id$/ },
  { name: 'prepayLoan without an amount', cmd: { type: 'prepayLoan', loan: 1 }, reason: /^prepayLoan needs an amount in dollars$/ },
  { name: 'prepayLoan with an object amount', cmd: { type: 'prepayLoan', loan: 1, amount: {} }, reason: /^prepayLoan needs an amount in dollars$/ },
  // Financing: well-formed numbers the bank refuses (debt.ts checks values)
  { name: 'a NaN draw', cmd: { type: 'drawCredit', amount: Number.NaN }, reason: /whole number of dollars/ },
  { name: 'a fractional draw', cmd: { type: 'drawCredit', amount: 10.5 }, reason: /whole number of dollars/ },
  { name: 'a draw with no credit line yet', cmd: { type: 'drawCredit', amount: 1_000 }, reason: /^No credit line yet/ },
  { name: 'a negative repayment', cmd: { type: 'repayCredit', amount: -1 }, reason: /whole number of dollars/ },
  { name: 'a repayment with nothing drawn', cmd: { type: 'repayCredit', amount: 1 }, reason: /^Nothing is drawn on the credit line/ },
  { name: 'a six-year loan', cmd: { type: 'takeTermLoan', amount: TERM_LOAN_MIN, termYears: 6 }, reason: /^Term must be/ },
  { name: 'an infinite loan', cmd: { type: 'takeTermLoan', amount: Number.POSITIVE_INFINITY, termYears: 5 }, reason: /whole number of dollars/ },
  { name: 'a loan with no revenue to lend against', cmd: { type: 'takeTermLoan', amount: TERM_LOAN_MIN, termYears: 7 }, reason: /^No term loans yet/ },
  { name: 'a prepayment on an unknown loan', cmd: { type: 'prepayLoan', loan: 3, amount: 100 }, reason: /^There is no open term loan #3/ },
  { name: 'a NaN loan id', cmd: { type: 'prepayLoan', loan: Number.NaN, amount: 100 }, reason: /^There is no open term loan #NaN/ },
  // Well-formed commands the rules refuse
  {
    name: 'a price out of range',
    cmd: { type: 'setPricing', tiers: tierSettings({ fiber1g: 100_000 }), smbMultiplier: 1.5 },
    reason: /1 Gig price must be/,
  },
  { name: 'an unknown tier', cmd: { type: 'setPricing', tiers: [{ id: 'fiber9g', price: 50, offered: true }], smbMultiplier: 1.5 }, reason: /Unknown tier/ },
  { name: 'a negative marketing budget', cmd: { type: 'setMarketing', perMonth: -5 }, reason: /marketing budget must be/ },
  { name: 'an unknown segment', cmd: { type: 'layCable', segments: [99], method: 'aerial' }, reason: /Unknown street segment: 99/ },
  { name: 'a negative segment', cmd: { type: 'layCable', segments: [-1], method: 'aerial' }, reason: /Unknown street segment: -1/ },
  { name: 'a fractional segment', cmd: { type: 'layCable', segments: [1.5], method: 'aerial' }, reason: /Unknown street segment: 1\.5/ },
  { name: 'a NaN segment', cmd: { type: 'layCable', segments: [Number.NaN], method: 'underground' }, reason: /Unknown street segment: NaN/ },
  { name: 'an empty order', cmd: { type: 'layCable', segments: [], method: 'aerial' }, reason: /No street segments selected/ },
  {
    name: 'an order with nothing new',
    cmd: { type: 'layCable', segments: [0], method: 'underground' },
    reason: /already has cable/,
    setup: (s) => void applyCommand(s, { type: 'layCable', segments: [0], method: 'aerial' }),
  },
  {
    name: 'aerial cable without poles',
    cmd: { type: 'layCable', segments: [0], method: 'aerial' },
    reason: /No poles on 1st St/,
    city: makeGridCity({ hasPoles: false }),
  },
  {
    name: 'cable the player cannot afford',
    cmd: { type: 'layCable', segments: [0], method: 'underground' },
    reason: /Not enough cash/,
    setup: (s) => void (s.finance.cash = 100),
  },
  { name: 'a cabinet on an unknown corner', cmd: { type: 'placeCabinet', node: 99 }, reason: /Unknown street corner: 99/ },
  {
    name: 'a second cabinet on one corner',
    cmd: { type: 'placeCabinet', node: 0 },
    reason: /already a cabinet/,
    setup: (s) => void applyCommand(s, { type: 'placeCabinet', node: 0 }),
  },
  {
    name: 'a cabinet with no free PON port',
    cmd: { type: 'placeCabinet', node: 1 },
    reason: /No free PON ports/,
    setup: (s) => void (s.network.olt.ponPorts = 0),
  },
  {
    name: 'a cabinet the player cannot afford',
    cmd: { type: 'placeCabinet', node: 1 },
    reason: /Not enough cash/,
    setup: (s) => void (s.finance.cash = CABINET_PRICE - 1),
  },
  { name: 'an unknown span', cmd: { type: 'removeSpan', span: 99 }, reason: /Unknown cable span: 99/ },
  {
    name: 'removing a cabinet id as a span',
    cmd: { type: 'removeSpan', span: 1 },
    reason: /Unknown cable span: 1/,
    setup: (s) => void applyCommand(s, { type: 'placeCabinet', node: 0 }),
  },
];

describe('applyCommand rejections', () => {
  it.each(REJECTIONS)('rejects $name and leaves the game untouched', ({ cmd, reason, city, setup }) => {
    const state = game(city);
    setup?.(state);
    const before = structuredClone(state);
    const result = applyCommand(state, cmd as Command);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toMatch(reason);
    expect(state).toEqual(before);
  });
});

describe('tick and runDays', () => {
  it('advances one day at a time', () => {
    const state = game();
    tick(state);
    expect(state.day).toBe(1);
    runDays(state, 9);
    expect(state.day).toBe(10);
    runDays(state, 0);
    expect(state.day).toBe(10);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects a day count of %d', (days) => {
    const state = game();
    expect(() => runDays(state, days)).toThrow(RangeError);
    expect(state.day).toBe(0);
  });

  it('takes an order through permitting and construction to live service', () => {
    const state = game();
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    applyCommand(state, { type: 'layCable', segments: [0], method: 'underground' });
    const span = state.network.spans[0]!;
    const cabinet = state.network.cabinets[0]!;
    const permitDays = span.stageDaysLeft;
    const constructDays = span.constructDays;
    expect(constructDays).toBe(1); // 240 ft at 300 ft/day

    runDays(state, permitDays - 1);
    expect(span).toMatchObject({ stage: 'permitting', stageDaysLeft: 1, liveDay: null });

    let version = state.network.version;
    tick(state);
    expect(span).toMatchObject({ stage: 'constructing', stageDaysLeft: constructDays, liveDay: null });
    expect(state.network.version).toBeGreaterThan(version);
    expect(getService(state).passings).toBe(0);

    version = state.network.version;
    runDays(state, constructDays);
    const liveDay = permitDays + constructDays;
    expect(state.day).toBe(liveDay);
    expect(span).toMatchObject({ stage: 'live', stageDaysLeft: 0, liveDay });
    expect(state.network.version).toBeGreaterThan(version);
    // Underground permits take at least 14 days, so the cabinet (15 days) is already up.
    expect(cabinet).toMatchObject({ stage: 'live', liveDay: CABINET_PERMIT_DAYS + CABINET_CONSTRUCT_DAYS });
    expect(getService(state).passings).toBe(4);

    // Live assets stay put.
    version = state.network.version;
    runDays(state, 10);
    expect(span).toMatchObject({ stage: 'live', liveDay });
    expect(state.network.version).toBe(version);
  });

  it('closes January on day 31 with a report', () => {
    const state = game();
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    applyCommand(state, { type: 'layCable', segments: [0], method: 'underground' });
    // Keep the street dark through January so the month has no subscribers.
    state.network.spans[0]!.stageDaysLeft = 40;
    const cable = state.network.spans[0]!.cost;
    runDays(state, 30);
    expect(state.finance.reports).toEqual([]);
    expect(state.finance.monthToDate).toHaveLength(2);

    tick(state);
    expect(state.day).toBe(31);
    // January bills all 31 of its days: day 0 accrues with the first tick.
    const marketing = MARKETING_DEFAULT_PER_MONTH;
    // Round 4c/4d: the overhead is overhead.ts's (its lines are in report.ops.overhead; finance and overhead tests pin them).
    const overhead = overheadTotal(state.finance.reports[0]!.ops!.overhead!);
    const net = -cable - CABINET_PRICE - overhead - marketing;
    expect(state.finance.reports).toEqual([
      {
        year: 2027,
        month: 1,
        totals: { construction: -cable, equipment: -CABINET_PRICE, overhead: -overhead, marketing: -marketing },
        net,
        cashEnd: START_CASH + net,
        passings: 0,
        stats: {
          subscribers: 0,
          accounts: 0,
          subscriberDays: 0,
          grossAdds: 0,
          churned: 0,
          lostService: 0,
          connectsTotal: 0,
          capexOsp: state.finance.capex.osp,
          capexConnect: 0,
          capexCo: 0,
          ponPortsUsed: CABINET_START_SPLITTERS,
          ponPorts: OLT_START_PON_PORTS,
          fullCabinets: 0,
        },
        debt: noDebtStats(state),
        ops: quietOpsStats(state),
        customers: quietCustomerStats(state),
      },
    ]);
    expect(state.finance.cash).toBe(START_CASH + net);
    expect(state.finance.monthToDate).toEqual([]);
  });

  it('closes every month of the year in order, charging overhead and marketing every month', () => {
    const state = game();
    runDays(state, 365);
    expect(state.finance.reports.map((r) => [r.year, r.month])).toEqual(
      Array.from({ length: 12 }, (_, i) => [2027, i + 1]),
    );
    expect(state.finance.reports.map(closedOn)).toEqual([31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365]);
    runDays(state, 31);
    const overhead = overheadTotal(state.finance.reports.at(-1)!.ops!.overhead!);
    const idle = -(overhead + MARKETING_DEFAULT_PER_MONTH);
    const january = state.finance.reports.at(-1)!;
    expect(january).toMatchObject({
      year: 2028,
      month: 1,
      totals: { overhead: -overhead, marketing: -MARKETING_DEFAULT_PER_MONTH },
      net: idle,
    });
    let cash = START_CASH;
    for (const report of state.finance.reports) {
      cash += report.net;
      expect(report.cashEnd).toBe(cash);
      expect(report.stats).toBeDefined();
    }
    expect(state.finance.cash).toBe(cash);
  });

  it('charges pole rent for live aerial spans only', () => {
    const state = game();
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    applyCommand(state, { type: 'layCable', segments: [0], method: 'aerial' });
    // Underground on a poled street never pays pole rent.
    applyCommand(state, { type: 'layCable', segments: [9], method: 'underground' });
    const aerial = state.network.spans[0]!;
    while (aerial.stage !== 'live') tick(state);
    runDays(state, 31);

    const liveDay = aerial.liveDay!;
    // 240 ft at one pole per 150 ft = 2 poles.
    const rent = -2 * POLE_RENT_PER_POLE_PER_MONTH;
    // A month pays rent when the span was live by its last day.
    const rented = state.finance.reports.filter((r) => closedOn(r) > liveDay);
    expect(rented.length).toBeGreaterThan(0);
    for (const report of state.finance.reports) {
      expect(report.totals.poleRent).toBe(closedOn(report) > liveDay ? rent : undefined);
    }
  });

  it('records passings at each month close', () => {
    const state = game();
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    // Segments 0 and 1 run east from the CO with four homes fronting each.
    applyCommand(state, { type: 'layCable', segments: [0, 1], method: 'underground' });
    runDays(state, 120);

    const lit = Math.max(
      ...state.network.spans.map((s) => s.liveDay!),
      state.network.cabinets[0]!.liveDay!,
    );
    expect(state.finance.reports).toHaveLength(4); // day 120 is May 1
    for (const report of state.finance.reports) {
      expect(report.passings).toBe(closedOn(report) > lit ? 8 : 0);
    }
    expect(getService(state).passings).toBe(8);
  });

  it('bills no pole rent and counts no passings for the month before a span goes live on the 1st', () => {
    const state = game();
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    applyCommand(state, { type: 'layCable', segments: [0], method: 'aerial' });
    // Make-ready ends on Jan 31 and the one-day build finishes on Feb 1 (day 31).
    const span = state.network.spans[0]!;
    span.stageDaysLeft = 30;
    span.constructDays = 1;
    runDays(state, 30);
    expect(span.stage).toBe('constructing');
    expect(getService(state).passings).toBe(0);

    tick(state);
    expect(span).toMatchObject({ stage: 'live', liveDay: 31 });
    const january = state.finance.reports[0]!;
    expect(january).toMatchObject({ year: 2027, month: 1, passings: 0 });
    expect(january.totals.poleRent).toBeUndefined();
    // The ledger has no rent dated Jan 31 either.
    expect(state.finance.monthToDate.filter((e) => e.category === 'poleRent')).toEqual([]);
    expect(getService(state).passings).toBe(4);

    runDays(state, 28);
    expect(state.finance.reports[1]).toMatchObject({ year: 2027, month: 2, passings: 4 });
    expect(state.finance.reports[1]!.totals.poleRent).toBe(-2 * POLE_RENT_PER_POLE_PER_MONTH);
  });

  it('counts homes that appear on the 1st in the new month, not the one that ended', () => {
    const city = makeGridCity();
    // One of the four homes fronting segment 0 is built on Feb 1 (day 31).
    const late = city.parcels.find((p) => p.segment === 0)!;
    late.appearsDay = 31;
    const state = game(city);
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    applyCommand(state, { type: 'layCable', segments: [0], method: 'underground' });
    runDays(state, 30);
    expect(getService(state).passings).toBe(3);

    tick(state);
    expect(state.finance.reports[0]).toMatchObject({ year: 2027, month: 1, passings: 3 });
    expect(getService(state).passings).toBe(4);
  });
});

describe('pricing and marketing commands', () => {
  it('sets prices and the marketing budget for free', () => {
    const state = game();
    const tiers = tierSettings({ fiber500: 50, fiber2g: 120 });
    expect(applyCommand(state, { type: 'setPricing', tiers: tiers as never, smbMultiplier: 2 })).toEqual({ ok: true, cost: 0 });
    expect(state.sales.pricing.tiers.map((t) => t.price)).toEqual([50, defaultPricing().tiers[1]!.price, 120]);
    expect(state.sales.pricing.smbMultiplier).toBe(2);
    expect(applyCommand(state, { type: 'setMarketing', perMonth: 4_000 })).toEqual({ ok: true, cost: 0 });
    expect(state.sales.marketingPerMonth).toBe(4_000);
    expect(state.finance.cash).toBe(START_CASH);
    expect(state.finance.monthToDate).toEqual([]);
  });
});

describe('round-4 commands: field checks (contract)', () => {
  it('checks the shapes of setPricing grandfatherMonths, setPromo and convertSpan before the sim sees them', () => {
    const state = game();
    const tiers = tierSettings({ fiber500: 60 }) as never;
    expect(applyCommand(state, { type: 'setPricing', tiers, smbMultiplier: 1.5, grandfatherMonths: '6' } as never)).toEqual({
      ok: false,
      reason: 'setPricing grandfatherMonths must be a number of months',
    });
    // The range is the sim's to check, naming it.
    const tooLong = applyCommand(state, { type: 'setPricing', tiers, smbMultiplier: 1.5, grandfatherMonths: GRANDFATHER_MONTHS_MAX + 1 });
    expect(tooLong.ok).toBe(false);
    expect(!tooLong.ok && tooLong.reason).toContain(`0 to ${GRANDFATHER_MONTHS_MAX}`);
    expect(applyCommand(state, { type: 'setPricing', tiers, smbMultiplier: 1.5, grandfatherMonths: 0 })).toEqual({ ok: true, cost: 0 });
    expect(applyCommand(state, { type: 'setPromo', promo: { percentOff: '10', months: 2 } } as never)).toEqual({
      ok: false,
      reason: 'setPromo needs promo: null or { percentOff, months }',
    });
    expect(applyCommand(state, { type: 'setPromo' } as never).ok).toBe(false);
    expect(applyCommand(state, { type: 'convertSpan', span: 'x' } as never)).toEqual({ ok: false, reason: 'convertSpan needs a cable span id' });
    // Nothing changed but the accepted prices.
    expect(state.sales.promo).toBeNull();
    expect(state.finance.cash).toBe(START_CASH);
  });
});

/** A game one negative close away from insolvency, on the last day of January. */
function nearlyBroke(): GameState {
  const state = game();
  state.day = 30;
  state.finance.cash = -1;
  state.finance.negativeMonths = INSOLVENCY_GRACE_MONTHS - 1;
  return state;
}

describe('the daily tick, round 2', () => {
  it('runs no sales step on day 0, but bills day 0 with the first tick: the first step is day 1', () => {
    const state = game();
    addLivePlant(state);
    state.sales.marketingPerMonth = MARKETING_MAX_PER_MONTH;
    // Round 4c/4d: everybody on the lit streets knows you already, so a month signs people up.
    state.customers.streets = [...getService(state).litSegments].sort((a, b) => a - b).map((segment) => ({ segment, litDay: 0, awareness: AWARENESS_PPM, organic: AWARENESS_PPM }));
    expect(state.sales.month.marketingDollarDays).toBe(0);
    // Days 1..30's customers and sales steps alone, run by hand on a copy.
    const stepOnly = structuredClone(state);
    for (let day = 1; day <= 30; day++) {
      stepOnly.day = day;
      stepCustomers(stepOnly);
      withRng(stepOnly, 'sales', (rng) => stepSales(stepOnly, rng));
    }
    expect(stepOnly.sales.accounts.length).toBeGreaterThan(0);

    tick(state);
    expect(state.day).toBe(1);
    // Day 0's accrual and day 1's step: two days of the budget.
    expect(state.sales.month.marketingDollarDays).toBe(2 * state.sales.marketingPerMonth);
    runDays(state, 29);
    // The same signups and draws as the steps alone: day 0 adds only its accruals.
    expect(state.sales.accounts).toEqual(stepOnly.sales.accounts);
    expect(state.rng.sales).toBe(stepOnly.rng.sales);
    expect(state.sales.month.marketingDollarDays - stepOnly.sales.month.marketingDollarDays).toBe(state.sales.marketingPerMonth);
  });

  it('bills every day of the first January, day 0 included, at the budget set on day 0', () => {
    const state = newGame(5);
    runDays(state, 31);
    expect(state.finance.reports[0]!.totals.marketing).toBe(-MARKETING_DEFAULT_PER_MONTH);
    runDays(state, 28);
    expect(state.finance.reports[1]!.totals.marketing).toBe(-MARKETING_DEFAULT_PER_MONTH);

    const loud = newGame(5);
    const budget = 31 * MARKETING_DEFAULT_PER_MONTH;
    expect(applyCommand(loud, { type: 'setMarketing', perMonth: budget })).toEqual({ ok: true, cost: 0 });
    runDays(loud, 31);
    expect(loud.finance.reports[0]!.totals.marketing).toBe(-budget);
  });

  it('closes the month before the new day\'s network progress and sales', () => {
    const state = game();
    addLivePlant(state);
    runDays(state, 30);
    const accrued = state.sales.month.marketingDollarDays;
    expect(accrued).toBe(31 * state.sales.marketingPerMonth);
    tick(state); // Feb 1: close January, then step Feb 1
    expect(state.finance.reports[0]!.totals.marketing).toBe(-Math.round(accrued / 31));
    expect(state.sales.month.marketingDollarDays).toBe(state.sales.marketingPerMonth);
  });

  it('stops a tick whose close ends the game before any network progress or sales', () => {
    const state = nearlyBroke();
    applyCommandUnchecked(state);
    const span = state.network.spans[0]!;
    const daysLeft = span.stageDaysLeft;
    const salesRng = state.rng.sales;
    tick(state);
    expect(state.day).toBe(31);
    expect(state.gameOver).toMatchObject({ day: 31, reason: 'insolvent' });
    expect(state.finance.reports).toHaveLength(1);
    expect(span.stageDaysLeft).toBe(daysLeft);
    // No sales step ran after the close: the new month's accrual is still empty.
    expect(state.sales.month.marketingDollarDays).toBe(0);
    expect(state.rng.sales).toBe(salesRng);
    expect(state.notices.at(-1)).toMatchObject({ kind: 'gameOver', day: 31 });
  });

  it('does nothing once the game is over, and runDays stops advancing', () => {
    const state = nearlyBroke();
    runDays(state, 100);
    expect(state.day).toBe(31);
    expect(state.gameOver).not.toBeNull();
    const frozen = structuredClone(state);
    tick(state);
    runDays(state, 365);
    expect(state).toEqual(frozen);
  });
});

/** Order something that will still be permitting tomorrow (bypasses the cash check). */
function applyCommandUnchecked(state: GameState): void {
  const cash = state.finance.cash;
  state.finance.cash = START_CASH;
  expect(applyCommand(state, { type: 'layCable', segments: [0], method: 'underground' }).ok).toBe(true);
  state.finance.cash = cash;
}

describe('game over', () => {
  const COMMANDS: unknown[] = [
    { type: 'layCable', segments: [0], method: 'aerial' },
    { type: 'placeCabinet', node: 0 },
    { type: 'removeSpan', span: 1 },
    { type: 'addSplitter', cabinet: 1 },
    { type: 'removeCabinet', cabinet: 1 },
    { type: 'addOltCard' },
    { type: 'setPricing', tiers: tierSettings(), smbMultiplier: 1.5 },
    { type: 'setMarketing', perMonth: 0 },
    { type: 'drawCredit', amount: 1_000 },
    { type: 'repayCredit', amount: 1_000 },
    { type: 'takeTermLoan', amount: TERM_LOAN_MIN, termYears: 5 },
    { type: 'prepayLoan', loan: 1, amount: 1_000 },
    { type: 'teleport' },
    {},
  ];

  it.each(COMMANDS)('rejects %j after the game has ended and changes nothing', (cmd) => {
    const state = nearlyBroke();
    applyCommandUnchecked(state);
    tick(state);
    expect(state.gameOver).not.toBeNull();
    const before = structuredClone(state);
    const result = applyCommand(state, cmd as Command);
    expect(result).toEqual({ ok: false, reason: `Game over: ${state.gameOver!.message}` });
    expect(state).toEqual(before);
  });
});

describe('the daily tick with debt (round 3)', () => {
  it('accrues each day\'s end-of-day credit balance before the day advances, so a close counts the month\'s last day', () => {
    const state = game();
    // Revenue to lend against: three closed months of it.
    state.finance.reports = [1, 2, 3].map((month) => ({ year: 2027, month, totals: { revenue: 30_000 }, net: 30_000, cashEnd: 0, passings: 0 }));
    state.day = dayOf({ year: 2027, month: 4, day: 30 });
    expect(applyCommand(state, { type: 'drawCredit', amount: 20_000 })).toEqual({ ok: true, cost: -20_000 });
    expect(state.debt.credit.balanceDollarDays).toBe(0);
    tick(state); // May 1: April closes with one day of the balance
    const rate = rateOf(newDebt().credit.rate);
    expect(state.finance.reports.at(-1)!.totals.interest).toBe(-Math.round((20_000 * rate) / (10_000 * 365)));
    expect(state.debt.credit.balanceDollarDays).toBe(0);
    tick(state); // the end of May 1 accrues on the next tick
    expect(state.debt.credit.balanceDollarDays).toBe(20_000);
  });

  it('never throws for junk debt commands, in any field', () => {
    const state = game();
    const junk: unknown[] = [Number.NaN, -1, 0, 0.5, 1e308, Number.NEGATIVE_INFINITY, 2 ** 53 + 2];
    for (const a of junk) {
      for (const b of junk) {
        for (const cmd of [
          { type: 'drawCredit', amount: a },
          { type: 'repayCredit', amount: a },
          { type: 'takeTermLoan', amount: a, termYears: b },
          { type: 'prepayLoan', loan: a, amount: b },
        ]) {
          const before = structuredClone(state);
          expect(() => applyCommand(state, cmd as Command)).not.toThrow();
          expect(state).toEqual(before);
        }
      }
    }
  });
});

describe('the daily tick with weather (round 4)', () => {
  /**
   * The day before storm season: A Ave (no homes) live from the CO with a
   * cabinet there, and 1st St's first block (four homes) aerial and one day
   * from going live, with marketing loud enough that its homes sign up.
   */
  function eveOfStorms(): GameState {
    const state = game();
    state.finance.cash = 10_000_000;
    addLivePlant(state, { segments: [9] });
    state.network.spans.push({
      id: state.nextId++,
      segment: 0,
      method: 'aerial',
      stage: 'constructing',
      stageDaysLeft: 1,
      constructDays: 1,
      cost: 0,
      refundable: 0,
      orderedDay: 0,
      liveDay: null,
      outage: null,
      conversion: null,
    });
    state.network.version++;
    state.sales.marketingPerMonth = MARKETING_MAX_PER_MONTH;
    state.day = STORM_START_DAY - 1;
    return state;
  }

  /** The first weather seed (from 1) whose first storm-season day does or does not knock out the new span. */
  function weatherSeed(knockOut: boolean): number {
    for (let seed = 1; seed < 200_000; seed++) {
      const trial = eveOfStorms();
      trial.rng.weather = seed;
      tick(trial);
      const out = trial.network.spans.find((s) => s.segment === 0)!.outage !== null;
      if (out === knockOut && (knockOut || trial.weather.storms.length === 0)) return seed;
    }
    throw new Error('no such weather seed');
  }

  it('runs the weather after network progress and before sales', () => {
    const stormy = eveOfStorms();
    stormy.rng.weather = weatherSeed(true);
    const calm = eveOfStorms();
    calm.rng.weather = weatherSeed(false);
    tick(stormy);
    tick(calm);
    const span = stormy.network.spans.find((s) => s.segment === 0)!;
    // The weather saw the span that went live today: network progress came first.
    expect(span.liveDay).toBe(STORM_START_DAY);
    expect(span.outage).toMatchObject({ cause: 'storm', startDay: STORM_START_DAY });
    expect(getService(stormy).interruptedSegments.has(0)).toBe(true);
    // Sales saw the outage the same day: no signup draws on the cut-off street, so
    // the sales stream stands where it did, unlike the calm day's.
    expect(calm.rng.sales).not.toBe(stormy.rng.sales);
    expect(stormy.sales.accounts).toEqual([]);
    expect(stormy.rng.sales).toBe(eveOfStorms().rng.sales);
    // Both took the same make-ready and events draws (none today).
    expect(stormy.rng.events).toBe(calm.rng.events);
  });

  it('rebuilds a live aerial span underground through applyCommand', () => {
    const state = game();
    addLivePlant(state, { segments: [0] });
    const span = state.network.spans[0]!;
    span.method = 'aerial';
    const result = applyCommand(state, { type: 'convertSpan', span: span.id });
    expect(result.ok).toBe(true);
    expect(span.conversion?.stage).toBe('permitting');
    expect(applyCommand(state, { type: 'convertSpan', span: span.id })).toEqual({ ok: false, reason: 'The cable on 1st St is already being rebuilt underground' });
  });
});
