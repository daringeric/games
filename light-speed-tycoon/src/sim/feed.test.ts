// The rule a player can check by eye: every glowing street traces back to the
// CO over glowing cable, whatever is built, unfinished or broken.

import { describe, expect, it } from 'vitest';
import { getFeed } from './feed';
import { newGame } from './game';
import { getService } from './network';
import { Rng } from './rng';
import { segmentsAtNode } from './streets';
import { addLivePlant } from './testing/fixtures';
import type { GameState, SegmentId } from './types';

/** The segments of `set` you can reach from the CO travelling only on `set`. */
function joinedToCo(state: GameState, set: ReadonlySet<SegmentId>): Set<SegmentId> {
  const { city } = state;
  const seen = new Set<SegmentId>();
  const nodes = [city.coNode];
  const visited = new Set(nodes);
  for (let node = nodes.pop(); node !== undefined; node = nodes.pop()) {
    for (const id of segmentsAtNode(city, node)) {
      const seg = city.segments[id];
      if (!seg || !set.has(id)) continue;
      seen.add(id);
      for (const next of [seg.a, seg.b]) if (!visited.has(next)) visited.add(next), nodes.push(next);
    }
  }
  return seen;
}

describe('getFeed', () => {
  it('lights no cable, street or cabinet that is not joined to the CO over lit cable, in any town, with or without breaks', () => {
    let cabinetsLit = 0;
    let darkSeen = 0;
    let feedersSeen = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const state = newGame(seed);
      const { city, network } = state;
      const rng = new Rng(seed * 97);
      // Random cable (about two streets in three, some of it stranded), random cabinets, a few breaks.
      addLivePlant(state, { segments: city.segments.map((s) => s.id).filter(() => rng.next() < 0.66), node: null });
      for (const span of network.spans) if (rng.next() < 0.04) span.outage = { cause: 'storm', storm: null, startDay: 0, daysLeft: 3, repairCost: 100 };
      const nodes = new Set(Array.from({ length: 6 }, () => Math.floor(rng.next() * city.nodes.length)));
      for (const node of nodes) addLivePlant(state, { segments: [], node });
      network.version++;
      const service = getService(state);
      const feed = getFeed(state);
      expect([...joinedToCo(state, feed.carrying)].sort((a, b) => a - b)).toEqual([...feed.carrying]);
      for (const id of service.litSegments) if (!service.interruptedSegments.has(id)) expect(feed.carrying.has(id)).toBe(true);
      for (const span of network.spans) if (span.outage) expect(feed.carrying.has(span.segment)).toBe(false);
      for (const cabinet of network.cabinets) {
        const lit = service.activeCabinets.has(cabinet.id) && !feed.dark.has(cabinet.id);
        const touches = cabinet.node === city.coNode || segmentsAtNode(city, cabinet.node).some((id) => feed.carrying.has(id));
        if (lit) expect(touches).toBe(true), cabinetsLit++;
      }
      darkSeen += feed.dark.size;
      feedersSeen += [...feed.carrying].filter((id) => !service.litSegments.has(id)).length;
    }
    // The towns above really exercise the three cases.
    expect(cabinetsLit).toBeGreaterThan(5);
    expect(darkSeen).toBeGreaterThan(0);
    expect(feedersSeen).toBeGreaterThan(0);
  });
});
