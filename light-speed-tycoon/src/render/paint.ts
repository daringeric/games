// Repainting a finished model: the same shapes with some of their colours
// swapped, so the kit's three service colours are enough to show a roof in
// any company's.

import * as THREE from 'three';

/** A copy of a vertex-coloured model with every colour that is a key of `swap` (hex) painted its value instead. */
export function repaint(model: THREE.BufferGeometry, swap: Readonly<Record<string, string>>): THREE.BufferGeometry {
  const pairs = Object.entries(swap).map(([from, to]) => [new THREE.Color(from), new THREE.Color(to)] as const);
  const geometry = model.clone();
  const color = geometry.getAttribute('color');
  for (let i = 0; i < color.count; i++) {
    const [r, g, b] = [color.getX(i), color.getY(i), color.getZ(i)];
    const pair = pairs.find(([from]) => Math.abs(from.r - r) + Math.abs(from.g - g) + Math.abs(from.b - b) < 0.004);
    if (pair) color.setXYZ(i, pair[1].r, pair[1].g, pair[1].b);
  }
  return geometry;
}
