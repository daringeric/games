// What Belle says about the money and what she did (belleWords.ts): short,
// plain, and always the reason with the figure.

import { describe, expect, it } from 'vitest';
import { bestPush } from '../sim/autoMarketing';
import { MARKETING_MAX_PER_MONTH } from '../sim/balance';
import { addLivePlant, makeGridCity, makeTestState } from '../sim/testing/fixtures';
import type { MarketingDeed, SpendReason } from '../sim/types';
import { belleSays, BUDGET_STOPS, deedLine, pushWords, reasonNow, spendingWords } from './belleWords';
import { CUSTOMERS_JARGON } from './customersPanel';

const REASONS: readonly SpendReason[] = ['pays', 'few', 'full', 'cash', 'dark', 'push'];
const wordsIn = (text: string) => text.split(/\s+/).length;

function litTown() {
  const state = makeTestState(makeGridCity({ cols: 6, rows: 6, coAt: [3, 3] }));
  state.day = 100;
  const cabinet = addLivePlant(state, { splitters: 8 });
  state.finance.cash = 1_000_000;
  return { state, cabinet };
}

describe('the budget', () => {
  it('climbs from nothing to the most the game takes', () => {
    expect(BUDGET_STOPS[0]).toBe(0);
    for (let i = 1; i < BUDGET_STOPS.length; i++) expect(BUDGET_STOPS[i]!).toBeGreaterThan(BUDGET_STOPS[i - 1]!);
    expect(BUDGET_STOPS.at(-1)).toBeLessThanOrEqual(MARKETING_MAX_PER_MONTH);
  });

  it('comes with a reason for whatever is held back', () => {
    const at = (why: SpendReason, spending = 1_000, budget = 3_000, more = false) => belleSays(spending, { budget }, why, more).text;
    expect(at('pays')).toBe('Put $2,000 on hold. Extra spend wouldn’t pay for itself.');
    expect(at('few')).toBe('Put $2,000 on hold. Nearly a full house on our streets!');
    expect(at('cash')).toContain('Cash is short');
    expect(at('push')).toContain('area push');
    expect(at('dark')).toContain('Light a street first');
    expect(at('full', 3_000)).toContain('pay for itself');
    expect(at('full', 3_000, 3_000, true)).toContain('More money');
    expect(at('full', 0, 0)).toContain('Give me a budget');
  });

  it('says it in a line or two of plain words', () => {
    for (const why of REASONS) {
      for (const runs of [true, false]) {
        for (const text of [spendingWords(1_000, { runs, budget: 3_000 }, why), belleSays(1_000, { budget: 3_000 }, why, false).text]) {
          expect(wordsIn(text), text).toBeLessThanOrEqual(18);
          expect(text).not.toMatch(CUSTOMERS_JARGON);
        }
      }
    }
    expect(spendingWords(0, { runs: true, budget: 0 }, 'full')).toContain('No budget');
  });

  it('is all spent when the player sets the mix, whatever Belle would do', () => {
    const { state } = litTown();
    state.sales.marketingPerMonth = MARKETING_MAX_PER_MONTH;
    expect(reasonNow(state)).toBe('full');
  });
});

describe('what Belle did', () => {
  it('reads as one short line each', () => {
    const { state, cabinet } = litTown();
    const node = state.network.cabinets.find((c) => c.id === cabinet)!.node;
    const deeds: MarketingDeed[] = [
      ...REASONS.flatMap((why): MarketingDeed[] => [
        { kind: 'spend', day: 90, from: 0, to: 1_500, why },
        { kind: 'spend', day: 90, from: 1_500, to: 3_000, why },
        { kind: 'spend', day: 90, from: 3_000, to: 1_500, why },
        { kind: 'spend', day: 90, from: 3_000, to: 0, why },
      ]),
      { kind: 'shift', day: 90, from: 'hangers', to: 'radio', amount: 400 },
      ...(['flop', 'weak', 'solid', 'hit'] as const).map((outcome): MarketingDeed => ({ kind: 'push', day: 90, node, cost: 900, outcome, signupsMilli: outcome === 'flop' ? 300 : 9_000 }) as MarketingDeed),
    ];
    for (const deed of deeds) {
      const line = deedLine(state, deed);
      expect(line.when).toMatch(/^[A-Z][a-z]{2} \d+$/);
      expect(wordsIn(line.text), line.text).toBeLessThanOrEqual(16);
      expect(line.text).not.toMatch(CUSTOMERS_JARGON);
    }
    expect(deedLine(state, deeds[2]!).text).toBe('Cut spending to $1,500: the rest would not pay off');
    expect(deedLine(state, deeds.at(-4)!).text).toContain('a flop, hardly any customers');
  });

  it('proposes an area push with its size, age, price and what it should bring', () => {
    const { state } = litTown();
    expect(pushWords(state, bestPush(state)!)).toMatch(/^\d+ homes, lit .+\. \$[\d,]+ for about \d+ customers?(, plus \$[\d,]+ in splitters)?\.$/);
  });
});
