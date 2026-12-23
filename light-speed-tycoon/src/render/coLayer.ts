// The central office: where the network starts. The town gives it the middle
// of its crossing, on a paved island with the streets running up to it. The
// player's cable comes off the island's corner pole, or out of its corner
// vault, into the building.

import * as THREE from 'three';
import type { City } from '../sim/types';
import { LEVEL } from './cityLayer';
import { kitGeometry } from './kit';
import { solid } from './materials';
import { CO_SCALE } from './plant';
import { placement } from './pool';
import { Soup } from './soup';
import type { Theme } from './theme';

/** Radius of the island (world px). */
const ISLAND = 29;

/** Height of its walls (world px). */
export const CO_WALL = 4.6 * CO_SCALE;

/** The building's outline on the ground (world px), for the tools' ring around it. */
export function coFootprint(city: City, theme: Theme): { x: number; y: number; w: number; h: number } {
  const n = city.nodes[city.coNode];
  const x = (n?.x ?? 0) * theme.cell;
  const y = (n?.y ?? 0) * theme.cell;
  return { x: x - 6.8 * CO_SCALE, y: y - 5.3 * CO_SCALE, w: 15.2 * CO_SCALE, h: 9.6 * CO_SCALE };
}

export function buildCentralOffice(city: City, theme: Theme): THREE.Group {
  const group = new THREE.Group();
  const node = city.nodes[city.coNode];
  const x = (node?.x ?? 0) * theme.cell;
  const y = (node?.y ?? 0) * theme.cell;
  const soup = new Soup();
  soup.disc(x, y, ISLAND + theme.road.edgeWidth, LEVEL.grit, theme.road.edge, 1, 40);
  soup.disc(x, y, ISLAND, LEVEL.grit + 0.05, theme.lot.plaza, 1, 40);
  const island = new THREE.Mesh(soup.geometry(), solid);
  island.receiveShadow = true;
  const building = new THREE.Mesh(kitGeometry('central-office'), solid);
  building.applyMatrix4(new THREE.Matrix4().fromArray(placement(x, y, 0, CO_SCALE)));
  building.castShadow = true;
  building.receiveShadow = true;
  group.add(island, building);
  return group;
}

/** Free the island's own geometry (the building's is the kit's, shared). */
export function disposeCentralOffice(group: THREE.Group): void {
  for (const child of group.children) if (child instanceof THREE.Mesh && child.geometry !== kitGeometry('central-office')) child.geometry.dispose();
}
