// Who every home gets its internet from, in words and colors: you, the cable
// company and, as the years go by, the newcomers. The same names and colors
// everywhere: the roofs on the map (theme.house), its legend, Customers and
// the Competition window.

import { homesByProvider } from '../sim/rivals';
import type { HomesByProvider } from '../sim/rivals';
import type { GameState, RivalId } from '../sim/types';
import { el } from './dom';
import { formatNumber, formatPercent } from './format';

export type ProviderId = 'you' | RivalId;

export interface ProviderRow {
  id: ProviderId;
  /** "You", "Cable", "Wireless", "Satellite" */
  name: string;
  homes: number;
  /** Of every home in town, 0..1. */
  share: number;
}

export const PROVIDER_NAME: Readonly<Record<ProviderId, string>> = { you: 'You', cable: 'Cable', wireless: 'Wireless', satellite: 'Satellite' };

/** You first, then the companies that have homes here (cable always). */
export function providerRows(homes: HomesByProvider): ProviderRow[] {
  const total = Math.max(1, homes.total);
  const row = (id: ProviderId, n: number): ProviderRow => ({ id, name: PROVIDER_NAME[id], homes: n, share: n / total });
  return [row('you', homes.yours), row('cable', homes.cable), row('wireless', homes.wireless), row('satellite', homes.satellite)].filter((r) => r.homes > 0 || r.id === 'you' || r.id === 'cable');
}

/** "18%"; a few homes in a big town are "under 1%", not none. */
function shareText(row: ProviderRow): string {
  return row.homes > 0 && row.share < 0.01 ? 'under 1%' : formatPercent(row.share);
}

/** One bar for the whole town, split by company, each part named with its count under it. */
export function providerBar(state: GameState): HTMLElement {
  const rows = providerRows(homesByProvider(state));
  return el('div', { class: 'providers', attrs: { 'data-testid': 'providers' } }, [
    el('div', { class: 'providers-bar', attrs: { 'aria-hidden': 'true' } }, rows.filter((r) => r.homes > 0).map((r) => el('i', { attrs: { 'data-provider': r.id, style: `flex-grow: ${r.homes}` } }))),
    providerKey(rows),
  ]);
}

/** The companies' colors, names and homes. */
export function providerKey(rows: readonly ProviderRow[]): HTMLElement {
  return el(
    'ul',
    { class: 'providers-key' },
    rows.map((r) =>
      el('li', { attrs: { 'data-provider': r.id } }, [
        el('i', { attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'providers-name', text: r.name }),
        el('b', { class: 'num', text: formatNumber(r.homes) }),
        el('span', { class: 'providers-share', text: shareText(r) }),
      ]),
    ),
  );
}
