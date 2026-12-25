// Simple versions of the kit's buildings, trees and poles for when they are
// far away: a few dozen triangles each, the same size, placement and colours
// as the full models (kit metres, street side +z), so a town of two thousand
// buildings stays light and nothing jumps when the full model takes over.

import type { BufferGeometry } from 'three';
import type { BuildingId } from './buildings';
import { Soup } from './soup';

/** Service colours, as in the kit: the roof or trim, its dark side, and the walls. */
export const SERVICE_TONE = {
  unserved: { main: '#CFC8BA', dark: '#B9B1A1', wall: '#F0ECE3' },
  passed: { main: '#F6B93B', dark: '#DD9C1E', wall: '#FCF8EF' },
  subscribed: { main: '#E8553A', dark: '#C4402A', wall: '#FCF8EF' },
} as const;
export type Tone = keyof typeof SERVICE_TONE;

const GLASS = '#BDE1F0';
const SLATE = '#9FB4C7';
const LIT = '#FFD15C';

/** Windows in rows across a wall facing the street. */
function windows(s: Soup, xs: readonly number[], ys: readonly number[], w: number, h: number, z: number, lit: (i: number) => boolean): void {
  let i = 0;
  for (const y of ys) {
    for (const x of xs) s.quad([x - w / 2, y, z], [x + w / 2, y, z], [x + w / 2, y + h, z], [x - w / 2, y + h, z], lit(i++) ? LIT : GLASS);
  }
}

/** Share of an apartment building's units that subscribe, as the kit shows it. */
export type Fill = 'none' | 'some' | 'all';

export function buildingStandin(id: BuildingId, tone: Tone, fill: Fill): BufferGeometry {
  const s = new Soup();
  const t = SERVICE_TONE[tone];
  const dark = () => false;
  const lit = (i: number) => fill === 'all' || (fill === 'some' && (i * 7) % 5 < 2);
  switch (id) {
    case 'cottage':
      s.box(8, 3, 6, t.wall, 0, 0, -1.4);
      s.gable(8, 6, 2.3, t.main, t.wall, 0, 2.95, -1.4);
      s.box(3.4, 2.7, 2, t.dark, 0, 0, 2.4);
      windows(s, [-2.6, 2.6], [1.1], 1.4, 1.2, 1.66, dark);
      break;
    case 'ranch':
      s.box(8.4, 2.7, 5.4, t.wall, -1.8, 0, -1.6);
      s.hip(8.4, 5.4, 1.7, t.main, -1.8, 2.6, -1.6, 0.6);
      s.box(3.9, 0.24, 5.2, t.dark, 4.3, 2.55, -1.5);
      windows(s, [-4.4, 0.6], [0.95], 1.8, 1.2, 1.16, dark);
      s.quad([-2.75, 0.2, 1.17], [-1.65, 0.2, 1.17], [-1.65, 2.3, 1.17], [-2.75, 2.3, 1.17], t.dark);
      break;
    case 'two-story':
      s.box(6.7, 5.65, 6.2, t.wall, -1.6, 0, -1.6);
      s.gable(6.6, 6.2, 2.3, t.main, t.wall, -1.6, 5.6, -1.6);
      s.box(4.4, 2.8, 6, t.wall, 3.7, 0, -1.8, t.main);
      windows(s, [-3.5, 0.1], [1, 3.75], 1.25, 1.25, 1.52, dark);
      s.quad([-2.15, 0.2, 1.54], [-1.05, 0.2, 1.54], [-1.05, 2.3, 1.54], [-2.15, 2.3, 1.54], t.dark);
      break;
    case 'farmhouse':
      s.box(6.4, 3.2, 6, t.wall, -3.6, 0, -2.2);
      s.gable(6.4, 6, 2.9, t.main, t.wall, -3.6, 3.15, -2.2);
      s.box(7.6, 0.2, 2.1, t.dark, -3.6, 2.5, 1.7);
      s.box(5, 3.2, 4.6, '#B9543F', 5, 0, -3.6);
      s.gable(5, 4.6, 2, '#CFC8BA', '#B9543F', 5, 3.15, -3.6, 0.35);
      s.cyl(1.05, 1.05, 6, '#BCC6CF', 1.35, 0, -5, 7);
      break;
    case 'corner-shop':
      s.box(9.2, 4.6, 7.2, t.wall, 0, 0, -1.4, t.main);
      s.quad([-4.6, 2.8, 3.6], [4.6, 2.8, 3.6], [4.6, 3.3, 2.1], [-4.6, 3.3, 2.1], t.main);
      windows(s, [-2.4, 2.6], [0.85], 2.8, 1.7, 2.24, dark);
      s.box(1.5, 0.95, 1.4, '#BCC6CF', 2.4, 4.6, -2.6);
      break;
    case 'diner':
      s.box(12, 1.25, 5.5, t.main, 0, 0, -1.8);
      s.box(11.6, 2.3, 5.2, t.wall, 0, 1.25, -1.8);
      s.box(12.4, 0.5, 5.8, '#BCC6CF', 0, 3.55, -1.8, '#FCF8EF');
      windows(s, [-4.2, -2.2, 2.2, 4.2], [1.55], 1.7, 1.35, 0.84, dark);
      s.cyl(0.95, 0.7, 1.35, '#FFFFFF', 2.2, 5.3, -0.6, 8, t.main);
      break;
    case 'office':
      for (let f = 0; f < 3; f++) {
        s.box(10, 0.9, 7.6, t.wall, 0, f * 3.1, -1.8);
        s.box(9.9, 2.2, 7.5, GLASS, 0, f * 3.1 + 0.9, -1.8);
      }
      s.box(10.4, 0.6, 8, t.main, 0, 9.3, -1.8);
      s.box(3.6, 0.26, 1.7, t.main, 0, 2.8, 2.8);
      break;
    case 'walk-up':
      s.box(14, 6, 7.4, '#E2D5BC', 0, 0, -2.4);
      s.hip(14, 7.4, 2, t.main, 0, 5.9, -2.4, 0.6);
      s.box(14.2, 0.2, 7.6, t.dark, 0, 2.86, -2.4);
      s.box(4, 0.2, 1.7, '#D5D8D6', 0, 3, 2.1);
      windows(s, [-5.6, -3.2, 3.2, 5.6], [1, 4], 1.4, 1.4, 1.34, lit);
      break;
    case 'mid-rise':
      s.box(12, 3.4, 8.4, '#7F98AF', 0, 0, -2.4);
      s.box(12, 11.6, 8.4, SLATE, 0, 3.4, -2.4);
      s.box(12.5, 0.7, 8.9, t.main, 0, 15, -2.4, '#EFE8DA');
      s.box(2.8, 1.8, 2.6, '#C9D6E2', -3, 15.6, -3.6);
      s.box(4.4, 0.24, 1.9, t.main, -2, 2.85, 2.6);
      windows(s, [-4.5, -1.5, 1.5, 4.5], [4.2, 7.1, 10, 12.9], 1.6, 1.5, 1.84, lit);
      break;
    case 'tower':
      s.box(13, 3.6, 10.6, '#7F98AF', 0, 0, -1.6, t.main);
      s.box(9.4, 21.6, 8, SLATE, 0, 3.9, -2);
      s.box(10, 0.8, 8.6, t.main, 0, 25.46, -2);
      s.box(5.4, 2.4, 4.6, '#C9D6E2', 0, 26.2, -2.2, t.dark);
      s.cyl(0.08, 0.16, 4, '#BCC6CF', 0, 28.6, -2.2, 4);
      windows(s, [-3, 0, 3], [4.7, 7.3, 10, 12.6, 15.4, 18, 20.8, 23.4], 1.9, 1.5, 2.04, lit);
      break;
  }
  return s.geometry();
}

export type TreeId = 'tree' | 'pine';

export function treeStandin(id: TreeId): BufferGeometry {
  const s = new Soup();
  if (id === 'pine') {
    s.cyl(0.2, 0.26, 1.3, '#74492A', 0, 0, 0, 4);
    s.cyl(0, 1.8, 2.6, '#5FA647', 0, 1, 0, 6);
    s.cyl(0, 1.3, 2.6, '#7CC25E', 0, 2.7, 0, 6);
  } else {
    s.cyl(0.2, 0.28, 2.4, '#74492A', 0, 0, 0, 4);
    s.blob(1.75, '#7CC25E', 0, 3.55, 0, 0.95);
    s.blob(1.05, '#9AD67F', 0.65, 4.35, 0.5, 0.85);
  }
  return s.geometry();
}

/** A town pole from afar: a stick, a crossarm and a hint of insulators. */
export function poleStandin(): BufferGeometry {
  const s = new Soup();
  s.cyl(0.13, 0.2, 10.4, '#9A6638', 0, 0, 0, 5);
  s.box(0.2, 0.24, 2.5, '#74492A', 0, 9.4, 0);
  return s.geometry();
}
