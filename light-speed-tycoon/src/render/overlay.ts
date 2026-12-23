// Tool feedback drawn over the map: cable run previews on the very poles (or
// along the very curb) they will use, the snapped node, a ghost cabinet, hover
// highlights, the cabinet tool's coverage shading and the building tells a
// planned route would serve. Described by a plain OverlaySpec so tool logic
// stays free of three.js; each part is redrawn only when its piece of the spec
// changes (and nothing is compared when the spec object is the same one as
// last frame, which the tools' memoized view guarantees).

import * as THREE from 'three';
import type { CableMethod, CabinetId, City, NodeId, ParcelId, SegmentId, StreetClass } from '../sim/types';
import { buildingPlans } from './buildings';
import { CableSoup, cablePath } from './cables';
import { LEVEL, segmentLine } from './cityLayer';
import { coFootprint } from './coLayer';
import { lotRect, streetLattice } from './geometry';
import { kitGeometry } from './kit';
import { cableMaterial, ink, inkOnTop } from './materials';
import { cabinetCenter } from './networkLayer';
import type { Pin } from './pins';
import { PX_PER_M, polesAlong } from './plant';
import { placement } from './pool';
import { Soup, roundRectPoints } from './soup';
import type { Line } from './soup';
import type { Theme } from './theme';

/** A street inside a planned cabinet's reach. */
export interface ReachShade {
  id: SegmentId;
  /** Distance as a fraction of the reach: 0 at the cabinet, approaching 1 at the edge. */
  t: number;
  /** Another active cabinet already serves it (drawn as a muted hatch). */
  elsewhere: boolean;
  /** A cabinet here would light it on today's live cable (drawn solid); the rest need cable first. */
  lit: boolean;
}

/** One existing cabinet's coverage, shown while the cabinet tool is active. */
export interface CoverageShade {
  cabinet: CabinetId;
  /** Lit streets it serves (ServiceSnapshot.cabinetCoverage). */
  lit: readonly SegmentId[];
  /** Streets within its reach along streets (cable or not): a faint outline. */
  reach: readonly SegmentId[];
}

export interface OverlaySpec {
  /** Planned cable run; `fresh` are the segments that would get new cable. */
  path?: { segments: readonly SegmentId[]; fresh: readonly SegmentId[]; method: CableMethod; ok: boolean };
  /** A whole build at once (the engineer's idea): the streets for each method, all new cable. */
  build?: { aerial: readonly SegmentId[]; underground: readonly SegmentId[]; cabinets?: readonly NodeId[]; ok: boolean };
  /** Node a cable run starts from. */
  origin?: NodeId;
  /** Node under the cursor. */
  snap?: NodeId;
  cabinet?: { node: NodeId; ok: boolean };
  segment?: { id: SegmentId; tone: 'remove' | 'inspect' };
  parcel?: ParcelId;
  /** The street serving the hovered building (Parcel.segment). */
  serving?: SegmentId;
  /** A ring around an existing cabinet: a splitter target, or one the remove tool would take out. */
  ring?: { node: NodeId; tone: 'cabinet' | 'remove' };
  /** Cabinet placement preview: in-reach streets shaded by distance. */
  reach?: readonly ReachShade[];
  /** Existing cabinets' actual coverage (tinted per cabinet) and street reach (faint outline). */
  coverage?: readonly CoverageShade[];
  /** Buildings a planned route would serve: their drop points are emphasized. */
  served?: readonly ParcelId[];
  /** Buildings along a planned route that face another street: outlined in the blocked color. */
  wrongSide?: readonly ParcelId[];
}

/** Distance bands the reach shading is batched into. */
const REACH_BANDS = 4;

/**
 * Three meshes: `context` (existing cabinets' coverage) and `lines` (street
 * highlights, reach shading, route bands, lot outlines) lie on the ground,
 * behind the buildings; `marks` (rings and drop points) show through
 * everything. The planned cable itself is a tube like the real one.
 */
export class OverlayLayer {
  readonly group = new THREE.Group();
  /** Existing cabinets' coverage: changes only with the network, not with the pointer. */
  private readonly context: THREE.Mesh;
  private readonly lines: THREE.Mesh;
  private readonly marks: THREE.Mesh;
  private readonly plan: THREE.Mesh;
  private readonly planLook = cableMaterial(false);
  /** The planned cabinets: one for the tool, as many as a whole build has. */
  private readonly ghosts: THREE.Mesh[] = [];
  private spec: OverlaySpec | null = null;
  private city: City | null = null;
  private contextKey = '';
  private key = '';
  /** Marks are drawn larger from high above, in whole steps. */
  private grow = 1;
  /** Redraws of the coverage context (a test read-out). */
  contextRedraws = 0;
  /** Symbols to show with the tool's marks: the ghost cabinet's. */
  pins: Pin[] = [];

  private readonly newGhost: () => THREE.Mesh;

  constructor(private readonly theme: Theme) {
    const mesh = (material: THREE.Material, order: number) => {
      const m = new THREE.Mesh(new THREE.BufferGeometry(), material);
      m.frustumCulled = false;
      m.visible = false;
      m.renderOrder = order;
      this.group.add(m);
      return m;
    };
    this.context = mesh(ink, 2);
    this.lines = mesh(ink, 3);
    this.marks = mesh(inkOnTop, 50);
    this.plan = mesh(this.planLook.material, 4);
    const ghostLook = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.8 });
    this.newGhost = () => {
      const ghost = mesh(ghostLook, 51);
      ghost.matrixAutoUpdate = false;
      this.ghosts.push(ghost);
      return ghost;
    };
  }

  /** Redraw for a new spec; returns false when nothing changed. */
  draw(city: City, spec: OverlaySpec): boolean {
    if (spec === this.spec && city === this.city) return false;
    const cityChanged = city !== this.city;
    this.spec = spec;
    this.city = city;
    const { coverage, ...rest } = spec;
    const contextKey = coverage ? JSON.stringify(coverage) : '';
    const key = JSON.stringify(rest);
    let changed = false;
    if (cityChanged || contextKey !== this.contextKey) {
      this.contextKey = contextKey;
      const soup = new Soup();
      if (coverage) this.drawCoverage(soup, city, coverage);
      this.replace(this.context, soup);
      this.contextRedraws++;
      changed = true;
    }
    if (cityChanged || key !== this.key) {
      this.key = key;
      this.redraw(city, rest);
      changed = true;
    }
    return changed;
  }

  /** Follow the zoom: the planned cable's thickness, and the size of the marks. Returns whether the marks were redrawn. */
  setScale(scale: number): boolean {
    this.planLook.radius.value = Math.max(0.6, Math.min(9, 2.6 / scale));
    const grow = Math.max(1, Math.min(3, Math.round((1.1 / scale) * 2) / 2));
    if (grow === this.grow) return false;
    this.grow = grow;
    if (!this.city || !this.spec) return false;
    this.redraw(this.city, this.spec);
    return true;
  }

  private redraw(city: City, spec: OverlaySpec): void {
    const lines = new Soup();
    this.drawLines(lines, city, spec);
    this.drawOutlines(lines, city, spec);
    this.replace(this.lines, lines);
    const marks = new Soup();
    this.drawMarks(marks, city, spec);
    this.replace(this.marks, marks);
    this.drawPlan(city, spec);
    this.drawGhost(city, spec);
  }

  private replace(mesh: THREE.Mesh, soup: Soup): void {
    mesh.geometry.dispose();
    mesh.geometry = soup.empty ? new THREE.BufferGeometry() : soup.geometry(true);
    mesh.visible = !soup.empty;
  }

  /** Existing cabinets: lit streets tinted per cabinet, and a faint outline along the streets each could reach. */
  private drawCoverage(soup: Soup, city: City, coverage: readonly CoverageShade[]): void {
    const { road, coverage: style } = this.theme;
    const tints = style.tints.length > 0 ? style.tints : [this.theme.cabinet.light];
    coverage.forEach((cab, i) => {
      const color = tints[i % tints.length] ?? this.theme.cabinet.light;
      // A hair higher per cabinet, so overlapping tints don't flicker.
      const lift = (i % 12) * 0.02;
      for (const id of cab.reach) {
        const seg = city.segments[id];
        if (!seg) continue;
        const l = segmentLine(city, seg, this.theme);
        const off = road.width[seg.streetClass] / 2 + 2.5;
        soup.line(offsetLine(l, off), 1.6, LEVEL.overlay + lift, color, style.outlineAlpha);
        soup.line(offsetLine(l, -off), 1.6, LEVEL.overlay + lift, color, style.outlineAlpha);
      }
      for (const id of cab.lit) if (city.segments[id]) soup.line(segmentLine(city, id, this.theme), road.width.arterial - 4, LEVEL.shade + lift, color, style.tintAlpha);
    });
  }

  /** Reach shading, street highlights and the band under a planned run. */
  private drawLines(soup: Soup, city: City, spec: OverlaySpec): void {
    const { theme } = this;
    const { road, overlay } = theme;
    if (spec.reach) this.drawReach(soup, city, spec.reach);
    if (spec.serving !== undefined && city.segments[spec.serving]) {
      const line = segmentLine(city, spec.serving, theme);
      soup.line(line, road.width.arterial + 6, LEVEL.plan, overlay.snapFill, 0.6, false);
      soup.line(line, 4, LEVEL.plan + 0.1, overlay.snapRing, 0.85);
    }
    if (spec.segment && city.segments[spec.segment.id]) {
      const remove = spec.segment.tone === 'remove';
      soup.line(segmentLine(city, spec.segment.id, theme), road.width.arterial + 6, LEVEL.plan, remove ? overlay.remove : overlay.snapFill, remove ? 0.38 : 0.55);
    }
    for (const run of runsOf(spec)) {
      const { method, ok } = run;
      const fresh = new Set(run.fresh);
      const color = ok ? theme.cable[method].highlight : overlay.blocked;
      for (const id of run.segments) {
        const seg = city.segments[id];
        if (!seg) continue;
        const line = segmentLine(city, seg, theme);
        const width = road.width[seg.streetClass];
        // Already-cabled stretches the route rides along get a light band only.
        soup.line(line, width, LEVEL.plan, overlay.snapFill, fresh.has(id) ? 0.7 : 0.5);
        if (!fresh.has(id)) continue;
        soup.line(line, width, LEVEL.plan + 0.1, color, 0.35);
        // The poles it will rent.
        if (method === 'aerial') for (const p of polesAlong(city, id, theme)) soup.ring(p.x, p.y, 2.6 * this.grow, 1.2 * this.grow, LEVEL.mark, ok ? theme.cable.aerial.tube : overlay.blocked, 0.9, 14);
      }
    }
  }

  /** The planned cable where it will hang or lie. */
  private drawPlan(city: City, spec: OverlaySpec): void {
    const soup = new CableSoup();
    for (const { method, ok, fresh } of runsOf(spec)) {
      const color = ok ? this.theme.cable[method].tube : this.theme.overlay.blocked;
      for (const id of fresh) soup.tube(cablePath(city, id, method, this.theme), color);
    }
    this.plan.geometry.dispose();
    this.plan.visible = soup.vertices > 0;
    this.plan.geometry = this.plan.visible ? soup.geometry() : new THREE.BufferGeometry();
  }

  private drawGhost(city: City, spec: OverlaySpec): void {
    const planned = [...(spec.cabinet ? [spec.cabinet] : []), ...(spec.build?.cabinets ?? []).map((node) => ({ node, ok: spec.build!.ok }))];
    for (const ghost of this.ghosts.slice(planned.length)) ghost.visible = false;
    this.pins = planned.map(({ node, ok }, i) => {
      const at = cabinetCenter(city, node, this.theme);
      const ghost = this.ghosts[i] ?? this.newGhost();
      ghost.visible = true;
      ghost.geometry = kitGeometry('cabinet', ok ? 'Live' : 'No signal');
      ghost.matrix.fromArray(placement(at.x, at.y, 0, PX_PER_M));
      return { kind: 'cabinet', stage: ok ? 'live' : 'down', at: { ...at, h: 2.7 * PX_PER_M }, size: 46 };
    });
  }

  /**
   * In-reach streets shaded strongest near the cabinet; streets it would light
   * today drawn solid with a glowing centre line; streets another cabinet
   * serves get a muted hatch.
   */
  private drawReach(soup: Soup, city: City, reach: readonly ReachShade[]): void {
    const { road, coverage: style } = this.theme;
    const wide = (cls: StreetClass) => road.width[cls] + 4;
    for (const r of reach) {
      const seg = city.segments[r.id];
      if (!seg) continue;
      const line = segmentLine(city, seg, this.theme);
      if (r.elsewhere) {
        for (const tick of hatch(line, road.width[seg.streetClass] / 2 + 1, 7)) soup.line(tick, 2, LEVEL.plan, style.elsewhere, 0.8);
      } else if (r.lit) {
        soup.line(line, wide(seg.streetClass), LEVEL.plan, style.litToday, style.litTodayAlpha);
        soup.line(line, 2.4 * this.grow, LEVEL.plan + 0.1, style.litGlow, 0.95);
      } else {
        const band = Math.min(REACH_BANDS - 1, Math.max(0, Math.floor(r.t * REACH_BANDS)));
        const alpha = style.reachAlphaNear + ((style.reachAlphaFar - style.reachAlphaNear) * band) / (REACH_BANDS - 1);
        soup.line(line, wide(seg.streetClass), LEVEL.shade + band * 0.02, style.reach, alpha);
      }
    }
  }

  /** Around whole properties, on the ground: what stands there hides the far side of the line. */
  private drawOutlines(soup: Soup, city: City, spec: OverlaySpec): void {
    const { theme, grow } = this;
    const { overlay } = theme;
    const lattice = streetLattice(city);
    const L = LEVEL.mark;
    const lot = (id: ParcelId, pad: number, width: number, color: string, alpha: number) => {
      const p = city.parcels[id];
      if (!p) return;
      const r = lotRect(lattice, p, theme);
      soup.outline(roundRectPoints({ x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad }, theme.lot.radius + pad), width, L, color, alpha);
    };
    for (const id of spec.wrongSide ?? []) lot(id, 1.5, 2.2, overlay.blocked, 0.9);
    if (spec.parcel !== undefined) {
      lot(spec.parcel, 2, 4.6, overlay.snapFill, 1);
      lot(spec.parcel, 2, 2.2, overlay.snapRing, 1);
    }
    for (const [id, color] of [
      [spec.origin, theme.cable.underground.tube],
      [spec.snap, overlay.snapRing],
    ] as const) {
      if (id !== city.coNode) continue;
      // Ring the whole building rather than covering it.
      const f = coFootprint(city, theme);
      const pad = 4;
      soup.outline(roundRectPoints({ x: f.x - pad, y: f.y - pad, w: f.w + 2 * pad, h: f.h + 2 * pad }, 9, 4), 2 * grow, L, color, 1);
    }
  }

  /** Drop points, cabinet ring, and the origin and cursor rings. */
  private drawMarks(soup: Soup, city: City, spec: OverlaySpec): void {
    const { theme, grow } = this;
    const { overlay } = theme;
    const c = theme.cell;
    const L = LEVEL.mark;
    if (spec.served && spec.served.length > 0) {
      const plans = buildingPlans(city, theme);
      const r = 3 * Math.min(2, grow);
      for (const id of spec.served) {
        const at = plans[id]?.curb;
        if (!at) continue;
        soup.disc(at.x, at.y, r, L, overlay.snapFill, 0.95, 12);
        soup.ring(at.x, at.y, r, r * 0.45, L, theme.demarc.emphasis, 1, 12);
      }
    }
    if (spec.ring && city.nodes[spec.ring.node]) {
      const at = cabinetCenter(city, spec.ring.node, theme);
      const color = spec.ring.tone === 'remove' ? overlay.remove : overlay.snapRing;
      soup.disc(at.x, at.y, 7 * grow, L, overlay.snapFill, 0.35, 24);
      soup.ring(at.x, at.y, 7 * grow, 2 * grow, L, color, 1, 28);
    }
    for (const [id, ring] of [
      [spec.origin, theme.cable.underground.tube],
      [spec.snap, overlay.snapRing],
    ] as const) {
      const node = id === undefined ? undefined : city.nodes[id];
      // The CO is outlined on the ground instead (drawOutlines).
      if (!node || id === city.coNode) continue;
      const r = 6.5 * grow;
      soup.disc(node.x * c, node.y * c, r, L, overlay.snapFill, 0.9, 24);
      soup.ring(node.x * c, node.y * c, r, r * 0.34, L, ring, 1, 28);
      soup.disc(node.x * c, node.y * c, r * 0.3, L, ring, 1, 14);
    }
  }
}

/** The cable runs a spec shows: the tool's, or a whole build's, one per method. */
function runsOf(spec: OverlaySpec): NonNullable<OverlaySpec['path']>[] {
  const { path, build } = spec;
  const runs = path ? [path] : [];
  if (build) for (const method of ['aerial', 'underground'] as const) if (build[method].length > 0) runs.push({ segments: build[method], fresh: build[method], method, ok: build.ok });
  return runs;
}

/** The line shifted sideways by `d` (positive: to the right of a -> b on screen). */
function offsetLine(l: Line, d: number): Line {
  const len = Math.hypot(l.bx - l.ax, l.by - l.ay) || 1;
  const nx = -(l.by - l.ay) / len;
  const ny = (l.bx - l.ax) / len;
  return { ax: l.ax + nx * d, ay: l.ay + ny * d, bx: l.bx + nx * d, by: l.by + ny * d };
}

/** Diagonal ticks across a street every `step` px, `half` px either side of its centre line. */
function hatch(l: Line, half: number, step: number): Line[] {
  const len = Math.hypot(l.bx - l.ax, l.by - l.ay);
  const out: Line[] = [];
  if (len <= 0) return out;
  const ux = (l.bx - l.ax) / len;
  const uy = (l.by - l.ay) / len;
  const lean = half * 0.7;
  for (let t = step / 2; t < len; t += step) {
    const x = l.ax + ux * t;
    const y = l.ay + uy * t;
    out.push({ ax: x + uy * half - ux * lean, ay: y - ux * half - uy * lean, bx: x - uy * half + ux * lean, by: y + ux * half + uy * lean });
  }
  return out;
}
