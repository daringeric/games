// Map symbols: signs that stand on the map at a fixed size on screen, so what
// is being built, and what is wrong, reads at any zoom. Shape says what it is
// (circle: overhead, square: underground, hexagon: cabinet), the ring how far
// along the work is, the fill whether it is live.
//
// Each symbol is drawn once onto a shared texture, the first time it is
// needed, and every symbol on the map is a rectangle of that texture placed by
// the graphics card. Without a document (unit tests) the texture is skipped
// and the rest works the same.

import * as THREE from 'three';
import type { Camera } from './camera';
import type { P3 } from './cables';
import type { Theme } from './theme';

export type PinKind = 'air' | 'ground' | 'cabinet' | 'co' | 'storm';
export type PinStage = 'permit' | 'build' | 'live' | 'dark' | 'down';

export interface Pin {
  kind: PinKind;
  stage: PinStage;
  /** Where its tip points. */
  at: P3;
  /** Clicking the symbol is clicking the map here (world px): on the street or corner it is about. */
  pick?: { x: number; y: number };
  /** The work under way it stands for, which clicking it watches. */
  work?: { kind: 'span' | 'rebuild' | 'cabinet'; id: number };
  /** Work done, 0..1 (stage 'build'). */
  done?: number;
  /** Number badge (a cabinet's splitters). */
  count?: number;
  /** Red ring: a cabinet turning signups away. */
  full?: boolean;
  /** Height on screen, CSS px. */
  size: number;
  /** 0..1, for storms fading. */
  alpha?: number;
}

/** Symbols are drawn in a 64 x 72 box, the tip at (32, 70). */
const BOX_W = 64;
const BOX_H = 72;
const TIP_Y = 70;
/** Texture cell, and how much of the box is drawn at that size. */
const CELL_W = 112;
const CELL_H = 124;
const DRAW = 1.6;
const ATLAS_W = 1024;
const ATLAS_H = 2048;
const STEPS = 16;

const SHAPE: Record<Exclude<PinKind, 'storm'>, string> = {
  air: 'M32 5a27 27 0 1 1-.01 0Z',
  ground: 'M32 5H49a10 10 0 0 1 10 10V49a10 10 0 0 1-10 10H15A10 10 0 0 1 5 49V15A10 10 0 0 1 15 5Z',
  cabinet: 'M32 3 57 17V47L32 61 7 47V17Z',
  co: 'M32 5H49a10 10 0 0 1 10 10V49a10 10 0 0 1-10 10H15A10 10 0 0 1 5 49V15A10 10 0 0 1 15 5Z',
};
const TAIL = 'M25 57 32 70 39 57Z';
const BOLT = 'M35 14 20 35h10l-3 15 16-22H33Z';
const CLOUD = 'M18 46a12 12 0 0 1-1-24 17 17 0 0 1 32-3 13 13 0 0 1-2 27Z';
const STORM_BOLT = 'M35 32 24 50h8l-3 14 14-20h-9Z';

/** What a symbol looks like, as a key: symbols that look alike share a texture cell. */
function artKey(p: Pin): string {
  const step = p.stage === 'build' ? Math.round(Math.max(0, Math.min(1, p.done ?? 0)) * STEPS) : 0;
  return `${p.kind}|${p.stage}|${step}|${p.count ?? ''}|${p.full ? 1 : 0}`;
}

class Atlas {
  readonly texture: THREE.CanvasTexture | null = null;
  private readonly ctx: CanvasRenderingContext2D | null = null;
  private readonly cells = new Map<string, number>();
  private readonly cols = Math.floor(ATLAS_W / CELL_W);
  private readonly capacity = this.cols * Math.floor(ATLAS_H / CELL_H);

  constructor(private readonly theme: Theme) {
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS_W;
    canvas.height = ATLAS_H;
    this.ctx = canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.premultiplyAlpha = true;
    this.texture.generateMipmaps = true;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.anisotropy = 1;
  }

  /** Whether `keys` still fit; if not, everything is redrawn from scratch by the next cell() calls. */
  makeRoom(keys: ReadonlySet<string>): void {
    let fresh = 0;
    for (const k of keys) if (!this.cells.has(k)) fresh++;
    if (this.cells.size + fresh <= this.capacity) return;
    this.cells.clear();
    this.ctx?.clearRect(0, 0, ATLAS_W, ATLAS_H);
  }

  /** The texture rectangle of a symbol [u0, v0, u1, v1], drawing it on first use. */
  cell(key: string, pin: Pin): [number, number, number, number] {
    let i = this.cells.get(key);
    if (i === undefined) {
      i = Math.min(this.capacity - 1, this.cells.size);
      this.cells.set(key, i);
      this.draw(pin, i);
    }
    const x = (i % this.cols) * CELL_W;
    const y = Math.floor(i / this.cols) * CELL_H;
    return [x / ATLAS_W, 1 - (y + CELL_H) / ATLAS_H, (x + CELL_W) / ATLAS_W, 1 - y / ATLAS_H];
  }

  private draw(pin: Pin, index: number): void {
    const { ctx } = this;
    if (!ctx || !this.texture) return;
    const { pin: style, fonts } = this.theme;
    ctx.save();
    ctx.translate((index % this.cols) * CELL_W, Math.floor(index / this.cols) * CELL_H);
    ctx.clearRect(0, 0, CELL_W, CELL_H);
    ctx.translate((CELL_W - BOX_W * DRAW) / 2, (CELL_H - BOX_H * DRAW) / 2);
    ctx.scale(DRAW, DRAW);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const fill = (d: string, color: string) => {
      ctx.fillStyle = color;
      ctx.fill(new Path2D(d));
    };
    const stroke = (d: string, color: string, width: number, dash: number[] = []) => {
      ctx.setLineDash(dash);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke(new Path2D(d));
      ctx.setLineDash([]);
    };
    if (pin.kind === 'storm') {
      stroke(CLOUD, style.paper, 5);
      fill(CLOUD, this.theme.storm.badge);
      stroke(STORM_BOLT, style.paper, 3);
      fill(STORM_BOLT, this.theme.storm.bolt);
    } else {
      const shape = SHAPE[pin.kind];
      const hue = style.hue[pin.kind];
      const solid = pin.stage === 'live' ? hue : pin.stage === 'down' ? style.down : pin.stage === 'dark' ? style.permit : style.paper;
      const pen = pin.stage === 'permit' ? style.permit : pin.stage === 'build' ? hue : style.paper;
      stroke(TAIL, style.paper, 4);
      fill(TAIL, pin.stage === 'build' ? style.build : pin.stage === 'permit' ? style.permit : solid);
      stroke(shape, style.paper, 7);
      fill(shape, solid);
      if (pin.kind === 'co') {
        ctx.fillStyle = style.paper;
        ctx.font = `700 27px ${fonts.display}, ${fonts.ui}, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('CO', 32, 33.5);
      } else if (pin.stage === 'down') {
        fill(BOLT, style.paper);
      } else if (pin.kind === 'air') {
        // A pole with its crossarm, and a cable slung over it.
        stroke('M32 15V49M23 20H41M13 27Q23 37 32 28 41 37 51 27', pen, 4.4);
      } else if (pin.kind === 'ground') {
        // Down through the ground line to a cable below.
        stroke('M14 24H24M40 24H50M32 13V30M25 25 32 32 39 25', pen, 4.4);
        stroke('M16 45Q32 36 48 45', pen, 4.6, [1, 7]);
      } else {
        stroke('M22 18H42V46H22ZM32 18V46M26 24H28M36 24H38M18 46H46', pen, 4);
      }
      if (pin.stage === 'permit') stroke(shape, style.permit, 5, [7, 6]);
      if (pin.stage === 'build') {
        stroke(shape, style.buildTrack, 7);
        this.ring(shape, style.build, 7, Math.max(0.03, Math.round((pin.done ?? 0) * STEPS) / STEPS));
      }
      if (pin.full) stroke(shape, this.theme.cabinet.full, 6);
      if (pin.stage === 'permit') this.clipboard();
    }
    if (pin.count !== undefined) this.badge(pin.count);
    ctx.restore();
    this.texture.needsUpdate = true;
  }

  /** The first `done` of a shape's outline, clockwise from its top. */
  private ring(shape: string, color: string, width: number, done: number): void {
    const { ctx } = this;
    if (!ctx) return;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', shape);
    const total = path.getTotalLength();
    ctx.setLineDash([done * total, total * 2]);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(new Path2D(shape));
    ctx.setLineDash([]);
  }

  /** A clipboard on the corner: waiting on a permit. */
  private clipboard(): void {
    const { ctx } = this;
    if (!ctx) return;
    const { pin: style } = this.theme;
    ctx.save();
    ctx.translate(43, 37);
    ctx.beginPath();
    ctx.roundRect(0, 2, 19, 23, 4);
    ctx.fillStyle = style.paper;
    ctx.fill();
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = style.ink;
    ctx.fillRect(6, 0, 7, 5);
    ctx.lineWidth = 2.4;
    ctx.stroke(new Path2D('M5 11h9M5 17h6'));
    ctx.restore();
  }

  private badge(count: number): void {
    const { ctx } = this;
    if (!ctx) return;
    const { cabinet, fonts } = this.theme;
    ctx.beginPath();
    ctx.arc(52, 14, 13.5, 0, Math.PI * 2);
    ctx.fillStyle = cabinet.border;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(52, 14, 11.5, 0, Math.PI * 2);
    ctx.fillStyle = cabinet.badge;
    ctx.fill();
    ctx.fillStyle = cabinet.badgeText;
    ctx.font = `700 ${count > 9 ? 14 : 17}px ${fonts.display}, ${fonts.ui}, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(count), 52, 15.5);
  }
}

export class PinLayer {
  readonly group = new THREE.Group();
  private readonly atlas: Atlas;
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly viewport = { value: new THREE.Vector2(1, 1) };
  private pins: Pin[] = [];
  private key = '';

  constructor(theme: Theme) {
    this.atlas = new Atlas(theme);
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        uniforms: { map: { value: this.atlas.texture }, viewport: this.viewport },
        transparent: true,
        premultipliedAlpha: true,
        depthTest: false,
        depthWrite: false,
        vertexShader: `
          uniform vec2 viewport;
          attribute vec2 corner;
          attribute vec3 cell;
          varying vec3 vCell;
          void main() {
            vCell = cell;
            vec4 at = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            at.xy += corner / viewport * 2.0 * at.w;
            gl_Position = at;
          }`,
        fragmentShader: `
          uniform sampler2D map;
          varying vec3 vCell;
          void main() { gl_FragColor = texture2D(map, vCell.xy) * vCell.z; }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 100;
    this.mesh.visible = false;
    this.group.add(this.mesh);
  }

  /** Show these symbols; `turn` (the camera's) orders them back to front. Returns whether anything changed. */
  set(pins: readonly Pin[], turn: number): boolean {
    const sin = Math.sin(turn);
    const cos = Math.cos(turn);
    const sorted = [...pins].sort((a, b) => a.at.x * sin + a.at.y * cos - (b.at.x * sin + b.at.y * cos));
    const keys = sorted.map(artKey);
    const key = sorted.map((p, i) => `${keys[i] ?? ''}@${p.at.x.toFixed(1)},${p.at.y.toFixed(1)},${p.at.h.toFixed(1)}*${p.size}/${(p.alpha ?? 1).toFixed(2)}`).join(';');
    if (key === this.key) return false;
    this.key = key;
    this.pins = sorted;
    this.atlas.makeRoom(new Set(keys));
    const n = sorted.length;
    const position = new Float32Array(n * 18);
    const corner = new Float32Array(n * 12);
    const cell = new Float32Array(n * 18);
    sorted.forEach((p, i) => {
      const [u0, v0, u1, v1] = this.atlas.cell(keys[i] ?? '', p);
      const px = p.size / BOX_H;
      const w = ((CELL_W / DRAW) * px) / 2;
      const bottom = -(((CELL_H / DRAW - BOX_H) / 2 + (BOX_H - TIP_Y)) * px);
      const top = bottom + (CELL_H / DRAW) * px;
      const quad = [[-w, bottom, u0, v0], [w, bottom, u1, v0], [w, top, u1, v1], [-w, bottom, u0, v0], [w, top, u1, v1], [-w, top, u0, v1]] as const;
      quad.forEach(([cx, cy, u, v], k) => {
        position.set([p.at.x, p.at.h, p.at.y], (i * 6 + k) * 3);
        corner.set([cx, cy], (i * 6 + k) * 2);
        cell.set([u, v, p.alpha ?? 1], (i * 6 + k) * 3);
      });
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
    g.setAttribute('cell', new THREE.BufferAttribute(cell, 3));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.mesh.visible = n > 0;
    return true;
  }

  setViewport(w: number, h: number): void {
    this.viewport.value.set(w, h);
  }

  get shown(): readonly Pin[] {
    return this.pins;
  }

  /** The front-most symbol (of those that can be picked) whose head is under a screen point, or null. */
  hit(camera: Camera, sx: number, sy: number): Pin | null {
    for (let i = this.pins.length - 1; i >= 0; i--) {
      const p = this.pins[i] as Pin;
      if (!p.pick) continue;
      const tip = camera.worldToScreen(p.at.x, p.at.y, p.at.h);
      const r = (p.size * 27) / BOX_H;
      const cy = tip.y - (p.size * 38) / BOX_H;
      if (Math.hypot(sx - tip.x, sy - cy) <= r) return p;
    }
    return null;
  }
}
