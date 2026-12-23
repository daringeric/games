// The town's trees, wild and along streets, and its utility poles: copies of
// the kit's models near the camera, simple stand-ins further off (parcelLayer's
// scheme). Poles are the town's own, whether or not the player's cable is on
// them, so the streets that offer an overhead route can be told at a glance.

import * as THREE from 'three';
import type { City } from '../sim/types';
import { placeStreetTrees, placeTrees } from './decor';
import { hashInt } from './geometry';
import { kitGeometry } from './kit';
import { solid } from './materials';
import type { View } from './parcelLayer';
import { PX_PER_M, polesAlong, townPoles } from './plant';
import { InstancePool, placement } from './pool';
import { poleStandin, treeStandin } from './standins';
import type { Theme } from './theme';

/** The kit's street tree is about this wide (metres across its crown). */
const CROWN_M = 3.9;
/** Heights and offsets of the power wires on a pole (metres). */
const WIRES = [-1.05, 0.42, 1.05] as const;
const WIRE_H = 9.75;
const WIRE_SAG = 0.5;

interface Item {
  x: number;
  y: number;
  model: 'tree' | 'pine' | 'pole';
  matrix: Float32Array;
}

export class TreeLayer {
  readonly group = new THREE.Group();
  private readonly pool = new InstancePool((key) => {
    const [detail, model] = key.split('|');
    if (model === 'pole') return detail === 'full' ? kitGeometry('utility-pole', 'Power only', { without: ['Power lines'] }) : poleStandin();
    if (model === 'pine') return detail === 'full' ? kitGeometry('trees', 'Pine') : treeStandin('pine');
    return detail === 'full' ? kitGeometry('trees', 'Street tree') : treeStandin('tree');
  }, solid);
  private items: Item[] = [];
  private readonly wires = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#7F8D99', transparent: true, opacity: 0.75 }));

  constructor(private readonly theme: Theme) {
    this.wires.visible = false;
    this.group.add(this.pool.group, this.wires);
  }

  setCity(city: City): void {
    const { theme } = this;
    this.items = [];
    placeTrees(city, theme).forEach((t, i) => {
      const h = hashInt(i * 97 + 5);
      const scale = (t.r * 1.65) / CROWN_M;
      this.items.push({ x: t.x, y: t.y, model: h % 4 === 0 ? 'pine' : 'tree', matrix: placement(t.x, t.y, (h % 628) / 100, scale) });
    });
    placeStreetTrees(city, theme).forEach((t, i) => {
      this.items.push({ x: t.x, y: t.y, model: 'tree', matrix: placement(t.x, t.y, (hashInt(i * 53 + 9) % 628) / 100, (t.r * 1.4) / CROWN_M) });
    });
    // The crossarm runs across the street; the pole's street side (+z) faces the road.
    for (const p of townPoles(city, theme)) {
      this.items.push({ x: p.x, y: p.y, model: 'pole', matrix: placement(p.x, p.y, p.eastWest ? Math.PI : -Math.PI / 2, PX_PER_M) });
    }
    this.wires.geometry.dispose();
    this.wires.geometry = this.wireGeometry(city);
  }

  show(view: View): void {
    this.pool.begin();
    for (const it of this.items) {
      const detail = view.detail(it.x, it.y);
      if (detail) this.pool.add(`${detail}|${it.model}`, it.matrix);
    }
    this.pool.end();
  }

  /** Power wires are hair-thin: only worth drawing up close. */
  showWires(on: boolean): void {
    this.wires.visible = on;
  }

  /** Copies of each model shown now (a test read-out). */
  modelCounts(): Record<string, number> {
    return this.pool.counts();
  }

  private wireGeometry(city: City): THREE.BufferGeometry {
    const pos: number[] = [];
    const steps = 6;
    for (const seg of city.segments) {
      if (!seg.hasPoles) continue;
      const eastWest = city.nodes[seg.a]?.y === city.nodes[seg.b]?.y;
      const poles = polesAlong(city, seg.id, this.theme);
      for (let k = 0; k + 1 < poles.length; k++) {
        const a = poles[k];
        const b = poles[k + 1];
        if (!a || !b) continue;
        for (const w of WIRES) {
          const off = -w * PX_PER_M;
          const dx = eastWest ? 0 : off;
          const dy = eastWest ? off : 0;
          for (let i = 0; i < steps; i++) {
            for (const t of [i / steps, (i + 1) / steps]) {
              pos.push(a.x + (b.x - a.x) * t + dx, (WIRE_H - WIRE_SAG * 4 * t * (1 - t)) * PX_PER_M, a.y + (b.y - a.y) * t + dy);
            }
          }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    return g;
  }
}
