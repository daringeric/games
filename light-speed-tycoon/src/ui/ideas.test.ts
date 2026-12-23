import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameState } from '../sim/types';
import { applyCommand, newGame, tick } from '../sim/game';
import { getService } from '../sim/network';
import { getFeed } from '../sim/feed';
import { deserialize } from '../sim/save';
import { areaProgress, buildIdeas, cashToKeep, ideaBudget, percentOf, trackAreas } from './ideas';
import type { Idea } from './ideas';
import { OLT_CARD_COST, OLT_MAX_CARDS } from '../sim/balance';

const SEEDS = [42, 7, 1234];

/** Build everything ordered, with money enough to live on meanwhile. */
function buildAll(state: GameState): void {
  state.finance.cash = 5_000_000;
  for (let day = 0; day < 500 && (state.network.spans.some((s) => s.stage !== 'live') || state.network.cabinets.some((c) => c.stage !== 'live')); day++) tick(state);
}

describe('the engineer’s ideas', () => {
  it('offers separate places, the ones you can pay for first and the cheapest per home first', () => {
    for (const seed of SEEDS) {
      const state = newGame(seed);
      const ideas = buildIdeas(state);
      expect(ideas.length).toBeGreaterThan(0);
      expect(ideas[0]!.ok).toBe(true);
      for (let i = 1; i < ideas.length; i++) {
        const [a, b] = [ideas[i - 1]!, ideas[i]!];
        if (a.ok === b.ok) expect(b.cpp).toBeGreaterThanOrEqual(a.cpp);
        else expect(a.ok).toBe(true);
      }
      expect(new Set(ideas.map((i) => i.node)).size).toBe(ideas.length);
    }
  });

  it('lists every street of the build once per method, with its length', () => {
    const state = newGame(42);
    for (const idea of buildIdeas(state)) {
      const listed = idea.steps.flatMap((s) => s.segments).sort((a, b) => a - b);
      expect(listed).toEqual([...idea.aerial, ...idea.underground].sort((a, b) => a - b));
      expect(idea.steps.reduce((ft, s) => ft + s.feet, 0)).toBeCloseTo(idea.needs.aerialFt + idea.needs.undergroundFt);
      for (const step of idea.steps) for (const id of step.segments) expect(state.city.segments[id]!.name).toBe(step.street);
    }
  });

  it('costs what it says, and lights the homes it says, joined to the CO', () => {
    for (const seed of SEEDS) {
      const state = newGame(seed);
      const idea = buildIdeas(state)[0]!;
      const before = state.finance.cash;
      for (const command of idea.commands) expect(applyCommand(state, command).ok).toBe(true);
      expect(before - state.finance.cash).toBe(idea.cost);
      expect(state.finance.cash).toBe(idea.cashAfter);
      buildAll(state);
      const service = getService(state);
      // Homes built meanwhile only add to it.
      expect(service.passings).toBeGreaterThanOrEqual(idea.homes);
      expect(service.activeCabinets.size).toBe(idea.cabinets.length);
      expect(getFeed(state).carrying.size).toBeGreaterThan(0);
    }
  });

  it('fills in the streets around a cabinet you already have, within the target', () => {
    const state = newGame(42);
    // The core and some of its streets; the rest is still to come.
    const node = buildIdeas(state)[0]!.node;
    for (const command of buildIdeas(state, { budget: 120_000, at: node })[0]!.commands) applyCommand(state, command);
    const again = buildIdeas(state, { count: 8, budget: 40_000 }).filter((i) => i.kind === 'streets');
    for (const idea of again) {
      expect(idea.cpp).toBeLessThanOrEqual(1000);
      expect(idea.commands.every((c) => c.type === 'layCable')).toBe(true);
      const before = state.finance.cash;
      const copy = structuredClone(state);
      for (const command of idea.commands) expect(applyCommand(copy, command).ok).toBe(true);
      expect(before - copy.finance.cash).toBe(idea.cost);
    }
    expect(again.length).toBeGreaterThan(0);
  });

  it('says what is missing when the cash does not cover any of it', () => {
    const state = newGame(42);
    state.finance.cash = 500;
    const ideas = buildIdeas(state);
    expect(ideas.length).toBeGreaterThan(0);
    for (const idea of ideas) {
      expect(idea.ok).toBe(false);
      expect(idea.problems[0]!.text).toMatch(/^\$[\d,]+ short$/);
    }
  });

  it('is quick on a grown town', () => {
    const state = deserialize(readFileSync(new URL('../sim/testing/v3-town.save.json', import.meta.url), 'utf8'));
    const t = performance.now();
    buildIdeas(state);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('the size of the plan', () => {
  const lits = (idea: Idea) => new Set(idea.lit);

  it('never costs more than the budget, and builds more with more', () => {
    for (const seed of SEEDS) {
      const state = newGame(seed);
      let homes = 0;
      for (const budget of [150_000, 300_000, 500_000, 750_000]) {
        const ideas = buildIdeas(state, { budget });
        for (const idea of ideas) {
          expect(idea.cost).toBeLessThanOrEqual(budget);
          expect(idea.over).toBe(0);
          expect(idea.ok).toBe(true);
        }
        const best = Math.max(...ideas.map((i) => i.homes));
        expect(best).toBeGreaterThan(homes);
        homes = best;
      }
    }
  });

  it('joins several areas in one plan that can be ordered as it is, each street once', () => {
    for (const seed of SEEDS) {
      const state = newGame(seed);
      const idea = buildIdeas(state)[0]!;
      expect(idea.areas.length).toBeGreaterThan(1);
      expect(idea.cabinets.length).toBeGreaterThan(1);
      const cable = [...idea.aerial, ...idea.underground];
      expect(new Set(cable).size).toBe(cable.length);
      expect(lits(idea).size).toBe(idea.lit.length);
      const before = state.finance.cash;
      for (const command of idea.commands) expect(applyCommand(state, command).ok).toBe(true);
      expect(before - state.finance.cash).toBe(idea.cost);
      expect(state.network.cabinets.map((c) => c.node).sort((a, b) => a - b)).toEqual([...idea.cabinets].sort((a, b) => a - b));
      buildAll(state);
      expect(getService(state).activeCabinets.size).toBe(idea.cabinets.length);
      expect(getService(state).passings).toBeGreaterThanOrEqual(idea.homes);
    }
  });

  it('shows the smallest good build, and by how much it is over, when nothing good fits the budget', () => {
    const state = newGame(42);
    const ideas = buildIdeas(state, { budget: 5_000 });
    expect(ideas.length).toBeGreaterThan(0);
    for (const idea of ideas) {
      expect(idea.ok).toBe(true);
      expect(idea.cost).toBeLessThanOrEqual(state.finance.cash);
      expect(idea.over).toBe(idea.cost - 5_000);
      expect(idea.problems[0]!.text).toMatch(/^\$[\d,]+ over budget$/);
    }
    expect(ideas[0]!.cost).toBe(Math.min(...ideas.map((i) => i.cost)));
    expect(ideas[0]!.cost).toBeLessThan(200_000);
  });

  it('leaves the game as it was', () => {
    const state = newGame(7);
    const before = JSON.stringify(state);
    buildIdeas(state);
    buildIdeas(state, { budget: 90_000 });
    expect(JSON.stringify(state)).toBe(before);
  });

  it('buys the line card first when the CO is out of ports, and says when it holds no more', () => {
    const state = newGame(42);
    state.network.olt.ponPorts = 1;
    const idea = buildIdeas(state)[0]!;
    expect(idea.cards).toBeGreaterThan(0);
    expect(idea.commands.filter((c) => c.type === 'addOltCard')).toHaveLength(idea.cards);
    const before = state.finance.cash;
    for (const command of idea.commands) expect(applyCommand(state, command).ok).toBe(true);
    expect(before - state.finance.cash).toBe(idea.cost);
    expect(idea.core).toBeGreaterThan(OLT_CARD_COST);
    const full = newGame(42);
    full.network.olt.cards = OLT_MAX_CARDS;
    full.network.olt.ponPorts = 1;
    expect(buildIdeas(full)[0]!.spare).toBe('ports');
  });

  it('turns a share of the cash into a round budget', () => {
    expect(ideaBudget(750_000, 0.5)).toBe(375_000);
    expect(ideaBudget(123_456, 0.5)).toBe(61_000);
    expect(ideaBudget(9_870, 0.25)).toBe(2_400);
    expect(ideaBudget(-5_000, 1)).toBe(0);
  });
});

describe('the areas', () => {
  it('counts what is lit, ordered and planned, and gets there once it is built', () => {
    for (const seed of SEEDS) {
      const state = newGame(seed);
      const idea = buildIdeas(state, { budget: 250_000 })[0]!;
      const [area] = idea.areas;
      expect(area!.now).toEqual({ homes: expect.any(Number), lit: 0, ordered: 0 });
      expect(area!.fresh).toBe(true);
      expect(area!.after.ordered).toBe(idea.homes);
      expect(idea.areas.reduce((n, a) => n + a.core + a.streets, 0)).toBe(idea.cost);
      for (const command of idea.commands) applyCommand(state, command);
      const ordered = areaProgress(state, area!.node);
      expect(ordered).toEqual({ homes: area!.after.homes, lit: 0, ordered: idea.homes });
      expect(trackAreas(state).map((t) => t.node)).toEqual(idea.areas.map((a) => a.node));
      buildAll(state);
      const built = areaProgress(state, area!.node);
      expect(built.lit).toBe(built.ordered);
      expect(built.lit).toBeGreaterThan(0);
    }
  });

  it('puts the core before every other street, and the way out to the CO in it', () => {
    const idea = buildIdeas(newGame(42))[0]!;
    const firstStreet = idea.steps.findIndex((s) => !s.core);
    expect(idea.steps.slice(firstStreet).every((s) => !s.core)).toBe(true);
    expect(idea.core).toBeGreaterThan(0);
    expect(idea.core).toBeLessThan(idea.cost);
  });

  it('plans one area alone: more of it with more money, and all of it in the end', () => {
    const state = newGame(42);
    const node = buildIdeas(state)[0]!.node;
    let built = 0;
    for (const budget of [120_000, 200_000, 750_000]) {
      const [idea, ...others] = buildIdeas(state, { budget, at: node });
      expect(others).toEqual([]);
      expect(idea!.node).toBe(node);
      expect(idea!.cost).toBeLessThanOrEqual(budget);
      expect(idea!.homes).toBeGreaterThan(built);
      built = idea!.homes;
    }
    // Part of it now, the rest later: together they finish it.
    for (const command of buildIdeas(state, { budget: 120_000, at: node })[0]!.commands) applyCommand(state, command);
    const [tracked] = trackAreas(state);
    expect(tracked!.now.ordered).toBeLessThan(tracked!.now.homes);
    const rest = buildIdeas(state, { at: node })[0]!;
    expect(rest.kind).toBe('streets');
    expect(rest.cost).toBe(tracked!.finish!.cost);
    expect(rest.areas[0]!.after.ordered).toBe(rest.areas[0]!.after.homes);
    for (const command of rest.commands) expect(applyCommand(state, command).ok).toBe(true);
    expect(trackAreas(state)[0]!.finish).toBeNull();
    expect(buildIdeas(state, { at: node })).toEqual([]);
  });

  it('never rounds up to finished', () => {
    expect(percentOf(0, 300)).toBe(0);
    expect(percentOf(1, 300)).toBe(1);
    expect(percentOf(299, 300)).toBe(99);
    expect(percentOf(300, 300)).toBe(100);
  });
});

describe('the cash to keep', () => {
  it('grows with the build, and warns before the company would run dry', () => {
    const state = newGame(42);
    const small = buildIdeas(state, { budget: 150_000 })[0]!;
    const all = buildIdeas(state)[0]!;
    expect(cashToKeep(state, all)).toBeGreaterThan(cashToKeep(state, small));
    expect(all.cashAfter).toBeLessThan(cashToKeep(state, all));
    expect(small.cashAfter).toBeGreaterThan(cashToKeep(state, small));
  });
});
