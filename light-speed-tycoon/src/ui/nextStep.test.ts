import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommand, newGame, tick } from '../sim/game';
import { subscriberUnits } from '../sim/sales';
import { deserialize } from '../sim/save';
import type { GameState } from '../sim/types';
import { guidePages } from './guide';
import { STEPS_DONE_CUSTOMERS, STEP_COUNT, nextStep } from './nextStep';

const mouse = { touch: false, narrow: false };
const finger = { touch: true, narrow: true };

/** The first streets out of the CO, end to end. */
function route(state: GameState, length: number): { segments: number[]; nodes: number[] } {
  const { city } = state;
  const segments: number[] = [];
  let at = city.coNode;
  const seen = new Set([at]);
  while (segments.length < length) {
    const next = city.segments.find((s) => (s.a === at && !seen.has(s.b)) || (s.b === at && !seen.has(s.a)));
    if (!next) break;
    segments.push(next.id);
    at = next.a === at ? next.b : next.a;
    seen.add(at);
  }
  return { segments, nodes: [...seen] };
}

describe('the next step', () => {
  it('walks a new company from its first cable to its first customers', () => {
    const state = newGame(11);
    const step = (paused = false) => nextStep(state, paused, mouse)?.id ?? null;
    expect(step(true)).toBe('cable');
    state.finance.cash = 5_000_000;
    const { segments, nodes } = route(state, 8);
    expect(applyCommand(state, { type: 'layCable', segments, method: 'aerial' }).ok).toBe(true);
    expect(step(true)).toBe('cabinet');
    expect(applyCommand(state, { type: 'placeCabinet', node: nodes[4]! }).ok).toBe(true);
    // Both ordered: nothing happens until the clock runs.
    expect(step(true)).toBe('play');
    expect(step(false)).toBe('build');

    const seen = new Set<string | null>();
    for (let day = 0; day < 1500 && step() !== 'grow'; day++) {
      tick(state);
      seen.add(step());
    }
    expect([...seen]).toEqual(['build', 'homes', 'grow']);
    expect(nextStep(state, false, mouse)!.how).toMatch(/^Click me\. /);
    expect(nextStep(state, false, finger)!.how).toMatch(/^Tap me\. /);
  });

  it('is over once the company is on its feet', () => {
    const state = deserialize(readFileSync(new URL('../sim/testing/v3-town.save.json', import.meta.url), 'utf8'));
    expect(subscriberUnits(state)).toBeGreaterThanOrEqual(STEPS_DONE_CUSTOMERS);
    expect(nextStep(state, false, mouse)).toBeNull();
  });

  it('says so when a finished cabinet is not joined to the CO', () => {
    const state = newGame(11);
    const { segments, nodes } = route(state, 3);
    applyCommand(state, { type: 'layCable', segments: segments.slice(1), method: 'aerial' });
    applyCommand(state, { type: 'placeCabinet', node: nodes[3]! });
    for (let day = 0; day < 400 && [...state.network.spans, ...state.network.cabinets].some((x) => x.stage !== 'live'); day++) tick(state);
    expect(nextStep(state, false, mouse)?.id).toBe('join');
  });

  it('counts five steps, each with a page of the guide', () => {
    const state = newGame(11);
    const first = nextStep(state, true, finger)!;
    expect(first.n).toBe(1);
    expect(first.n).toBeLessThanOrEqual(STEP_COUNT);
    expect(first.how).toMatch(/at the bottom.*tap the CO/);
    expect(guidePages(finger).map((p) => p.id)).toContain(first.page);
  });
});
