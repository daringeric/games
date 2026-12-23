// Street names over the map once it is close enough to read them: each name
// lies along its street, on the block nearest the middle of the view, and
// names that would touch another one wait. Placed again only when the camera
// or the town changes.

import type { Camera } from '../render/camera';
import type { City } from '../sim/types';
import { el } from './dom';
import { TOWN_BELOW } from './viewControls';

const MAX_NAMES = 14;
/** Room a name needs around it (CSS px). */
const GAP = 12;
/** Rough width of a letter (CSS px), enough to keep names apart. */
const LETTER = 7.6;

export interface NamePlace {
  name: string;
  x: number;
  y: number;
  /** Radians, never upside down. */
  angle: number;
}

/**
 * Where to write the names in view: at most one per name, nearest the middle
 * first. `hidden` says whether a building stands in front of a screen point.
 */
export function placeNames(city: City, camera: Camera, cell: number, hidden: (x: number, y: number) => boolean = () => false): NamePlace[] {
  if (camera.scale < TOWN_BELOW) return [];
  const blocks: { name: string; away: number; at: NamePlace }[] = [];
  for (const s of city.segments) {
    const na = city.nodes[s.a];
    const nb = city.nodes[s.b];
    if (!na || !nb) continue;
    const a = camera.worldToScreen(na.x * cell, na.y * cell);
    const b = camera.worldToScreen(nb.x * cell, nb.y * cell);
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2;
    if (!(x > 40 && y > 40 && x < camera.viewW - 40 && y < camera.viewH - 40)) continue;
    // The block has to be long enough to write on.
    if (Math.hypot(b.x - a.x, b.y - a.y) < s.name.length * LETTER) continue;
    let angle = Math.atan2(b.y - a.y, b.x - a.x);
    if (angle > Math.PI / 2) angle -= Math.PI;
    else if (angle <= -Math.PI / 2) angle += Math.PI;
    blocks.push({ name: s.name, away: Math.hypot(x - camera.viewW / 2, y - camera.viewH / 2), at: { name: s.name, x, y, angle } });
  }
  const placed: NamePlace[] = [];
  const done = new Set<string>();
  for (const { name, at } of blocks.sort((p, q) => p.away - q.away)) {
    if (placed.length >= MAX_NAMES) break;
    if (done.has(name) || !placed.every((p) => apart(p, at)) || hidden(at.x, at.y)) continue;
    done.add(name);
    placed.push(at);
  }
  return placed;
}

/** Whether two names' boxes (upright, around the slanted text) stay clear of each other. */
function apart(p: NamePlace, q: NamePlace): boolean {
  const size = (n: NamePlace) => {
    const w = n.name.length * LETTER;
    return { w: Math.abs(w * Math.cos(n.angle)) + 16, h: Math.abs(w * Math.sin(n.angle)) + 16 };
  };
  const a = size(p);
  const b = size(q);
  return Math.abs(p.x - q.x) > (a.w + b.w) / 2 + GAP || Math.abs(p.y - q.y) > (a.h + b.h) / 2 + GAP;
}

export class StreetNames {
  readonly root = el('div', { class: 'street-names', attrs: { 'aria-hidden': 'true' } });
  private readonly labels: HTMLElement[] = [];
  private key = '';
  private city: City | null = null;

  /** Every frame, after the camera moved. */
  update(city: City, camera: Camera, cell: number, hidden?: (x: number, y: number) => boolean): void {
    const key = `${camera.scale}|${camera.x}|${camera.y}|${camera.turn}|${camera.viewW}x${camera.viewH}`;
    if (key === this.key && city === this.city) return;
    this.key = key;
    this.city = city;
    const places = placeNames(city, camera, cell, hidden);
    for (const [i, p] of places.entries()) {
      let label = this.labels[i];
      if (!label) {
        label = el('span');
        this.labels.push(label);
        this.root.append(label);
      }
      if (label.textContent !== p.name) label.textContent = p.name;
      label.hidden = false;
      label.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%) rotate(${p.angle.toFixed(3)}rad)`;
    }
    for (let i = places.length; i < this.labels.length; i++) (this.labels[i] as HTMLElement).hidden = true;
  }
}
