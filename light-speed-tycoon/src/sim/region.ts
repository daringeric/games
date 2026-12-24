// Several towns in one game. The town in view is GameState's own city,
// network, sales, customers, marketing and weather; the others wait in
// GameState.towns with the same fields. So everything written for one town
// works on any of them: put it in view, run it, put the first one back.
//
// Money, loans, circuits to the exchange, milestones and the buyout belong to
// the company, whichever town is in view.
//
// Rules: pure sim (no DOM, Date, Math.random). Towns always take their turn
// in id order, so which one is in view never changes what happens.

import type { GameState, ParkedTown } from './types';

/** The town the company started in. */
export const HOME_TOWN = 0;

/** Every town the company runs, ascending id (just [state.town] with one). */
export function townIds(state: GameState): number[] {
  if (state.towns.length === 0) return [state.town];
  return [state.town, ...state.towns.map((t) => t.id)].sort((a, b) => a - b);
}

/** The town in view, as it waits when another one is. */
function park(state: GameState): ParkedTown {
  const { events, sales, weather, marketing } = state.rng;
  return {
    id: state.town,
    rng: { events, sales, weather, marketing },
    city: state.city,
    network: state.network,
    sales: state.sales,
    customers: state.customers,
    marketing: state.marketing,
    weather: state.weather,
  };
}

/** Put town `id` in view. Throws RangeError for a town the company does not run. */
export function showTown(state: GameState, id: number): void {
  if (id === state.town) return;
  const index = state.towns.findIndex((t) => t.id === id);
  const next = state.towns[index];
  if (!next) throw new RangeError(`No town ${String(id)} in this company`);
  state.towns[index] = park(state);
  state.towns.sort((a, b) => a.id - b.id);
  state.town = next.id;
  Object.assign(state.rng, next.rng);
  state.city = next.city;
  state.network = next.network;
  state.sales = next.sales;
  state.customers = next.customers;
  state.marketing = next.marketing;
  state.weather = next.weather;
}

/** Run fn with town `id` in view, then put the one that was back. */
export function inTown<T>(state: GameState, id: number, fn: () => T): T {
  const here = state.town;
  if (id === here) return fn();
  showTown(state, id);
  try {
    return fn();
  } finally {
    showTown(state, here);
  }
}

/** fn's result for each town, in id order, with that town in view. */
export function mapTowns<T>(state: GameState, fn: (id: number) => T): T[] {
  if (state.towns.length === 0) return [fn(state.town)];
  return townIds(state).map((id) => inTown(state, id, () => fn(id)));
}

/** fn's figure added up over every town. */
export function sumTowns(state: GameState, fn: (state: GameState) => number): number {
  if (state.towns.length === 0) return fn(state);
  let sum = 0;
  for (const n of mapTowns(state, () => fn(state))) sum += n;
  return sum;
}

/** The name of a town the company runs ("" for any other). */
export function townName(state: GameState, id: number): string {
  if (id === state.town) return state.city.name;
  return state.towns.find((t) => t.id === id)?.city.name ?? '';
}
