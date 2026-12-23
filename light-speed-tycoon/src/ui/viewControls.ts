// Getting around the 3D map: zoom in and out, jump between the three useful
// distances (the whole town, one street, the crew at work), and turn the view.
// The mouse wheel, pinching, Shift+drag and twisting do the same by hand; on
// phones, where they come naturally, only the buttons that undo them show.

import type { Bounds, Camera, Insets } from '../render/camera';
import { el } from './dom';
import { ICONS } from './icons';
import { TURN_STEP } from './input';

/** Zoom (CSS px per world px) of the middle and near stops. */
export const STREET_SCALE = 1.7;
export const CREW_SCALE = 3.4;
/** Below this it is the town that is in view, above the next one a crew. */
export const TOWN_BELOW = 1.05;
const CREW_FROM = 2.6;
export const GLIDE_MS = 700;

export type Stop = 'town' | 'street' | 'crew';
const STOPS: readonly { id: Stop; label: string; tip: string }[] = [
  { id: 'town', label: 'Town', tip: 'The whole town' },
  { id: 'street', label: 'Street', tip: 'Streets, poles and cable' },
  { id: 'crew', label: 'Crew', tip: 'Down among the crews' },
];

export function stopAt(scale: number): Stop {
  return scale < TOWN_BELOW ? 'town' : scale < CREW_FROM ? 'street' : 'crew';
}

/** Glides take no time when the player asked for less motion. */
export function glideMs(ms = GLIDE_MS): number {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
}

export interface ViewControlsDeps {
  camera: Camera;
  /** The middle of the free map area, in canvas pixels. */
  focus(): { x: number; y: number };
  /** What the opening view frames, and the room the panels leave it. */
  town(): { bounds: Bounds; insets: Insets };
}

export class ViewControls {
  readonly root: HTMLElement;
  private readonly stops = new Map<Stop, HTMLButtonElement>();
  private readonly compass: HTMLButtonElement;
  private readonly needle: HTMLElement;
  private shown = '';

  constructor(private readonly deps: ViewControlsDeps) {
    const { camera } = deps;
    const button = (label: string, icon: string, click: () => void, cls = '') =>
      el('button', { class: `btn view-button ${cls}`, html: icon, attrs: { type: 'button', 'aria-label': label, title: label }, on: { click } });
    const zoom = (factor: number) => {
      const f = deps.focus();
      camera.zoomTo(f.x, f.y, factor);
    };
    for (const s of STOPS) {
      this.stops.set(
        s.id,
        el('button', {
          class: 'btn view-stop',
          text: s.label,
          attrs: { type: 'button', title: s.tip, 'aria-pressed': 'false', 'data-testid': `view-${s.id}` },
          on: { click: () => this.goTo(s.id) },
        }),
      );
    }
    this.needle = el('span', {
      class: 'view-needle',
      html: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 3l4 9H8z" fill="#E8553A"/><path d="M12 21l-4-9h8z" fill="currentColor" opacity=".45"/></svg>',
      attrs: { 'aria-hidden': 'true' },
    });
    this.compass = el('button', { class: 'btn view-button view-compass', attrs: { type: 'button', 'aria-label': 'North up (N)', title: 'North up (N)' }, on: { click: () => camera.faceNorth() } }, [this.needle]);
    this.root = el('div', { class: 'view-controls pill-card', attrs: { role: 'group', 'aria-label': 'Map view', 'data-testid': 'view-controls' } }, [
      button('Zoom out (-)', ICONS.minus, () => zoom(1 / 1.6), 'view-zoom'),
      el('div', { class: 'view-stops' }, [...this.stops.values()]),
      button('Zoom in (+)', ICONS.plus, () => zoom(1.6), 'view-zoom'),
      button('Turn left ([)', ICONS.turnLeft, () => camera.turnTo(-TURN_STEP), 'view-turn'),
      this.compass,
      button('Turn right (])', ICONS.turnRight, () => camera.turnTo(TURN_STEP), 'view-turn'),
    ]);
  }

  /** Glide to one of the stops, about whatever is in the middle of the map now. */
  goTo(stop: Stop): void {
    const { camera } = this.deps;
    const now = performance.now();
    if (stop === 'town') {
      const { bounds, insets } = this.deps.town();
      camera.glideToFit(insets, bounds, now, glideMs());
      return;
    }
    const scale = stop === 'street' ? STREET_SCALE : CREW_SCALE;
    if (camera.following) {
      camera.zoomTo(0, 0, scale / camera.scale);
      return;
    }
    const f = this.deps.focus();
    const at = camera.screenToWorld(f.x, f.y);
    camera.glideTo(at.x, at.y, now, glideMs(), f.x, f.y, { scale });
  }

  /** Per frame: which stop the zoom is at, and where north is. */
  update(): void {
    const { camera } = this.deps;
    const stop = stopAt(camera.scale);
    const degrees = Math.round((camera.turn * 180) / Math.PI);
    const key = `${stop}|${degrees}`;
    if (key === this.shown) return;
    this.shown = key;
    for (const [id, b] of this.stops) {
      b.classList.toggle('active', id === stop);
      b.setAttribute('aria-pressed', String(id === stop));
    }
    this.root.dataset['stop'] = stop;
    this.root.classList.toggle('turned', degrees % 360 !== 0);
    this.needle.style.transform = `rotate(${degrees}deg)`;
  }
}
