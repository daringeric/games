// A small mesh builder: flat shapes laid on the ground (roads, lots, overlays,
// rings) and simple solids (the far-away stand-ins for buildings and trees),
// collected into one vertex-coloured geometry. World ground coordinates are
// (x, y) with `level` the height; solids use the kit's metres (x, y up, z).

import * as THREE from 'three';
import type { Rect } from './geometry';

export interface Line {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

const colorCache = new Map<string, readonly [number, number, number]>();
const scratch = new THREE.Color();

/** A hex colour as linear RGB, the space vertex colours are lit in. */
export function linear(hex: string): readonly [number, number, number] {
  let c = colorCache.get(hex);
  if (!c) {
    scratch.set(hex);
    c = [scratch.r, scratch.g, scratch.b];
    colorCache.set(hex, c);
  }
  return c;
}

export class Soup {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];

  get empty(): boolean {
    return this.pos.length === 0;
  }

  get triangles(): number {
    return this.pos.length / 9;
  }

  private vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: readonly [number, number, number], alpha: number): void {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.col.push(c[0], c[1], c[2], alpha);
  }

  /** One flat-shaded triangle, counter-clockwise seen from outside. */
  tri(a: readonly number[], b: readonly number[], c: readonly number[], color: string, alpha = 1): void {
    const [ax = 0, ay = 0, az = 0] = a;
    const [bx = 0, by = 0, bz = 0] = b;
    const [cx = 0, cy = 0, cz = 0] = c;
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const rgb = linear(color);
    this.vertex(ax, ay, az, nx, ny, nz, rgb, alpha);
    this.vertex(bx, by, bz, nx, ny, nz, rgb, alpha);
    this.vertex(cx, cy, cz, nx, ny, nz, rgb, alpha);
  }

  quad(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], color: string, alpha = 1): void {
    this.tri(a, b, c, color, alpha);
    this.tri(a, c, d, color, alpha);
  }

  // Ground shapes ---------------------------------------------------------------

  /** A convex polygon on the ground, its points clockwise on the map (y south). */
  poly(points: readonly (readonly [number, number])[], level: number, color: string, alpha = 1): void {
    const rgb = linear(color);
    const first = points[0];
    if (!first) return;
    for (let i = 1; i + 1 < points.length; i++) {
      const b = points[i];
      const c = points[i + 1];
      if (!b || !c) continue;
      for (const p of [first, c, b]) this.vertex(p[0], level, p[1], 0, 1, 0, rgb, alpha);
    }
  }

  rect(r: Rect, level: number, color: string, alpha = 1): void {
    this.poly([[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]], level, color, alpha);
  }

  roundRect(r: Rect, radius: number, level: number, color: string, alpha = 1, steps = 3): void {
    this.poly(roundRectPoints(r, radius, steps), level, color, alpha);
  }

  disc(x: number, y: number, r: number, level: number, color: string, alpha = 1, segments = 16): void {
    this.poly(circlePoints(x, y, r, segments), level, color, alpha);
  }

  /** A flat stroke along a line; `round` adds a disc at each end. */
  line(l: Line, width: number, level: number, color: string, alpha = 1, round = false): void {
    const len = Math.hypot(l.bx - l.ax, l.by - l.ay);
    if (len <= 0) return;
    const nx = (-(l.by - l.ay) / len) * (width / 2);
    const ny = ((l.bx - l.ax) / len) * (width / 2);
    this.poly([[l.ax - nx, l.ay - ny], [l.bx - nx, l.by - ny], [l.bx + nx, l.by + ny], [l.ax + nx, l.ay + ny]], level, color, alpha);
    if (round) {
      this.disc(l.ax, l.ay, width / 2, level, color, alpha, 12);
      this.disc(l.bx, l.by, width / 2, level, color, alpha, 12);
    }
  }

  /** Dashes along a line, centred on it; returns how many. */
  dashes(l: Line, width: number, dash: number, gap: number, level: number, color: string, alpha = 1, inset = 0): number {
    const len = Math.hypot(l.bx - l.ax, l.by - l.ay);
    const usable = len - 2 * inset;
    const n = Math.floor((usable + gap) / (dash + gap));
    if (n <= 0) return 0;
    const ux = (l.bx - l.ax) / len;
    const uy = (l.by - l.ay) / len;
    const lead = inset + (usable - (n * dash + (n - 1) * gap)) / 2;
    for (let i = 0; i < n; i++) {
      const s = lead + i * (dash + gap);
      const e = s + dash;
      this.line({ ax: l.ax + ux * s, ay: l.ay + uy * s, bx: l.ax + ux * e, by: l.ay + uy * e }, width, level, color, alpha);
    }
    return n;
  }

  /** The outline of a closed polygon (clockwise on the map), `width` wide and centred on its edge. */
  outline(points: readonly (readonly [number, number])[], width: number, level: number, color: string, alpha = 1): void {
    const n = points.length;
    const at = (i: number) => points[(i + n) % n] as readonly [number, number];
    const rgb = linear(color);
    const inner: [number, number][] = [];
    const outer: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const p = at(i);
      const a = at(i - 1);
      const b = at(i + 1);
      const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1;
      const l2 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
      // Mean of the two edges' outward normals.
      let nx = (p[1] - a[1]) / l1 + (b[1] - p[1]) / l2;
      let ny = -(p[0] - a[0]) / l1 - (b[0] - p[0]) / l2;
      const nl = Math.hypot(nx, ny) || 1;
      const miter = Math.min(2, 2 / nl);
      nx = (nx / nl) * miter * (width / 2);
      ny = (ny / nl) * miter * (width / 2);
      inner.push([p[0] - nx, p[1] - ny]);
      outer.push([p[0] + nx, p[1] + ny]);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = outer[i] as [number, number];
      const b = outer[j] as [number, number];
      const c = inner[j] as [number, number];
      const d = inner[i] as [number, number];
      for (const p of [a, c, b, a, d, c]) this.vertex(p[0], level, p[1], 0, 1, 0, rgb, alpha);
    }
  }

  ring(x: number, y: number, r: number, width: number, level: number, color: string, alpha = 1, segments = 28): void {
    this.outline(circlePoints(x, y, r, segments), width, level, color, alpha);
  }

  // Solids (kit metres) -----------------------------------------------------------

  /** A box standing on y, centred on x and z, without its underside. */
  box(w: number, h: number, d: number, color: string, x: number, y: number, z: number, top = color): void {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    const y1 = y + h;
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], top);
    this.quad([x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1], color);
    this.quad([x1, y, z0], [x0, y, z0], [x0, y1, z0], [x1, y1, z0], color);
    this.quad([x1, y, z1], [x1, y, z0], [x1, y1, z0], [x1, y1, z1], color);
    this.quad([x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0], color);
  }

  /** A gable roof over a w x d box, ridge along x. */
  gable(w: number, d: number, h: number, color: string, wall: string, x: number, y: number, z: number, over = 0.5): void {
    const drop = (over * h) / (d / 2);
    const x0 = x - w / 2 - over;
    const x1 = x + w / 2 + over;
    const z0 = z - d / 2 - over;
    const z1 = z + d / 2 + over;
    const y0 = y - drop + 0.12;
    const yr = y + h + 0.12;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, yr, z], [x0, yr, z], color);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, yr, z], [x1, yr, z], color);
    this.tri([x + w / 2, y, z + d / 2], [x + w / 2, y, z - d / 2], [x + w / 2, y + h, z], wall);
    this.tri([x - w / 2, y, z - d / 2], [x - w / 2, y, z + d / 2], [x - w / 2, y + h, z], wall);
  }

  /** A hip roof over a w x d box (w >= d). */
  hip(w: number, d: number, h: number, color: string, x: number, y: number, z: number, over = 0.5): void {
    const W = w / 2 + over;
    const D = d / 2 + over;
    const R = Math.max(0, W - D);
    const y1 = y + 0.2;
    const a = [x - W, y1, z + D];
    const b = [x + W, y1, z + D];
    const c = [x + W, y1, z - D];
    const e = [x - W, y1, z - D];
    const l = [x - R, y1 + h, z];
    const r = [x + R, y1 + h, z];
    this.quad(a, b, r, l, color);
    this.tri(b, c, r, color);
    this.quad(c, e, l, r, color);
    this.tri(e, a, l, color);
  }

  /** An upright cylinder or cone (rt = 0) standing on y. */
  cyl(rt: number, rb: number, h: number, color: string, x: number, y: number, z: number, segments = 8, top = color): void {
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const p = (r: number, a: number, py: number) => [x + r * Math.sin(a), py, z + r * Math.cos(a)];
      const b0 = p(rb, a0, y);
      const b1 = p(rb, a1, y);
      const t0 = p(rt, a0, y + h);
      const t1 = p(rt, a1, y + h);
      if (rt > 0) {
        this.quad(b0, b1, t1, t0, color);
        this.tri(t0, t1, [x, y + h, z], top);
      } else {
        this.tri(b0, b1, t0, color);
      }
    }
  }

  /** A faceted ball. */
  blob(r: number, color: string, x: number, y: number, z: number, squash = 1): void {
    for (const [a, b, c] of ICO_FACES) {
      const p = (i: number) => {
        const v = ICO[i] as readonly [number, number, number];
        return [x + v[0] * r, y + v[1] * r * squash, z + v[2] * r];
      };
      this.tri(p(a), p(b), p(c), color);
    }
  }

  // ---------------------------------------------------------------------------------

  /** The shapes as a geometry; `alpha` keeps each vertex's opacity (for see-through materials). */
  geometry(alpha = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    if (alpha) {
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 4));
    } else {
      const n = this.col.length / 4;
      const rgb = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        rgb[i * 3] = this.col[i * 4] ?? 0;
        rgb[i * 3 + 1] = this.col[i * 4 + 1] ?? 0;
        rgb[i * 3 + 2] = this.col[i * 4 + 2] ?? 0;
      }
      g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    }
    return g;
  }
}

const PHI = (1 + Math.sqrt(5)) / 2;
const ICO: readonly (readonly [number, number, number])[] = (
  [
    [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0], [0, -1, PHI], [0, 1, PHI],
    [0, -1, -PHI], [0, 1, -PHI], [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
  ] as const
).map(([x, y, z]) => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l] as const;
});
const ICO_FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
] as const;

/** Points around a circle, clockwise on the map. */
export function circlePoints(x: number, y: number, r: number, segments = 16): [number, number][] {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return [x + Math.cos(a) * r, y + Math.sin(a) * r];
  });
}

/** Points around a rounded rectangle, clockwise on the map from its top left. */
export function roundRectPoints(r: Rect, radius: number, steps = 3): [number, number][] {
  const q = Math.max(0, Math.min(radius, r.w / 2, r.h / 2));
  const corners: [number, number, number][] = [
    [r.x + q, r.y + q, Math.PI],
    [r.x + r.w - q, r.y + q, Math.PI * 1.5],
    [r.x + r.w - q, r.y + r.h - q, 0],
    [r.x + q, r.y + r.h - q, Math.PI / 2],
  ];
  return corners.flatMap(([cx, cy, start]) =>
    Array.from({ length: steps + 1 }, (_, i): [number, number] => {
      const a = start + (i / steps) * (Math.PI / 2);
      return [cx + Math.cos(a) * q, cy + Math.sin(a) * q];
    }),
  );
}
