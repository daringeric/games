import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommand, newGame } from '../sim/game';
import { plannedService } from '../sim/network';
import { deserialize } from '../sim/save';
import { segmentsAtNode } from '../sim/streets';
import type { GameState } from '../sim/types';
import { buildIdeas } from './ideas';
import { EMPTY_DRAFT, commandsOf, draftOf, edited, isEmpty, nextStage, penciledIn, pruned, stageFor, totalsOf, worthOf } from './planDraft';
import type { Draft } from './planDraft';
import { MAX_NOTES, NOTE_WORDS, junoNotes, missNote } from './planNotes';

const SEEDS = [42, 7, 1234];
const grown = (): GameState => deserialize(readFileSync(new URL('../sim/testing/v3-town.save.json', import.meta.url), 'utf8'));
/** Juno's best plan for `budget`, as a draft. */
const plan = (state: GameState, budget: number): Draft => draftOf(buildIdeas(state, { budget, count: 1 })[0]!);
const frozen = (state: GameState): string => JSON.stringify({ ...state, city: null });

/** Order the draft for real, with money for it. */
function order(state: GameState, draft: Draft): number {
  state.finance.cash = 5_000_000;
  for (const command of commandsOf(state, draft)) expect(applyCommand(state, command)).toMatchObject({ ok: true });
  return 5_000_000 - state.finance.cash;
}

describe('a plan on the table', () => {
  it('costs and passes exactly what ordering it does, and changes nothing before that', () => {
    for (const state of [...SEEDS.map((s) => newGame(s)), grown()]) {
      state.finance.cash = Math.max(state.finance.cash, 900_000);
      const before = frozen(state);
      const draft = plan(state, 600_000);
      const totals = totalsOf(state, draft);
      expect(totals.homes).toBeGreaterThan(0);
      expect(totals.loose).toEqual({ segments: [], cabinets: [] });
      expect(frozen(state)).toBe(before);
      const served = plannedService(state).servingCabinet.size;
      expect(order(state, draft)).toBe(totals.cost);
      expect(plannedService(state).servingCabinet.size - served).toBe(totals.lit.length);
      expect(isEmpty(pruned(state, draft))).toBe(true);
    }
  });

  it('switches a street’s method, erases, and forgets what is built', () => {
    const state = newGame(42);
    const [a, b] = segmentsAtNode(state.city, state.city.coNode) as [number, number];
    const one = edited(EMPTY_DRAFT, { lay: [[a, 'underground'], [b, 'underground']], place: [state.city.coNode] });
    const two = edited(one, { lay: [[a, 'aerial']], erase: [b] });
    expect([...two.cable]).toEqual([[a, 'aerial']]);
    expect(one.cable.get(a)).toBe('underground');
    expect(edited(two, { take: [state.city.coNode] }).cabinets).toEqual([]);
    expect(pruned(state, one)).toBe(one);
    order(state, edited(EMPTY_DRAFT, { lay: [[a, 'underground']] }));
    expect([...pruned(state, one).cable.keys()]).toEqual([b]);
  });

  it('says which pieces have no light', () => {
    const state = newGame(42);
    const whole = plan(state, 300_000);
    const bare = totalsOf(state, { ...whole, cabinets: [] });
    expect(bare).toMatchObject({ homes: 0, cpp: null, band: null });
    expect(bare.dark.length).toBeGreaterThan(0);
    const alone = totalsOf(state, { cable: new Map(), cabinets: whole.cabinets });
    expect(alone.loose.cabinets).toEqual(whole.cabinets.filter((n) => n !== state.city.coNode));
  });

  it('lets the eraser see the draft alone', () => {
    const state = grown();
    expect(penciledIn(state, EMPTY_DRAFT, true).network.spans).toEqual([]);
    expect(penciledIn(state, EMPTY_DRAFT).network.spans).toEqual(state.network.spans);
  });
});

describe('building it in stages', () => {
  it('fits the cash, lights homes at once, and leaves the rest of the plan', () => {
    for (const seed of SEEDS) {
      const state = newGame(seed);
      state.finance.cash = 2_000_000;
      const draft = plan(state, 900_000);
      state.finance.cash = 300_000;
      const totals = totalsOf(state, draft);
      expect(totals.cashAfter).toBeLessThan(0);
      const stage = nextStage(state, draft, totals)!;
      expect(stage.cost).toBeLessThanOrEqual(300_000);
      expect(stage.homes).toBeGreaterThan(0);
      for (const [id, method] of stage.draft.cable) expect(draft.cable.get(id)).toBe(method);
      expect(draft.cabinets).toEqual(expect.arrayContaining([...stage.draft.cabinets]));
      const sum = totalsOf(state, stage.draft);
      expect(sum.loose).toEqual({ segments: [], cabinets: [] });
      expect(sum.cost).toBe(stage.cost);
      order(state, stage.draft);
      const rest = pruned(state, draft);
      expect(rest.cable.size).toBe(draft.cable.size - stage.draft.cable.size);
      // Stage after stage, the whole plan gets built, passing the same homes.
      expect(worthOf(state, rest).homes + stage.homes).toBe(totals.homes);
    }
  });

  it('is nothing when the cash covers it all, or none of it', () => {
    const state = newGame(42);
    state.finance.cash = 3_000_000;
    const draft = plan(state, 300_000);
    expect(nextStage(state, draft, totalsOf(state, draft))).toBeNull();
    state.finance.cash = 2_000;
    expect(nextStage(state, draft, totalsOf(state, draft))).toBeNull();
    expect(stageFor(state, draft, 2_000)).toBeNull();
  });
});

describe('Juno’s notes', () => {
  const words = (text: string, state: GameState) => {
    const name = state.city.segments.find((s) => text.endsWith(s.name))?.name ?? '';
    return text.replace(name, '').split(/\s+/).filter(Boolean).length;
  };

  it('say what the change does, to the dollar, in a few words', () => {
    for (const state of [...SEEDS.map((s) => newGame(s)), grown()]) {
      state.finance.cash = 2_000_000;
      const good = plan(state, 400_000);
      // A plan nobody checked: every street the other way, and some left out.
      const drafts = [
        good,
        { ...good, cabinets: [] },
        { cable: new Map(), cabinets: good.cabinets },
        { ...good, cable: new Map([...good.cable].filter((_, i) => i % 4 !== 3).map(([id]) => [id, 'underground' as const])) },
      ];
      for (const draft of drafts) {
        if (isEmpty(draft)) continue;
        const base = worthOf(state, draft);
        const notes = junoNotes(state, draft);
        expect(notes.length).toBeLessThanOrEqual(MAX_NOTES);
        expect(new Set(notes.map((n) => n.key)).size).toBe(notes.length);
        for (const note of notes) {
          expect(words(note.text, state), note.text).toBeLessThanOrEqual(NOTE_WORDS);
          expect(note.segments.length > 0 || note.node !== null).toBe(true);
          const after = worthOf(state, edited(draft, note.edit));
          expect(after.cost - base.cost).toBe(note.cost);
          expect(after.homes - base.homes).toBe(note.homes);
          if (note.kind === 'add' || note.kind === 'move' || note.kind === 'cabinet') expect(note.homes).toBeGreaterThan(0);
          if (note.kind === 'skip' || note.kind === 'hang') expect(note.cost).toBeLessThan(0);
        }
      }
    }
  });

  it('come to an end when they are followed, and leave a plan that works', () => {
    for (const seed of SEEDS) {
      const state = newGame(seed);
      const far = buildIdeas(state)[0]!.node;
      let draft = edited(EMPTY_DRAFT, { place: [far] });
      let first: string | undefined;
      for (let i = 0; i < 60; i++) {
        const [note] = junoNotes(state, draft);
        if (!note) break;
        first ??= note.kind;
        draft = edited(draft, note.edit);
      }
      if (far !== state.city.coNode) expect(first).toBe('link');
      expect(junoNotes(state, draft)).toEqual([]);
      const totals = totalsOf(state, draft);
      expect(totals.loose).toEqual({ segments: [], cabinets: [] });
      expect(totals.homes).toBeGreaterThan(20);
    }
  });

  it('do not come back once ignored', () => {
    const state = newGame(42);
    const draft = { ...plan(state, 300_000), cabinets: [] };
    const [first] = junoNotes(state, draft);
    expect(first!.kind).toBe('cabinet');
    expect(junoNotes(state, draft, new Set([first!.key])).map((n) => n.key)).not.toContain(first!.key);
  });

  it('are quick on a grown town', () => {
    const state = grown();
    const draft = plan(state, 600_000);
    const t = performance.now();
    junoNotes(state, draft);
    stageFor(state, draft, 200_000);
    expect(performance.now() - t).toBeLessThan(1500);
  });

  it('misses the homes a changed plan leaves out, and gets them back for the price it says', () => {
    const state = newGame(42);
    const from = plan(state, 375_000);
    expect(missNote(state, from, from, 'Plan A')).toBeNull();
    expect(missNote(state, EMPTY_DRAFT, from, 'Plan A')).toBeNull();
    const before = worthOf(state, from);
    // Half of the lit streets gone; and a whole cabinet gone.
    const lit = before.lit.filter((id) => from.cable.has(id));
    for (const edit of [{ erase: lit.filter((_, i) => i % 2 === 0) }, { take: from.cabinets.slice(0, 1) }]) {
      const draft = edited(from, edit);
      const now = worthOf(state, draft);
      const note = missNote(state, draft, from, 'Plan A')!;
      expect(note.kind).toBe('miss');
      expect(note.homes).toBeGreaterThan(0);
      expect(note.segments.every((id) => before.lit.includes(id) && !now.lit.includes(id))).toBe(true);
      const after = worthOf(state, edited(draft, note.edit));
      expect([after.homes - now.homes, after.cost - now.cost]).toEqual([note.homes, note.cost]);
    }
  });
});
