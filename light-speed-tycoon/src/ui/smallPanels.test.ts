// What the small panels draw: how far along each milestone's ring is, the
// rate card's opening pictures (always the same figures as its rows), and the
// text a flag keeps behind its tap.

import { describe, expect, it } from 'vitest';
import { CPP_TARGET } from '../sim/balance';
import { EFFICIENT_PASSINGS, FAVORITE_PASSINGS, FIRST_SUBSCRIBERS, MILESTONES } from '../sim/milestones';
import { getService } from '../sim/network';
import { subscriberUnits } from '../sim/sales';
import { addLivePlant, makeGridCity, makeTestState, makeTradingState } from '../sim/testing/fixtures';
import type { MilestoneId } from '../sim/types';
import { formatMoney, formatNumber } from './format';
import { milestoneRows } from './milestonesPanel';
import { RATE_SECTION_PIC, rateCardSections, rateGlance } from './rateCard';
import { sentences } from './tapFlag';

describe('the milestones’ rings', () => {
  const row = (state: ReturnType<typeof makeTradingState>, id: MilestoneId) => milestoneRows(state).find((r) => r.id === id)!;

  it('gives every trophy a share from 0 to 1 and a figure of one word until it is earned', () => {
    const state = makeTradingState(20_000);
    state.milestones = [];
    for (const r of milestoneRows(state)) {
      expect(r.share).toBeGreaterThanOrEqual(0);
      expect(r.share).toBeLessThanOrEqual(1);
      expect(r.figure).toMatch(/^\S+$/);
    }
    state.milestones = MILESTONES.map((m) => ({ id: m.id, day: 30 }));
    for (const r of milestoneRows(state)) expect(r).toMatchObject({ share: 1, figure: '' });
  });

  it('counts customers toward their goal', () => {
    const state = makeTradingState(20_000);
    state.milestones = [];
    const now = subscriberUnits(state);
    expect(row(state, 'subscribers100')).toMatchObject({ share: Math.min(1, now / FIRST_SUBSCRIBERS), figure: `${formatNumber(now)}/${formatNumber(FIRST_SUBSCRIBERS)}` });
  });

  it('shows the condition furthest from done when a milestone has two', () => {
    const state = makeTestState(makeGridCity({ cols: 3, rows: 2 }));
    addLivePlant(state, { splitters: 4 });
    const { passings } = getService(state);
    expect(passings).toBeGreaterThan(0);
    // Cheap so far: what is missing is homes.
    state.finance.capex.osp = passings;
    expect(row(state, 'passings1000UnderTarget').figure).toBe(`${formatNumber(passings)}/${formatNumber(EFFICIENT_PASSINGS)}`);
    // Far over the cost target: that is what holds it back.
    const cpp = (CPP_TARGET * EFFICIENT_PASSINGS * 4) / passings;
    state.finance.capex.osp = passings * cpp;
    const dear = row(state, 'passings1000UnderTarget');
    expect(dear.figure).toBe(`${formatMoney(cpp)}/home`);
    expect(dear.share).toBeCloseTo(CPP_TARGET / cpp);
    expect(row(state, 'takeRate30').figure).toMatch(new RegExp(`^(${formatNumber(passings)}/${FAVORITE_PASSINGS}|\\d+%/30%)$`));
  });

  it('fills the cash ring by how much of the month’s costs the bills covered', () => {
    const state = makeTradingState(20_000, 40_000);
    state.milestones = [];
    const losing = row(state, 'cashFlowPositive');
    expect(losing.share).toBeCloseTo(0.5);
    expect(losing.figure).toBe(`${formatMoney(-20_000)}/mo`);
    state.finance.reports = [];
    expect(row(state, 'cashFlowPositive')).toMatchObject({ share: 0, figure: '$0' });
  });
});

describe('the rate card at a glance', () => {
  const rows = rateCardSections().flatMap((s) => s.rows);

  it('prices every tile from the row of the same name', () => {
    const { tiles } = rateGlance();
    for (const t of tiles) {
      const value = rows.find((r) => r.label === t.label)?.value;
      expect(value, t.label).toBeDefined();
      expect(t.price).toMatch(/^\$[\d,]+$/);
      expect(`${t.price}${t.per}`.replace(/\s/g, '')).toBe(value!.replace(/\s/g, ''));
    }
  });

  it('compares a foot of cable each way, dearest last', () => {
    const feet = rateGlance().cable.map((c) => c.perFt);
    expect(feet).toEqual([...feet].sort((a, b) => a - b));
    expect(new Set(feet).size).toBe(3);
  });

  it('has a picture for every section', () => {
    expect(Object.keys(RATE_SECTION_PIC).sort()).toEqual(rateCardSections().map((s) => s.title).sort());
  });
});

describe('a flag’s sentences', () => {
  it('joins reasons and hints, each with its full stop once', () => {
    expect(sentences(['No room', '', 'Draw $5 first.'])).toBe('No room. Draw $5 first.');
    expect(sentences([''])).toBe('');
  });
});
