// Where the light really is: which cable carries the signal from the central
// office (CO) today, and which cabinets an outage has cut off. The rule for
// who can sign up is network.computeService; this answers what a player sees
// on the map, where every glowing street must trace back to the CO.
//
// Pure and derived: nothing here is saved.

import { getService } from './network';
import { shortestPath } from './streets';
import type { CabinetId, GameState, Network, SegmentId, ServiceSnapshot, StreetSegment } from './types';

export interface Feed {
  /**
   * Cable with light doing work on it today, ascending: the streets a cabinet
   * lights, plus the feeder joining each lit cabinet to the CO (whether or not
   * that feeder is within a cabinet's reach itself). Always one piece with the
   * CO: follow any of it and you get there over the rest.
   */
  carrying: ReadonlySet<SegmentId>;
  /** The shortest cable from the CO to each active cabinet as built (outages ignored): the trunk. */
  trunk: ReadonlySet<SegmentId>;
  /** Active cabinets (ServiceSnapshot.activeCabinets) an outage has cut off from the CO: dark until it is repaired. */
  dark: ReadonlySet<CabinetId>;
}

const cache = new WeakMap<GameState, { network: Network; version: number; feed: Feed }>();

/** The network's feed today (see Feed). Memoized on (state, network.version). */
export function getFeed(state: GameState): Feed {
  const { network } = state;
  const service = getService(state);
  const cached = cache.get(state);
  if (cached && cached.network === network && cached.version === network.version) return cached.feed;
  const feed = computeFeed(state, service);
  cache.set(state, { network, version: network.version, feed });
  return feed;
}

function computeFeed(state: GameState, service: ServiceSnapshot): Feed {
  const { city, network } = state;
  const out = new Set<SegmentId>(network.spans.filter((s) => s.stage === 'live' && s.outage !== null).map((s) => s.segment));
  const built = (street: StreetSegment) => (service.connectedSegments.has(street.id) ? street.lengthFt : Infinity);
  const working = (street: StreetSegment) => (out.has(street.id) ? Infinity : built(street));
  const trunk = new Set<SegmentId>();
  const feeder = new Set<SegmentId>();
  const dark = new Set<CabinetId>();
  for (const cabinet of network.cabinets) {
    if (!service.activeCabinets.has(cabinet.id)) continue;
    const asBuilt = shortestPath(city, city.coNode, cabinet.node, built) ?? [];
    for (const id of asBuilt) trunk.add(id);
    const today = out.size === 0 ? asBuilt : shortestPath(city, city.coNode, cabinet.node, working);
    if (today === null) dark.add(cabinet.id);
    else for (const id of today) feeder.add(id);
  }
  const lit = [...service.litSegments].filter((id) => !service.interruptedSegments.has(id));
  return { carrying: new Set([...lit, ...feeder].sort((a, b) => a - b)), trunk, dark };
}
