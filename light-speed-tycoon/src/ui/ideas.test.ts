import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommand, newGame, tick } from '../sim/game';
import { getService } from '../sim/network';
import { getFeed } from '../sim/feed';
import { deserialize } from '../sim/save';
import { buildIdeas } from './ideas';

const SEEDS = [42, 7, 1234];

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
      for (let day = 0; day < 400 && state.network.spans.some((s) => s.stage !== 'live'); day++) tick(state);
      const service = getService(state);
      // Homes built meanwhile only add to it.
      expect(service.passings).toBeGreaterThanOrEqual(idea.homes);
      expect(service.activeCabinets.size).toBe(1);
      expect(getFeed(state).carrying.size).toBeGreaterThan(0);
    }
  });

  it('fills in the streets around a cabinet you already have, within the target', () => {
    const state = newGame(42);
    const first = buildIdeas(state)[0]!;
    // Build the cabinet and its cable, but only some of its streets.
    applyCommand(state, { type: 'placeCabinet', node: first.node });
    for (const c of first.commands) if (c.type === 'layCable') applyCommand(state, c);
    const spare = state.network.spans.filter((s) => first.lit.includes(s.segment)).slice(-6);
    for (const s of spare) applyCommand(state, { type: 'removeSpan', span: s.id });
    const again = buildIdeas(state, 8).filter((i) => i.kind === 'streets');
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
