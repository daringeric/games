// Watching a job: which crew it looks at, how far the clock slows, and when it lets go.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyCommand, newGame, runDays } from '../sim/game';
import { getService } from '../sim/network';
import { makeGridCity } from '../sim/testing/fixtures';
import type { GameState } from '../sim/types';
import { WATCH_SECONDS_PER_STREET, doneLine, openOrders, partStatus, pickPart, watchPace } from './jobWatch';
import { GameSession } from './session';

function game(): GameState {
  const state = newGame(7, { city: makeGridCity() });
  state.finance.cash = 1e7;
  return state;
}

describe('openOrders', () => {
  it('lists each cable order as one job, and each cabinet and rebuild, until they are live', () => {
    const state = game();
    applyCommand(state, { type: 'layCable', segments: [0, 1], method: 'underground' });
    applyCommand(state, { type: 'layCable', segments: [9], method: 'aerial' });
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    expect(openOrders(state).map((o) => [o.kind, o.parts.length])).toEqual([
      ['underground', 2],
      ['aerial', 1],
      ['cabinet', 1],
    ]);
    runDays(state, 400);
    expect(openOrders(state)).toEqual([]);
    const span = state.network.spans[2]!;
    span.conversion = { stage: 'permitting', stageDaysLeft: 5, constructDays: 2, cost: 0, orderedDay: state.day };
    expect(openOrders(state)).toEqual([{ kind: 'rebuild', parts: [{ kind: 'rebuild', id: span.id }] }]);
  });

  it('lists the streets of one burying order as one job', () => {
    const state = game();
    applyCommand(state, { type: 'layCable', segments: [0, 1, 2, 3], method: 'aerial' });
    runDays(state, 400);
    const ids = state.network.spans.map((s) => s.id);
    expect(applyCommand(state, { type: 'burySpans', spans: ids.slice(0, 3) }).ok).toBe(true);
    runDays(state, 1);
    expect(applyCommand(state, { type: 'burySpans', spans: ids.slice(3) }).ok).toBe(true);
    expect(openOrders(state).map((o) => [o.kind, o.parts.map((p) => p.id)])).toEqual([
      ['rebuild', ids.slice(0, 3)],
      ['rebuild', ids.slice(3)],
    ]);
  });
});

describe('pickPart', () => {
  it('looks at a crew before a permit, stays with it, and moves on when it is done', () => {
    const state = game();
    applyCommand(state, { type: 'layCable', segments: [0, 1, 2], method: 'underground' });
    const order = openOrders(state)[0]!;
    const [a, b, c] = state.network.spans as [GameState['network']['spans'][0], GameState['network']['spans'][0], GameState['network']['spans'][0]];
    Object.assign(a, { stage: 'permitting', stageDaysLeft: 1 });
    Object.assign(b, { stage: 'constructing', stageDaysLeft: 4 });
    Object.assign(c, { stage: 'constructing', stageDaysLeft: 2 });
    expect(pickPart(state, order, null)?.id).toBe(c.id);
    // Already watching b: stay, though c finishes sooner.
    expect(pickPart(state, order, { kind: 'span', id: b.id })?.id).toBe(b.id);
    b.stage = 'live';
    expect(pickPart(state, order, { kind: 'span', id: b.id })?.id).toBe(c.id);
    c.stage = 'live';
    expect(pickPart(state, order, null)?.id).toBe(a.id);
    a.stage = 'live';
    expect(pickPart(state, order, null)).toBeNull();
  });
});

describe('watchPace', () => {
  it('slows construction to the same time a street however long it takes, and leaves permits alone', () => {
    for (const constructDays of [1, 3, 9]) {
      const pace = watchPace({ stage: 'build', daysLeft: 1, constructDays });
      expect(constructDays / pace).toBeCloseTo(WATCH_SECONDS_PER_STREET);
    }
    expect(watchPace({ stage: 'build', daysLeft: 1, constructDays: 60 })).toBe(1);
    expect(watchPace({ stage: 'permit', daysLeft: 30, constructDays: 3 })).toBe(1);
  });

  it('slows the session clock, and a pause keeps the crew where it is', () => {
    const session = new GameSession(game());
    session.pace = 0.1;
    session.setSpeed(1);
    const day = session.state.day;
    for (let i = 0; i < 20; i++) session.update(0.25);
    expect(session.state.day).toBe(day);
    expect(session.dayFraction).toBeCloseTo(0.5);
    session.setSpeed(0);
    session.update(0.25);
    expect(session.dayFraction).toBeCloseTo(0.5);
    session.setSpeed(1);
    for (let i = 0; i < 21; i++) session.update(0.25);
    expect(session.state.day).toBe(day + 1);
  });
});

describe('doneLine', () => {
  it('says how many homes a finished job lets sign up, or what is still missing', () => {
    const state = game();
    applyCommand(state, { type: 'layCable', segments: [0], method: 'underground' });
    const order = openOrders(state)[0]!;
    runDays(state, 200);
    expect(partStatus(state, order.parts[0]!).stage).toBe('live');
    expect(doneLine(state, order)).toContain('no homes lit yet');
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    runDays(state, 100);
    expect(getService(state).passings).toBeGreaterThan(0);
    expect(doneLine(state, order)).toBe(`Live: ${getService(state).passings} homes can sign up`);
  });
});

describe('JobWatch', () => {
  beforeEach(() => {
    const element = () => {
      const node = {
        children: [] as unknown[],
        dataset: {} as Record<string, string>,
        style: {} as Record<string, string>,
        hidden: false,
        textContent: '',
        className: '',
        innerHTML: '',
        setAttribute: (k: string) => void (k === 'hidden' && (node.hidden = true)),
        addEventListener: () => {},
        append: (...c: unknown[]) => void node.children.push(...c),
      };
      return node;
    };
    vi.stubGlobal('document', { createElement: element });
    vi.stubGlobal('window', {});
  });
  afterEach(() => vi.unstubAllGlobals());

  async function watching() {
    const { JobWatch } = await import('./jobWatch');
    const { Camera } = await import('../render/camera');
    const state = game();
    applyCommand(state, { type: 'layCable', segments: [0], method: 'underground' });
    const session = new GameSession(state);
    const camera = new Camera();
    camera.setBounds({ x: 0, y: 0, w: 1000, h: 1000 });
    camera.setViewport(1000, 800);
    const watch = new JobWatch({ camera, session, workAt: () => ({ x: 500, y: 500 }), focus: () => ({ x: 500, y: 400 }) });
    let t = performance.now();
    const run = (ms: number) => {
      for (const end = t + ms; t < end; t += 16) {
        watch.update(t);
        camera.step(t);
      }
    };
    return { state, session, camera, watch, run };
  }

  it('flies to the crew, slows the clock while it works, and says so when it is done', async () => {
    const { state, session, camera, watch, run } = await watching();
    expect(watch.watchNext()).toBe(true);
    run(3000);
    expect(camera.scale).toBeGreaterThan(3);
    expect(camera.worldToScreen(500, 500).x).toBeCloseTo(500, 0);
    expect(session.pace).toBe(1);
    while (state.network.spans[0]!.stage === 'permitting') runDays(state, 1);
    run(50);
    expect(session.pace).toBeLessThan(1);
    runDays(state, 60);
    run(50);
    expect(session.pace).toBe(1);
    expect(watch.active).toBe(true);
    run(8000);
    expect(watch.active).toBe(false);
    expect(watch.watchNext()).toBe(false);
  });

  it('lets go when the player zooms out to the town or moves the map away, and gives the clock back', async () => {
    for (const leave of ['zoom', 'pan'] as const) {
      const { state, session, camera, watch, run } = await watching();
      while (state.network.spans[0]!.stage === 'permitting') runDays(state, 1);
      expect(watch.watch({ kind: 'span', id: state.network.spans[0]!.id })).toBe(true);
      run(3000);
      expect(session.pace).toBeLessThan(1);
      if (leave === 'zoom') camera.zoomAt(500, 400, 1 / 6);
      else {
        // A small move only loosens the camera; the crew is still in sight.
        camera.panBy(60, 0);
        run(50);
        expect(watch.active).toBe(true);
        camera.panBy(900, 0);
      }
      run(50);
      expect(watch.active, leave).toBe(false);
      expect(session.pace, leave).toBe(1);
    }
  });
});
