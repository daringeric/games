// Cable as thin tubes: overhead spans sagging from pole to pole at the height
// the fiber really hangs, buried ones lying along the curb. A tube is stored
// as its centre line plus sideways directions, and the cable material pushes
// it out to a radius that follows the zoom (materials.cableMaterial), so a
// route stays easy to follow from above the whole town.

import * as THREE from 'three';
import type { CableMethod, City, SegmentId } from '../sim/types';
import { FIBER_H, PX_PER_M, boreLine, fiberAlong } from './plant';
import { linear } from './soup';
import type { Theme } from './theme';

/** A point on a cable: ground position and height (world px). */
export interface P3 {
  x: number;
  y: number;
  h: number;
}

/** Sag at the middle of a pole-to-pole stretch, and pieces it is drawn in. */
const SAG = 1.2 * PX_PER_M;
const PIECES = 6;
/** A buried cable is shown lying on the ground, this high. */
const BORE_H = 0.5;
const SIDES = 5;

/** The line a street's cable follows for a method, from its node a to its node b. */
export function cablePath(city: City, segment: SegmentId, method: CableMethod, theme: Theme): P3[] {
  if (method === 'underground') return (boreLine(city, segment, theme) ?? []).map((p) => ({ ...p, h: BORE_H }));
  const poles = fiberAlong(city, segment, theme);
  const path: P3[] = [];
  for (let k = 0; k + 1 < poles.length; k++) {
    const a = poles[k];
    const b = poles[k + 1];
    if (!a || !b) continue;
    for (let i = k === 0 ? 0 : 1; i <= PIECES; i++) {
      const t = i / PIECES;
      path.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, h: FIBER_H - SAG * 4 * t * (1 - t) });
    }
  }
  return path;
}

function lengths(path: readonly P3[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1] as P3;
    const b = path[i] as P3;
    out.push((out[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.y - a.y, b.h - a.h));
  }
  return out;
}

/** The stretch of a path between two fractions (0..1) of its length. */
export function cut(path: readonly P3[], from: number, to: number): P3[] {
  const len = lengths(path);
  const total = len[len.length - 1] ?? 0;
  if (total <= 0 || to <= from) return [];
  const at = (d: number): P3 => {
    let i = 1;
    while (i < path.length - 1 && (len[i] ?? 0) < d) i++;
    const a = path[i - 1] as P3;
    const b = path[i] as P3;
    const l0 = len[i - 1] ?? 0;
    const t = Math.max(0, Math.min(1, (d - l0) / ((len[i] ?? 1) - l0 || 1)));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, h: a.h + (b.h - a.h) * t };
  };
  const d0 = from * total;
  const d1 = to * total;
  return [at(d0), ...path.filter((_, i) => (len[i] ?? 0) > d0 + 1e-3 && (len[i] ?? 0) < d1 - 1e-3), at(d1)];
}

/** The path split into dashes of `dash` px with `gap` px between, evenly along it. */
export function dashed(path: readonly P3[], dash: number, gap: number): P3[][] {
  const len = lengths(path);
  const total = len[len.length - 1] ?? 0;
  const n = Math.floor((total + gap) / (dash + gap));
  if (n <= 0) return [];
  const lead = (total - (n * dash + (n - 1) * gap)) / 2;
  return Array.from({ length: n }, (_, i) => cut(path, (lead + i * (dash + gap)) / total, (lead + i * (dash + gap) + dash) / total));
}

/** Collects tubes into one geometry for a cable material. */
export class CableSoup {
  private readonly pos: number[] = [];
  private readonly side: number[] = [];
  private readonly col: number[] = [];
  private readonly index: number[] = [];

  /** Vertices so far: note it before and after a tube to recolour that tube later. */
  get vertices(): number {
    return this.pos.length / 3;
  }

  /** A tube along `path`, closed with rounded ends (`caps`) so runs join up at corners. `thick` scales its radius. */
  tube(path: readonly P3[], color: string, thick = 1, caps = true): void {
    const n = path.length;
    if (n < 2) return;
    const rgb = linear(color);
    const first = this.vertices;
    for (let i = 0; i < n; i++) {
      const p = path[i] as P3;
      const a = path[Math.max(0, i - 1)] as P3;
      const b = path[Math.min(n - 1, i + 1)] as P3;
      const l = Math.hypot(b.x - a.x, b.h - a.h, b.y - a.y) || 1;
      const t = { x: (b.x - a.x) / l, h: (b.h - a.h) / l, y: (b.y - a.y) / l };
      const flat = Math.hypot(t.x, t.y);
      // Its heading on the ground (any will do for one going straight up a pole).
      const d = flat > 1e-6 ? { x: t.x / flat, y: t.y / flat } : { x: 1, y: 0 };
      // Across the cable on the level, and square to both.
      const s = { x: -d.y, y: d.x };
      const u = { x: -t.h * d.x, h: flat, y: -t.h * d.y };
      for (let k = 0; k < SIDES; k++) {
        const angle = (k / SIDES) * Math.PI * 2;
        const c = Math.cos(angle) * thick;
        const v = Math.sin(angle) * thick;
        this.pos.push(p.x, p.h, p.y);
        this.side.push(s.x * c + u.x * v, u.h * v, s.y * c + u.y * v);
        this.col.push(rgb[0], rgb[1], rgb[2], 1);
      }
    }
    for (let i = 0; i + 1 < n; i++) {
      for (let k = 0; k < SIDES; k++) {
        const a = first + i * SIDES + k;
        const b = first + i * SIDES + ((k + 1) % SIDES);
        // Wound to face outward: the top of a cable is what the camera sees.
        this.index.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
      }
    }
    if (!caps) return;
    this.ball(path[0] as P3, color, thick);
    this.ball(path[n - 1] as P3, color, thick);
  }

  /** A bead of cable radius times `thick`: a joint, or a mark on the line. */
  ball(p: P3, color: string, thick = 1): void {
    const rgb = linear(color);
    const first = this.vertices;
    const rings = 3;
    const around = 6;
    for (let i = 0; i <= rings; i++) {
      const lat = (i / rings) * Math.PI - Math.PI / 2;
      for (let k = 0; k < around; k++) {
        const lon = (k / around) * Math.PI * 2;
        this.pos.push(p.x, p.h, p.y);
        this.side.push(Math.cos(lat) * Math.cos(lon) * thick, Math.sin(lat) * thick, Math.cos(lat) * Math.sin(lon) * thick);
        this.col.push(rgb[0], rgb[1], rgb[2], 1);
      }
    }
    for (let i = 0; i < rings; i++) {
      for (let k = 0; k < around; k++) {
        const a = first + i * around + k;
        const b = first + i * around + ((k + 1) % around);
        this.index.push(a, a + around, b, b, a + around, b + around);
      }
    }
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.side), 3));
    g.setAttribute('side', new THREE.BufferAttribute(new Float32Array(this.side), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 4));
    g.setIndex(this.index);
    return g;
  }
}

/** Recolour part of a cable geometry in place (alpha 0 hides it). */
export function recolor(g: THREE.BufferGeometry, start: number, end: number, color: string, alpha = 1): void {
  const attr = g.getAttribute('color') as THREE.BufferAttribute;
  const rgb = linear(color);
  for (let i = start; i < end; i++) attr.setXYZW(i, rgb[0], rgb[1], rgb[2], alpha);
  attr.needsUpdate = true;
}
