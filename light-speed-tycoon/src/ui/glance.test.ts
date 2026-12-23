import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommand } from '../sim/game';
import { quoteSplitter, quoteCabinet, quoteCable } from '../sim/network';
import { deserialize } from '../sim/save';
import type { GameState } from '../sim/types';
import { CAP_WORDS, FLAG_WORDS, costGauge, glanceWords, shortProblem } from './glance';
import type { Glance } from './glance';
import { ToolController } from './tools';
import type { ToolId } from './tools';

/** The most words a map card shows: a name, a few figures each with its caption, a flag or two and what a press does. */
const CARD_WORDS = 22;

function town(): GameState {
  return deserialize(readFileSync(new URL('../sim/testing/v3-town.save.json', import.meta.url), 'utf8'));
}

/** Every card the tools show over a grid of points across the town. */
function cards(state: GameState): { tool: ToolId; glance: Glance | undefined; quiet: boolean; title: string }[] {
  const out: { tool: ToolId; glance: Glance | undefined; quiet: boolean; title: string }[] = [];
  const { width, height } = state.city;
  for (const tool of ['inspect', 'cabinet', 'remove', 'aerial', 'underground'] as ToolId[]) {
    const tools = new ToolController();
    tools.setTool(tool);
    if (tool === 'aerial' || tool === 'underground') tools.click(state, (cmd) => applyCommand(state, cmd), width / 2, height / 2);
    for (let x = 2; x < width; x += 7) {
      for (let y = 2; y < height; y += 7) {
        tools.hoverAt(x, y);
        const card = tools.view(state).card;
        if (card) out.push({ tool, glance: card.glance, quiet: card.quiet ?? false, title: card.title });
      }
    }
  }
  return out;
}

describe('map cards', () => {
  it('say what every figure is, in a word or three', () => {
    const facts = cards(town()).flatMap(({ glance }) => glance?.facts ?? []);
    expect(facts.length).toBeGreaterThan(50);
    for (const fact of facts) {
      expect(fact.cap, fact.label).not.toBe('');
      expect(fact.cap.split(' ').length, fact.cap).toBeLessThanOrEqual(CAP_WORDS);
    }
  });

  it('all have a glance, short enough to take in without reading', () => {
    const seen = new Set<ToolId>();
    for (const { tool, glance, quiet, title } of cards(town())) {
      if (quiet) continue;
      expect(glance, `${tool}: ${title}`).toBeDefined();
      seen.add(tool);
      const words = glanceWords(glance!);
      expect(words.length, `${tool}: ${words.join(' ')}`).toBeLessThanOrEqual(CARD_WORDS);
      for (const flag of glance!.flags ?? []) expect(flag.text.split(/\s+/).length, flag.text).toBeLessThanOrEqual(FLAG_WORDS);
    }
    expect([...seen].sort()).toEqual(['aerial', 'cabinet', 'inspect', 'remove', 'underground']);
  });
});

describe('refusals', () => {
  it('turn the sim’s sentences into a picture and a few words', () => {
    const state = town();
    state.finance.cash = -200;
    const free = state.city.segments.find((s) => !s.hasPoles && !state.network.spans.some((q) => q.segment === s.id))!;
    const cabled = state.network.spans[0]!;
    const cabinet = state.network.cabinets[0]!;
    const full = structuredClone(state);
    full.network.olt.ponPorts = 0;
    const reasons = [
      ...quoteCable(state, [free.id], 'aerial').reasons,
      ...quoteCable(state, [free.id], 'underground').reasons,
      ...quoteCable(state, [cabled.segment], 'underground').reasons,
      ...quoteCabinet(state, cabinet.node).reasons,
      ...quoteSplitter(full, cabinet.id).reasons,
    ];
    const said = reasons.map(shortProblem);
    expect(said.map((f) => f.text)).toEqual(expect.arrayContaining(['No poles here', 'Already has cable', 'Cabinet already here', 'CO is full']));
    for (const flag of said) {
      expect(flag.text.split(/\s+/).length, flag.text).toBeLessThanOrEqual(FLAG_WORDS);
      expect(reasons).toContain(flag.detail);
    }
  });

  it('say how much cash is short, overdrawn or not', () => {
    expect(shortProblem('Not enough cash: need $10,300, have $900').text).toBe('$9,400 short');
    expect(shortProblem('Not enough cash: need $300, have -$200').text).toBe('$500 short');
  });
});

describe('the cost gauge', () => {
  it('puts the target in the middle and stops at the ends', () => {
    expect(costGauge(1000).at).toBe(0.5);
    expect(costGauge(0).at).toBe(0);
    expect(costGauge(9000).at).toBe(1);
    expect(costGauge(500).green).toBe(0.5);
  });
});
